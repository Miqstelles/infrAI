import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { logEvent, errorFields } from "../observability/logging.js";
import {
  buildCodeArtifact,
  buildStaticSite,
  publishStaticSite,
} from "./site-publisher.js";
import { SiteError } from "./site-assets.js";
import { RunnerInputError } from "./deployment-runner-protocol.js";
import {
  ecrRegistry,
  imageDigest,
  registryPreparationPlan,
  verifyEcsImagePlan,
} from "./ecs-image.js";
import { setManagedContainerHealthPath } from "../terraform/hcl-policy.js";
import {
  InvalidLambdaArtifact,
  LambdaArtifactBucket,
  lambdaBucketName,
  verifyLambdaArtifact,
} from "./lambda-artifacts.js";
import {
  redactTerraformPlan,
  terraformErrors,
  summarizeTerraformPlan,
  limitPlanLog,
} from "./terraform-plan-log.js";
import {
  InvalidAwsConfiguration,
  validateAwsDeploymentPlan,
  validateCloudFrontPolicies,
} from "./aws-deployment-inputs.js";
import {
  prepareSiteDestruction,
  validateDestructionPlan,
  removeApprovedSiteVersions,
  destructionBindingFile,
} from "./site-destruction.js";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import {
  snapshotSchema,
  snapshotHash,
  sha256,
  planLogKey,
  planLogSchema,
  changesSchema,
  apiUrlSchema,
  resultSchema,
  type DeploymentSnapshot,
} from "./deployment.contracts.js";

const manifestSchema = z.object({
  runId: z.uuid(),
  phase: z.enum(["plan", "apply"]),
  operation: z.enum(["DEPLOY", "DESTROY"]),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  planHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  bucket: z.string().regex(/^infrai-state-\d{12}-[a-f0-9-]{36}$/),
  accountId: z.string().regex(/^\d{12}$/),
  region: z.string().min(1).max(30),
  stateKey: z
    .string()
    .regex(/^environments\/[a-f0-9-]{36}\/terraform\.tfstate$/),
  prefix: z.string(),
  credentials: z.strictObject({
    accessKeyId: z.string(),
    secretAccessKey: z.string(),
    sessionToken: z.string(),
  }),
  siteBuild: z
    .strictObject({
      sourceKey: z.string(),
      sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
      rootDirectory: z.string(),
      installDirectory: z.string().optional(),
      outputDirectory: z.string(),
      installCommand: z.string(),
      buildCommand: z.string(),
      entry: z.string().optional(),
      healthPath: z
        .string()
        .regex(/^\/[a-zA-Z0-9][a-zA-Z0-9/-]*$/)
        .max(100)
        .optional(),
    })
    .optional(),
  siteBuildHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  destroyApproved: z.boolean().default(false),
  ...snapshotSchema.shape,
});

export function executionOverride(accountId: string) {
  return `terraform {
  backend "s3" {}
}
provider "aws" {
  allowed_account_ids = [${JSON.stringify(accountId)}]
}
`;
}

export function mirrorConfiguration(mirror: string) {
  return `provider_installation {
  filesystem_mirror {
    path = ${JSON.stringify(mirror)}
    include = ["registry.terraform.io/hashicorp/aws"]
  }
}
`;
}

export async function terraformCommand(
  directory: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeout = 40 * 60000,
  onProgress?: (message: string) => void,
): Promise<{ code: number; stdout: string; stderr?: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("terraform", args, {
      cwd: directory,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let exceeded = false;
    let lineBuffer = "",
      stderr = "";
    const timer = setTimeout(() => {
      exceeded = true;
      child.kill("SIGKILL");
    }, timeout);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length + chunk.length > 16_000_000) {
        exceeded = true;
        child.kill("SIGKILL");
      } else {
        stdout += chunk.toString();
        lineBuffer = (lineBuffer + chunk.toString()).slice(-100000);
        const lines = lineBuffer.split("\n");
        lineBuffer = lines.pop() ?? "";
        for (const line of lines) {
          try {
            const event = JSON.parse(line) as {
              type?: string;
              hook?: { resource?: { addr?: string }; elapsed_seconds?: number };
            };
            const address = event.hook?.resource?.addr?.split("[")[0];
            if (
              typeof address === "string" &&
              /^[a-zA-Z0-9_.\[\]"-]{1,200}$/.test(address)
            ) {
              if (event.type === "apply_start")
                onProgress?.(`Executando ${address}.`);
              if (event.type === "apply_complete")
                onProgress?.(`Concluído: ${address}.`);
              if (event.type === "apply_progress")
                onProgress?.(`Aguardando a AWS: ${address}.`);
            }
          } catch {
            /* Raw provider output is never forwarded. */
          }
        }
      }
    });
    // Provider diagnostics can contain credentials or secret variable values.
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 100000)
        stderr += chunk.toString().slice(0, 100000 - stderr.length);
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("TERRAFORM_FAILED"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (exceeded) reject(new Error("TERRAFORM_FAILED"));
      else {
        if (code !== 0) onProgress?.(terraformFailure(stderr + "\n" + stdout));
        resolve({ code: code ?? 1, stdout, stderr });
      }
    });
  });
}

export function terraformFailure(output: string) {
  if (/NoSuchCachePolicy/.test(output))
    return "O CloudFront recusou uma política de cache inexistente. Confira cache_policy_id no plano Terraform.";
  if (/NoSuchResponseHeadersPolicy/.test(output))
    return "O CloudFront recusou uma política de cabeçalhos inexistente. Confira response_headers_policy_id no plano Terraform.";
  if (/BucketAlreadyExists/.test(output))
    return "O nome de um bucket S3 já está ocupado. Use o nome automático ou escolha outro nome.";
  if (/InvalidTag/.test(output))
    return "A AWS recusou uma tag. Revise os caracteres das chaves e dos valores no Terraform.";
  if (/InvalidDomainName/.test(output))
    return "A AWS recusou o domínio. Confira se o nome está completo e se corresponde ao domínio que você controla.";
  if (/Invalid backend configuration argument/.test(output))
    return "A configuração do backend contém um argumento incompatível com a versão do Terraform.";
  if (
    /AccessDenied|UnauthorizedOperation|not authorized to perform/.test(output)
  )
    return "A AWS recusou uma permissão exigida pelo deploy. Revise a policy da conexão.";
  if (/ExpiredToken|InvalidClientTokenId|RequestExpired/.test(output))
    return "A autorização temporária AWS expirou. Reconecte a conta e tente novamente.";
  if (/Error acquiring the state lock/.test(output))
    return "O estado remoto está bloqueado por outra operação. Verifique a execução anterior antes de continuar.";
  if (/Required variable not set|No value for required variable/.test(output))
    return "Faltam variáveis obrigatórias do pacote. Preencha os campos em Opções avançadas.";
  if (
    /Inconsistent dependency lock file|Failed to query available provider packages|does not match any of the checksums/.test(
      output,
    )
  )
    return "O lockfile ou o provider não corresponde ao pacote validado. Gere e valide outro pacote.";
  return "O Terraform recusou a operação. Verifique as permissões, os parâmetros e o estado AWS.";
}

export function planChanges(json: unknown) {
  // Terraform emits false for the absent side of creates and deletes, and
  // true when the entire value is sensitive or unknown.
  const mask = z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .nullish();
  const plan = z
    .object({
      resource_changes: z
        .array(
          z.object({
            address: z.string(),
            change: z.object({
              actions: z.array(z.string()),
              before: z.record(z.string(), z.unknown()).nullish(),
              after: z.record(z.string(), z.unknown()).nullish(),
              after_unknown: mask,
              before_sensitive: mask,
              after_sensitive: mask,
            }),
          }),
        )
        .default([]),
      deferred_changes: z.array(z.unknown()).optional(),
      errored: z.boolean().optional(),
      complete: z.boolean().optional(),
    })
    .parse(json);
  if (plan.errored || plan.complete === false || plan.deferred_changes?.length)
    throw new Error("TERRAFORM_FAILED");
  return changesSchema.parse(
    plan.resource_changes
      .filter(
        (item) =>
          !item.change.actions.every(
            (action) => action === "no-op" || action === "read",
          ),
      )
      .map(({ address, change }) => {
        if (change.before_sensitive === true || change.after_sensitive === true)
          return { address, actions: change.actions };
        const unknown =
          typeof change.after_unknown === "object"
            ? change.after_unknown
            : undefined;
        const attributes = [
          ...new Set([
            ...Object.keys(change.before ?? {}),
            ...Object.keys(change.after ?? {}),
            ...Object.keys(unknown ?? {}),
          ]),
        ]
          .filter(
            (key) =>
              /^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/.test(key) &&
              !/password|secret|token|private_key|credentials/i.test(key) &&
              (typeof change.before_sensitive !== "object" ||
                change.before_sensitive?.[key] !== true) &&
              (typeof change.after_sensitive !== "object" ||
                change.after_sensitive?.[key] !== true) &&
              (unknown?.[key] === true ||
                JSON.stringify(change.before?.[key]) !==
                  JSON.stringify(change.after?.[key])),
          )
          .sort()
          .slice(0, 24);
        return {
          address,
          actions: change.actions,
          ...(attributes.length ? { attributes } : {}),
        };
      }),
  );
}

export function parseDeploymentManifest(manifest: unknown) {
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success)
    throw new RunnerInputError(
      "RUNNER_INPUT_INVALID",
      parsed.error.issues.some((issue) => issue.path[0] === "credentials")
        ? "credentials"
        : "manifest",
    );
  const input = parsed.data;
  const snapshot: DeploymentSnapshot = snapshotSchema.parse({
    files: input.files,
    variables: input.variables,
    artifactId: input.artifactId,
    sourceKind: input.sourceKind,
    ...(input.site ? { site: input.site } : {}),
    ...(input.lambdaArtifact ? { lambdaArtifact: input.lambdaArtifact } : {}),
    ...(input.lambda ? { lambda: input.lambda } : {}),
    ...(input.container ? { container: input.container } : {}),
  });
  if (
    input.contentHash !== snapshotHash(snapshot) ||
    input.prefix !== `runs/${input.runId}/${input.phase}` ||
    String(snapshot.variables.aws_region) !== input.region
  )
    throw new RunnerInputError("PLAN_MISMATCH", "snapshot");
  if (input.lambdaArtifact) {
    const environmentId = input.stateKey.split("/")[1]!;
    if (
      input.lambdaArtifact.bucket !==
        lambdaBucketName({ ...input, environmentId }) ||
      input.lambdaArtifact.key !== `packages/${input.lambdaArtifact.hash}.zip`
    )
      throw new RunnerInputError("PLAN_MISMATCH", "snapshot");
  }
  if (input.lambda) {
    const expectedBucket = lambdaBucketName({
      ...input,
      environmentId: input.stateKey.split("/")[1]!,
    });
    if (
      input.site ||
      input.lambdaArtifact ||
      input.lambda.bucket !== expectedBucket ||
      (input.operation === "DEPLOY" &&
        input.lambda.key !== `packages/${sha256(input.runId)}.zip`)
    )
      throw new RunnerInputError("PLAN_MISMATCH", "snapshot");
  }
  if (input.container && (input.site || input.lambda || input.lambdaArtifact))
    throw new RunnerInputError("PLAN_MISMATCH", "snapshot");
  return { input, snapshot };
}

function apiUrlFromApply(stdout: string) {
  // Apply emits a JSON object per line, with root outputs at the end.
  for (const line of stdout.trimEnd().split("\n").reverse()) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event || typeof event !== "object" || !("type" in event)) continue;
    if (event.type !== "outputs" || !("outputs" in event)) continue;
    const outputs = event.outputs as Record<
      string,
      { sensitive?: unknown; value?: unknown } | undefined
    > | null;
    const output =
      outputs?.api_url ?? outputs?.api_base_url ?? outputs?.api_endpoint;
    if (output?.sensitive === false)
      return apiUrlSchema.safeParse(output.value).data;
    return undefined;
  }
  return undefined;
}

export async function executeDeployment(
  manifest: unknown,
  command = terraformCommand,
) {
  const { input, snapshot } = parseDeploymentManifest(manifest);
  const s3 = new S3Client({
    region: input.region,
    credentials: input.credentials,
  });
  const base = { Bucket: input.bucket, ExpectedBucketOwner: input.accountId };
  const logs: string[] = [];
  let writes = Promise.resolve();
  const progress = (message: string) => {
    logs.push(message.slice(0, 500));
    if (logs.length > 90) logs.splice(0, logs.length - 90);
    const stage = /Removendo.*arquivos|Versões dos arquivos autorizados/.test(
      message,
    )
      ? "DESTROY_FILES"
      : /CodeBuild|build/.test(message)
        ? "SITE_BUILD"
        : /Publicando/.test(message)
          ? "SITE_UPLOAD"
          : /CloudFront/.test(message)
            ? "SITE_VERIFY"
            : /Inicializando/.test(message)
              ? "INIT"
              : /planejando/i.test(message)
                ? "PLAN"
                : "APPLY";
    logEvent("info", "deployment.stage", { runId: input.runId, stage });
    // Serialize writes so delayed S3 responses cannot overwrite newer progress.
    writes = writes
      .catch(() => {})
      .then(() =>
        s3.send(
          new PutObjectCommand({
            ...base,
            Key: `${input.prefix}/progress.json`,
            Body: JSON.stringify({ logs }),
            ServerSideEncryption: "AES256",
            ContentType: "application/json",
          }),
        ),
      )
      .then(() => {});
    return writes;
  };
  const result: z.infer<typeof resultSchema> = {
    runId: input.runId,
    phase: input.phase,
    success: false,
    contentHash: input.contentHash,
    changes: [],
    logs,
  };
  let directory: string | undefined;
  let hasPlanLog = false;
  let planSummary: string[] = [];
  let planFailureText = "";
  const savePlanLog = async (text: string, planHash: string | null) => {
    const value = planLogSchema.parse({
      runId: input.runId,
      contentHash: input.contentHash,
      planHash,
      text: limitPlanLog(text),
    });
    await s3.send(
      new PutObjectCommand({
        ...base,
        Key: planLogKey(input.runId),
        Body: JSON.stringify(value),
        ServerSideEncryption: "AES256",
        ContentType: "application/json",
      }),
    );
    hasPlanLog = true;
  };
  const recordPlanningError = (
    stage: string,
    output: { stdout: string; stderr?: string },
  ) => {
    const diagnostics = terraformErrors(output.stdout, output.stderr ?? "");
    if (!diagnostics) return;
    try {
      const inputs: unknown[] = [snapshot.variables];
      for (const { content } of snapshot.files) {
        for (const match of content.matchAll(
          /\b(?:default|\w*(?:password|passwd|secret|token|private_key|credential)\w*)\s*=\s*("(?:[^"\\]|\\.)*")/gi,
        )) {
          try {
            inputs.push(JSON.parse(match[1]!));
          } catch {
            /* HCL-only escapes are left to the text redactor. */
          }
        }
      }
      planFailureText = `${stage}\n\n${redactTerraformPlan(diagnostics, {}, input.credentials, inputs)}`;
    } catch {
      // The saved planning status remains available if diagnostics cannot be sanitized.
    }
  };
  try {
    if (input.lambda && input.operation === "DEPLOY") {
      if (input.phase === "plan") {
        const build = input.siteBuild;
        if (
          !build?.entry ||
          build.sourceKey !== `runs/${input.runId}/site/source.zip`
        )
          throw new InvalidLambdaArtifact(
            "O código da Lambda precisa ser preparado pelo infrAI antes de planejar.",
          );
        const bytes = await buildCodeArtifact(input, build, progress);
        await progress("Publicando o ZIP da Lambda no bucket S3 privado.");
        try {
          const artifact = await new LambdaArtifactBucket(s3, {
            ...input,
            environmentId: input.stateKey.split("/")[1]!,
          }).publish(bytes, input.lambda.nodeHandlers, input.lambda.key);
          result.siteBuildHash = artifact.hash;
        } catch (error) {
          if (error instanceof InvalidLambdaArtifact) throw error;
          throw new InvalidLambdaArtifact(
            "A AWS não conseguiu criar o bucket privado ou guardar o ZIP da Lambda. Confira as permissões S3 da conexão.",
          );
        }
      } else {
        try {
          if (!input.siteBuildHash) throw new Error("MISSING_BUILD_HASH");
          await verifyLambdaArtifact(s3, input.accountId, {
            ...input.lambda,
            hash: input.siteBuildHash,
          });
        } catch {
          throw new InvalidLambdaArtifact(
            "O ZIP da Lambda ficou indisponível ou mudou depois do plano. Gere um novo deploy.",
          );
        }
      }
    }
    if (input.lambdaArtifact && input.operation === "DEPLOY") {
      await progress("Verificando o ZIP da Lambda no bucket privado.");
      try {
        await verifyLambdaArtifact(s3, input.accountId, input.lambdaArtifact);
      } catch (error) {
        if (error instanceof InvalidLambdaArtifact) throw error;
        throw new InvalidLambdaArtifact(
          "O ZIP da Lambda não está acessível no bucket privado. Gere um novo deploy.",
        );
      }
    }
    if (input.site && input.operation === "DEPLOY" && input.phase === "plan") {
      if (
        !input.siteBuild ||
        input.siteBuild.entry ||
        input.siteBuild.sourceKey !== `runs/${input.runId}/site/source.zip`
      )
        throw new SiteError(
          "SITE_CONFIGURATION_REQUIRED",
          "O código do frontend não está preparado para build.",
        );
      result.siteBuildHash = await buildStaticSite(
        input,
        input.siteBuild,
        progress,
      );
    }
    directory = await mkdtemp(join(tmpdir(), "infrai-deployment-"));
    const filenames = new Set<string>();
    const executionFiles =
      input.container &&
      input.phase === "plan" &&
      input.operation === "DEPLOY" &&
      input.siteBuild?.healthPath
        ? await setManagedContainerHealthPath(
            snapshot.files,
            input.siteBuild.healthPath,
          )
        : snapshot.files;
    for (const file of executionFiles) {
      const name = file.path.slice("infra/terraform/".length);
      if (
        filenames.has(name) ||
        /(?:^override\.tf$|_override\.tf$|^backend\.tf$)/.test(name)
      )
        throw new Error("PLAN_MISMATCH");
      filenames.add(name);
      await writeFile(join(directory, name), file.content, { mode: 0o600 });
    }
    if (!filenames.has(".terraform.lock.hcl")) throw new Error("PLAN_MISMATCH");
    await writeFile(
      join(directory, "infrai_override.tf"),
      executionOverride(input.accountId),
      { mode: 0o600 },
    );
    if (input.container?.manageRepositoryImages) {
      const name = input.container.repositoryAddress.split(".")[1];
      await writeFile(
        join(directory, "infrai_ecr_override.tf"),
        `resource "aws_ecr_repository" "${name}" {\n  force_delete = true\n}\n`,
        { mode: 0o600 },
      );
    }
    await writeFile(
      join(directory, "infrai.auto.tfvars.json"),
      JSON.stringify(snapshot.variables),
      { mode: 0o600 },
    );
    const mirror =
      process.env.TERRAFORM_PROVIDER_MIRROR ?? "/opt/terraform-mirror";
    await writeFile(
      join(directory, "terraform.rc"),
      mirrorConfiguration(mirror),
      { mode: 0o600 },
    );
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      TF_CLI_CONFIG_FILE: join(directory, "terraform.rc"),
      TF_IN_AUTOMATION: "1",
      CHECKPOINT_DISABLE: "1",
      AWS_EC2_METADATA_DISABLED: "true",
      AWS_ACCESS_KEY_ID: input.credentials.accessKeyId,
      AWS_SECRET_ACCESS_KEY: input.credentials.secretAccessKey,
      AWS_SESSION_TOKEN: input.credentials.sessionToken,
      AWS_REGION: input.region,
    };
    await progress(
      "Inicializando o estado remoto e verificando o provider fixado.",
    );
    const init = await command(
      directory,
      [
        "init",
        "-input=false",
        "-no-color",
        "-lockfile=readonly",
        `-backend-config=bucket=${input.bucket}`,
        `-backend-config=key=${input.stateKey}`,
        `-backend-config=region=${input.region}`,
        `-backend-config=allowed_account_ids=["${input.accountId}"]`,
        "-backend-config=encrypt=true",
        "-backend-config=use_lockfile=true",
      ],
      env,
      120000,
      (message) => {
        void progress(message).catch(() => {});
      },
    );
    if (init.code !== 0) {
      if (input.phase === "plan")
        recordPlanningError("Falha no Terraform init", init);
      throw new Error("TERRAFORM_FAILED");
    }
    if (input.phase === "plan") {
      if (input.container && input.operation === "DEPLOY") {
        const build = input.siteBuild;
        if (!build || build.sourceKey !== `runs/${input.runId}/site/source.zip`)
          throw new SiteError(
            "CONTAINER_BUILD_FAILED",
            "O código da aplicação não foi preparado para o build da imagem ECS.",
          );
        await progress("Verificando o repositório ECR aprovado para a imagem.");
        const registryPlanFile = "infrai-registry.tfplan";
        const targetPlan = await command(
          directory,
          [
            "plan",
            "-json",
            "-input=false",
            "-no-color",
            "-lock-timeout=60s",
            `-target=${input.container.repositoryAddress}`,
            `-out=${registryPlanFile}`,
          ],
          env,
          120000,
        );
        if (targetPlan.code !== 0) {
          recordPlanningError(
            "Falha no plano de preparação do ECR",
            targetPlan,
          );
          throw new SiteError(
            "CONTAINER_BUILD_FAILED",
            "O Terraform não conseguiu preparar o repositório ECR. Confira as variáveis e permissões AWS.",
          );
        }
        const registryPlan = await command(
          directory,
          ["show", "-json", registryPlanFile],
          env,
          60000,
        );
        if (registryPlan.code !== 0) {
          recordPlanningError(
            "Falha ao abrir o plano de preparação do ECR",
            registryPlan,
          );
          throw new SiteError(
            "CONTAINER_BUILD_FAILED",
            "O plano de preparação do ECR não pôde ser revisado.",
          );
        }
        const { name, create } = registryPreparationPlan(
          JSON.parse(registryPlan.stdout),
          input.container.repositoryAddress,
          input,
        );
        if (create) {
          result.registryPreparation = "started";
          await progress(
            "Criando somente o repositório ECR necessário para o build.",
          );
          const prepared = await command(
            directory,
            [
              "apply",
              "-json",
              "-input=false",
              "-no-color",
              "-lock-timeout=60s",
              registryPlanFile,
            ],
            env,
            120000,
          );
          if (prepared.code !== 0) {
            recordPlanningError(
              "Falha ao aplicar o plano de preparação do ECR",
              prepared,
            );
            throw new SiteError(
              "CONTAINER_BUILD_FAILED",
              "A preparação do ECR falhou. Confira o estado do ambiente antes de tentar novamente.",
            );
          }
          result.registryPreparation = "ready";
        }
        const registry = ecrRegistry(input);
        const imageTag = `infrai-${input.runId}`;
        await buildCodeArtifact(
          input,
          {
            ...build,
            container: {
              repositoryName: name,
              registry,
              image: `${registry}/${name}:${imageTag}`,
            },
          },
          progress,
        );
        const digest = await imageDigest(input, name, { imageTag });
        await writeFile(
          join(directory, "infrai.auto.tfvars.json"),
          JSON.stringify({
            ...snapshot.variables,
            [input.container.imageVariable]:
              `${registry}/${name}@sha256:${digest}`,
          }),
          { mode: 0o600 },
        );
        result.siteBuildHash = digest;
        await progress(
          "Imagem publicada no ECR e fixada pelo digest no plano do ECS.",
        );
      }
      let destruction: Awaited<ReturnType<typeof prepareSiteDestruction>> =
        null;
      if (input.site && input.operation === "DESTROY") {
        const state = await command(directory, ["show", "-json"], env, 60000);
        if (state.code !== 0)
          throw new SiteError(
            "SITE_DESTRUCTION_FAILED",
            "Não foi possível consultar o estado antes de planejar a destruição.",
          );
        try {
          destruction = await prepareSiteDestruction(
            s3,
            input,
            JSON.parse(state.stdout),
            progress,
          );
        } catch (error) {
          logEvent("error", "deployment.site_destruction_failed", {
            ...errorFields(error),
            runId: input.runId,
            stage: "PLAN",
          });
          if (error instanceof SiteError) throw error;
          throw new SiteError(
            "SITE_DESTRUCTION_FAILED",
            "Não foi possível revisar as versões do site. Confira as permissões de leitura do bucket e do estado antes de gerar outro plano.",
          );
        }
        if (destruction) {
          if (filenames.has(destructionBindingFile(input.runId)))
            throw new Error("PLAN_MISMATCH");
          if (
            snapshot.files.some((file) =>
              file.content.includes(`variable "${destruction!.variable}"`),
            )
          )
            throw new Error("PLAN_MISMATCH");
          await writeFile(
            join(directory, destructionBindingFile(input.runId)),
            `variable "${destruction.variable}" {\n  type = string\n  default = "${destruction.hash}"\n}\n`,
            { mode: 0o600 },
          );
        }
      }
      await progress(
        input.operation === "DESTROY"
          ? "Planejando a destruição dos recursos deste ambiente."
          : "Consultando a AWS e planejando as alterações.",
      );
      const plan = await command(
        directory,
        [
          "plan",
          "-json",
          "-input=false",
          "-no-color",
          "-lock-timeout=60s",
          "-out=tfplan",
          ...(input.operation === "DESTROY" ? ["-destroy"] : []),
        ],
        env,
        40 * 60000,
        (message) => {
          void progress(message).catch(() => {});
        },
      );
      planSummary = summarizeTerraformPlan(plan.stdout);
      if (plan.code !== 0) {
        recordPlanningError("Falha no Terraform plan", plan);
        throw new Error("TERRAFORM_FAILED");
      }
      const show = await command(
        directory,
        ["show", "-json", "tfplan"],
        env,
        60000,
      );
      if (show.code !== 0) {
        recordPlanningError(
          "O Terraform gerou o plano, mas houve erro ao abrir a saída",
          show,
        );
        throw new Error("TERRAFORM_FAILED");
      }
      const evaluatedPlan = JSON.parse(show.stdout);
      const saved = await readFile(join(directory, "tfplan"));
      const planHash = sha256(saved);
      try {
        const rendered = await command(
          directory,
          ["show", "-no-color", "tfplan"],
          env,
          60000,
        );
        if (rendered.code !== 0) throw new Error("PLAN_LOG_RENDER_FAILED");
        await savePlanLog(
          redactTerraformPlan(
            rendered.stdout,
            evaluatedPlan,
            input.credentials,
          ),
          planHash,
        );
      } catch {
        logs.push(
          "A saída nativa do plano ficou indisponível. As alterações ficam no resumo.",
        );
      }
      // Keep the native Terraform output available even if a subsequent
      // application check rejects the plan before it can be approved.
      result.changes = planChanges(evaluatedPlan);
      if (
        input.container &&
        input.operation === "DEPLOY" &&
        result.siteBuildHash
      )
        verifyEcsImagePlan(
          evaluatedPlan,
          input.container,
          result.siteBuildHash,
          input,
        );
      if (input.operation === "DEPLOY") {
        validateAwsDeploymentPlan(evaluatedPlan);
        await validateCloudFrontPolicies(
          evaluatedPlan,
          input.credentials,
          progress,
        );
      }
      if (destruction) {
        const target = validateDestructionPlan(
          evaluatedPlan,
          input,
          destruction.hash,
        );
        if (target.bucket !== destruction.bucket)
          throw new SiteError(
            "SITE_DESTRUCTION_FAILED",
            "O bucket do estado mudou durante o planejamento. Gere outro plano antes de destruir.",
          );
      }
      if (input.site && input.operation === "DEPLOY") {
        const { resource_changes } = evaluatedPlan as {
          resource_changes?: Array<{
            type?: string;
            change: { actions: string[] };
          }>;
        };
        const resources = (resource_changes ?? []).filter(
          (r) => !r.change.actions.every((a) => a === "delete"),
        );
        if (
          resources.filter((r) => r.type === "aws_s3_bucket").length !== 1 ||
          resources.filter((r) => r.type === "aws_cloudfront_distribution")
            .length !== 1
        )
          throw new SiteError(
            "SITE_CONFIGURATION_REQUIRED",
            "A publicação automática exige um pacote com um único bucket S3 e uma distribuição CloudFront.",
          );
      }
      result.planHash = planHash;
      await s3.send(
        new PutObjectCommand({
          ...base,
          Key: `runs/${input.runId}/plan/tfplan`,
          Body: saved,
          ServerSideEncryption: "AES256",
        }),
      );
      logs.push(
        `Plano salvo: ${result.changes.length} recurso(s) com alterações. Aguardando aprovação.`,
      );
    } else {
      const object = await s3.send(
        new GetObjectCommand({
          ...base,
          Key: `runs/${input.runId}/plan/tfplan`,
        }),
      );
      if ((object.ContentLength ?? 0) > 50_000_000)
        throw new Error("PLAN_MISMATCH");
      const saved = await object.Body!.transformToByteArray();
      if (input.planHash) result.planHash = input.planHash;
      if (sha256(saved) !== input.planHash) throw new Error("PLAN_MISMATCH");
      await writeFile(join(directory, "tfplan"), saved, { mode: 0o600 });
      if (input.container && input.operation === "DEPLOY") {
        if (!input.siteBuildHash)
          throw new SiteError(
            "CONTAINER_BUILD_FAILED",
            "O plano salvo não tem o digest da imagem ECS.",
          );
        const shown = await command(
          directory,
          ["show", "-json", "tfplan"],
          env,
          60000,
        );
        if (shown.code !== 0) throw new Error("PLAN_MISMATCH");
        const name = verifyEcsImagePlan(
          JSON.parse(shown.stdout),
          input.container,
          input.siteBuildHash,
          input,
        );
        if (
          (await imageDigest(input, name, {
            imageDigest: `sha256:${input.siteBuildHash}`,
          })) !== input.siteBuildHash
        )
          throw new Error("PLAN_MISMATCH");
      }
      if (input.site && input.operation === "DESTROY") {
        const show = await command(
          directory,
          ["show", "-json", "tfplan"],
          env,
          60000,
        );
        if (show.code !== 0)
          throw new SiteError(
            "SITE_DESTRUCTION_FAILED",
            "Não foi possível revisar o plano salvo da destruição.",
          );
        try {
          await removeApprovedSiteVersions(
            s3,
            input,
            JSON.parse(show.stdout),
            progress,
          );
        } catch (error) {
          logEvent("error", "deployment.site_destruction_failed", {
            ...errorFields(error),
            runId: input.runId,
            stage: "DESTROY_FILES",
          });
          if (error instanceof SiteError) throw error;
          throw new SiteError(
            "SITE_DESTRUCTION_FAILED",
            "A AWS não conseguiu concluir a remoção das versões confirmadas. Revise as permissões, a retenção e o estado do bucket antes de gerar outro plano.",
          );
        }
      }
      await progress(
        "Executando o plano aprovado. Alterações de estado concorrentes serão recusadas pelo Terraform.",
      );
      const applied = await command(
        directory,
        [
          "apply",
          "-json",
          "-input=false",
          "-no-color",
          "-lock-timeout=60s",
          "tfplan",
        ],
        env,
        40 * 60000,
        (message) => {
          void progress(message).catch(() => {});
        },
      );
      if (applied.code !== 0) {
        const diagnostics = terraformErrors(
          applied.stdout,
          applied.stderr ?? "",
        );
        if (diagnostics) {
          try {
            // The hash-checked plan supplies sensitive value masks for the error text.
            const shown = await command(
              directory,
              ["show", "-json", "tfplan"],
              env,
              15000,
            );
            if (shown.code === 0) {
              const safe = redactTerraformPlan(
                diagnostics,
                JSON.parse(shown.stdout),
                input.credentials,
              );
              const excerpt =
                safe.length > 12000
                  ? `${safe.slice(0, 12000)}\n[Diagnóstico truncado]`
                  : safe;
              for (const part of excerpt.match(/[\s\S]{1,480}/g) ?? [])
                logs.push(`Terraform apply: ${part}`);
            }
          } catch {
            // The apply result still has its categorized failure when redaction fails.
          }
        }
        throw new Error("TERRAFORM_FAILED");
      }
      if (input.operation === "DEPLOY" && !input.site) {
        result.apiUrl = apiUrlFromApply(applied.stdout);
      } else if (input.operation === "DEPLOY" && input.site) {
        const state = await command(directory, ["show", "-json"], env, 60000);
        if (state.code !== 0)
          throw new SiteError(
            "SITE_PUBLISH_FAILED",
            "Não foi possível consultar o destino do site no estado Terraform.",
          );
        try {
          result.siteUrl = await publishStaticSite(
            input,
            JSON.parse(state.stdout),
            progress,
          );
        } catch (error) {
          if (error instanceof SiteError) throw error;
          throw new SiteError(
            "SITE_PUBLISH_FAILED",
            "Não foi possível publicar ou verificar o site. Confira as permissões S3 e CloudFront da conexão e o estado da distribuição.",
          );
        }
      }
      logs.push(
        input.operation === "DESTROY"
          ? "Destruição concluída. O bucket de estado e a conexão AWS foram preservados."
          : "Implantação da infraestrutura concluída.",
      );
    }
    result.success = true;
  } catch (error) {
    result.errorCode =
      error instanceof SiteError
        ? error.code
        : error instanceof InvalidLambdaArtifact
          ? "LAMBDA_ARTIFACT_UNAVAILABLE"
          : error instanceof InvalidAwsConfiguration
            ? "AWS_CONFIGURATION_INVALID"
            : error instanceof Error && error.message === "PLAN_MISMATCH"
              ? "PLAN_MISMATCH"
              : "TERRAFORM_FAILED";
    if (
      error instanceof SiteError ||
      error instanceof InvalidAwsConfiguration ||
      error instanceof InvalidLambdaArtifact
    )
      logs.push(error.message.slice(0, 500));
    if (
      input.phase === "plan" &&
      (error instanceof z.ZodError || error instanceof SyntaxError)
    ) {
      logEvent("warn", "deployment.plan_output_invalid", {
        runId: input.runId,
        stage: "PLAN",
        failureType: error instanceof z.ZodError ? "schema" : "json",
      });
      logs.push(
        "O executor não conseguiu interpretar a saída do plano Terraform. O plano não foi liberado para aplicação.",
      );
    }
    if (input.phase === "apply" && input.planHash && !result.planHash)
      result.planHash = input.planHash;
    logs.push(
      "A operação não foi concluída. Confira as permissões, variáveis e o estado do ambiente antes de planejar novamente. Não há rollback automático.",
    );
  } finally {
    await writes.catch(() => {});
    if (input.phase === "plan" && !hasPlanLog) {
      const changes = result.changes.length
        ? result.changes.map(
            ({ address, actions }) => `${actions.join(" + ")} ${address}`,
          )
        : planSummary;
      const text = [
        result.success
          ? "Resumo do plano Terraform"
          : "O planejamento terminou antes de liberar o plano para aplicação.",
        ...(changes.length ? [changes.join("\n")] : []),
        ...(planFailureText ? [planFailureText] : []),
        logs.join("\n"),
      ]
        .filter(Boolean)
        .join("\n\n");
      await savePlanLog(text, result.planHash ?? null).catch(() => {
        logs.push(
          "O armazenamento do plano está indisponível. Os registros da execução foram preservados.",
        );
        if (planFailureText)
          for (const part of planFailureText
            .slice(0, 12000)
            .match(/[\s\S]{1,480}/g) ?? [])
            logs.push(`Terraform plan: ${part}`);
      });
    }
    if (
      (input.site || input.lambda || input.container) &&
      input.operation === "DEPLOY"
    ) {
      const url = new URL(
        `https://s3.console.aws.amazon.com/s3/buckets/${input.bucket}`,
      );
      url.searchParams.set("region", input.region);
      url.searchParams.set("prefix", `runs/${input.runId}/site/logs/`);
      logs.push(`Logs privados do build: ${url.toString()}`);
    }
    try {
      await s3.send(
        new PutObjectCommand({
          ...base,
          Key: `${input.prefix}/result.json`,
          Body: JSON.stringify(result),
          ServerSideEncryption: "AES256",
          ContentType: "application/json",
        }),
      );
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
  await s3
    .send(
      new DeleteObjectCommand({ ...base, Key: `${input.prefix}/input.json` }),
    )
    .catch(() => {});
  return result.success;
}

export async function runFromUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RunnerInputError("RUNNER_INPUT_INVALID", "url");
  }
  if (
    parsed.protocol !== "https:" ||
    !/\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(parsed.hostname)
  )
    throw new RunnerInputError("RUNNER_INPUT_INVALID", "url");
  const response = await fetch(parsed, {
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  }).catch(() => {
    throw new RunnerInputError("RUNNER_MANIFEST_UNAVAILABLE");
  });
  if (
    !response.ok ||
    Number(response.headers.get("content-length") ?? 0) > 8_000_000
  )
    throw new RunnerInputError("RUNNER_MANIFEST_UNAVAILABLE");
  const raw = await response.text().catch(() => {
    throw new RunnerInputError("RUNNER_MANIFEST_UNAVAILABLE");
  });
  if (Buffer.byteLength(raw) > 8_000_000)
    throw new RunnerInputError("RUNNER_INPUT_INVALID");
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch {
    throw new RunnerInputError("RUNNER_INPUT_INVALID");
  }
  return executeDeployment(manifest);
}
