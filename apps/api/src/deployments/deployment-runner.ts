import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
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
  changesSchema,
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
) {
  return new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    const child = spawn("terraform", args, {
      cwd: directory,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let exceeded = false;
    const timer = setTimeout(() => {
      exceeded = true;
      child.kill("SIGKILL");
    }, timeout);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length + chunk.length > 16_000_000) {
        exceeded = true;
        child.kill("SIGKILL");
      } else stdout += chunk.toString();
    });
    // Provider diagnostics can contain credentials or secret variable values.
    child.stderr.resume();
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("TERRAFORM_FAILED"));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (exceeded) reject(new Error("TERRAFORM_FAILED"));
      else resolve({ code: code ?? 1, stdout });
    });
  });
}

export function planChanges(json: unknown) {
  const plan = z
    .object({
      resource_changes: z
        .array(
          z.object({
            address: z.string(),
            change: z.object({ actions: z.array(z.string()) }),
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
      .map((item) => ({ address: item.address, actions: item.change.actions })),
  );
}

export async function executeDeployment(
  manifest: unknown,
  command = terraformCommand,
) {
  const input = manifestSchema.parse(manifest);
  const snapshot: DeploymentSnapshot = snapshotSchema.parse({
    files: input.files,
    variables: input.variables,
    artifactId: input.artifactId,
    sourceKind: input.sourceKind,
  });
  if (
    input.contentHash !== snapshotHash(snapshot) ||
    input.prefix !== `runs/${input.runId}/${input.phase}` ||
    String(snapshot.variables.aws_region) !== input.region
  )
    throw new Error("PLAN_MISMATCH");
  const s3 = new S3Client({
    region: input.region,
    credentials: input.credentials,
  });
  const base = { Bucket: input.bucket, ExpectedBucketOwner: input.accountId };
  const logs: string[] = [];
  const progress = async (message: string) => {
    logs.push(message);
    await s3.send(
      new PutObjectCommand({
        ...base,
        Key: `${input.prefix}/progress.json`,
        Body: JSON.stringify({ logs }),
        ServerSideEncryption: "AES256",
        ContentType: "application/json",
      }),
    );
  };
  const result: {
    runId: string;
    phase: "plan" | "apply";
    success: boolean;
    contentHash: string;
    planHash?: string;
    changes: z.infer<typeof changesSchema>;
    logs: string[];
    errorCode?: string;
  } = {
    runId: input.runId,
    phase: input.phase,
    success: false,
    contentHash: input.contentHash,
    changes: [],
    logs,
  };
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "infrai-deployment-"));
    const filenames = new Set<string>();
    for (const file of snapshot.files) {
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
        `-backend-config=expected_bucket_owner=${input.accountId}`,
        "-backend-config=encrypt=true",
        "-backend-config=use_lockfile=true",
      ],
      env,
      120000,
    );
    if (init.code !== 0) throw new Error("TERRAFORM_FAILED");
    if (input.phase === "plan") {
      await progress(
        input.operation === "DESTROY"
          ? "Planejando a destruição dos recursos deste ambiente."
          : "Consultando a AWS e planejando as alterações.",
      );
      const plan = await command(
        directory,
        [
          "plan",
          "-input=false",
          "-no-color",
          "-lock-timeout=60s",
          "-out=tfplan",
          ...(input.operation === "DESTROY" ? ["-destroy"] : []),
        ],
        env,
      );
      if (plan.code !== 0) throw new Error("TERRAFORM_FAILED");
      const show = await command(
        directory,
        ["show", "-json", "tfplan"],
        env,
        60000,
      );
      if (show.code !== 0) throw new Error("TERRAFORM_FAILED");
      result.changes = planChanges(JSON.parse(show.stdout));
      const saved = await readFile(join(directory, "tfplan"));
      result.planHash = sha256(saved);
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
      await progress(
        "Executando o plano aprovado. Alterações de estado concorrentes serão recusadas pelo Terraform.",
      );
      const applied = await command(
        directory,
        ["apply", "-input=false", "-no-color", "-lock-timeout=60s", "tfplan"],
        env,
      );
      if (applied.code !== 0) throw new Error("TERRAFORM_FAILED");
      logs.push(
        input.operation === "DESTROY"
          ? "Destruição concluída. O bucket de estado e a conexão AWS foram preservados."
          : "Implantação da infraestrutura concluída.",
      );
    }
    result.success = true;
  } catch (error) {
    result.errorCode =
      error instanceof Error && error.message === "PLAN_MISMATCH"
        ? "PLAN_MISMATCH"
        : "TERRAFORM_FAILED";
    if (input.phase === "apply" && input.planHash && !result.planHash)
      result.planHash = input.planHash;
    logs.push(
      "A operação não foi concluída. Confira as permissões, variáveis e o estado do ambiente antes de planejar novamente. Não há rollback automático.",
    );
  } finally {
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
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" ||
    !/\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(parsed.hostname)
  )
    throw new Error("INVALID_INPUT_URL");
  const response = await fetch(parsed, {
    signal: AbortSignal.timeout(30000),
    redirect: "error",
  });
  if (
    !response.ok ||
    Number(response.headers.get("content-length") ?? 0) > 1_000_000
  )
    throw new Error("INVALID_INPUT");
  const raw = await response.text();
  if (Buffer.byteLength(raw) > 1_000_000) throw new Error("INVALID_INPUT");
  return executeDeployment(JSON.parse(raw));
}
