import {
  CodeBuildClient,
  CreateProjectCommand,
  DeleteProjectCommand,
  StartBuildCommand,
  BatchGetBuildsCommand,
  StopBuildCommand,
  type Build as CodeBuildExecution,
} from "@aws-sdk/client-codebuild";
import {
  IAMClient,
  CreateRoleCommand,
  PutRolePolicyCommand,
  DeleteRolePolicyCommand,
  DeleteRoleCommand,
} from "@aws-sdk/client-iam";
import {
  S3Client,
  GetBucketVersioningCommand,
  GetObjectCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import {
  CloudFrontClient,
  CreateInvalidationCommand,
  GetInvalidationCommand,
  GetDistributionCommand,
} from "@aws-sdk/client-cloudfront";
import { SiteError, readSiteZip, siteTarget } from "./site-assets.js";
import { sha256 } from "./deployment.contracts.js";
import { errorFields, logEvent } from "../observability/logging.js";

type Context = {
  runId: string;
  bucket: string;
  accountId: string;
  region: string;
  credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
  };
};
type Build = {
  sourceKey: string;
  sourceHash: string;
  rootDirectory: string;
  installDirectory?: string | undefined;
  outputDirectory: string;
  installCommand: string;
  buildCommand: string;
  entry?: string | undefined;
  container?: { repositoryName: string; registry: string; image: string };
};
type Progress = (message: string) => Promise<void>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const shell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

export function isBuildRolePropagationError(error: unknown) {
  return (
    error instanceof Error &&
    error.name === "InvalidInputException" &&
    /not authorized to perform: sts:AssumeRole on service role/i.test(
      error.message,
    )
  );
}
export function isQueuedBuildRoleFailure(
  build: CodeBuildExecution,
  roleArn: string,
) {
  const phases = build.phases ?? [];
  return (
    build.buildStatus === "FAILED" &&
    phases.every(({ phaseType }) =>
      ["SUBMITTED", "QUEUED", "COMPLETED"].includes(phaseType ?? ""),
    ) &&
    phases.some(
      ({ phaseType, phaseStatus, contexts }) =>
        phaseType === "QUEUED" &&
        // CodeBuild also returns CLIENT_ERROR at runtime for a denied queue
        // transition, despite the SDK's narrower StatusType declaration.
        ["CLIENT_ERROR", "FAILED"].includes(String(phaseStatus)) &&
        contexts?.some(
          ({ statusCode, message }) =>
            statusCode === "ACCESS_DENIED" &&
            !!message?.includes(`Unable to assume role ${roleArn} for build`),
        ),
    )
  );
}
export function codebuildLogsLocation(
  input: Pick<Context, "bucket" | "runId">,
) {
  // CodeBuild validates a bucket/prefix, not a directory ending in '/'.
  return `${input.bucket}/runs/${input.runId}/site/logs`;
}
export function codebuildFailure(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : "";
  if (isBuildRolePropagationError(error))
    return {
      code: "CODEBUILD_ROLE_UNAVAILABLE",
      message:
        "A AWS ainda não conseguiu assumir a role temporária do build. A propagação IAM excedeu o prazo de preparação.",
    };
  if (/AccessDenied|Unauthorized/.test(name))
    return {
      code: "CODEBUILD_ACCESS_DENIED",
      message:
        "A conexão AWS precisa permitir CodeBuild e o gerenciamento das roles temporárias de build. Atualize a policy da conexão antes de publicar.",
    };
  if (/Invalid logsConfig|s3Logs location/i.test(message))
    return {
      code: "CODEBUILD_LOGS_CONFIG_INVALID",
      message:
        "A AWS recusou a configuração do destino dos logs do build. A compilação não foi iniciada.",
    };
  if (/concurrent.*(?:limit|quota)|account.*concurrent/i.test(message))
    return {
      code: "CODEBUILD_QUOTA_EXCEEDED",
      message:
        "A quota de builds simultâneos da conta AWS impediu o início. Verifique a quota do CodeBuild na região selecionada.",
    };
  if (name === "InvalidInputException")
    return {
      code: "CODEBUILD_CONFIG_INVALID",
      message:
        "A AWS recusou a configuração do projeto CodeBuild antes de iniciar a compilação.",
    };
  return {
    code: "CODEBUILD_FAILED",
    message:
      "A AWS não conseguiu preparar ou concluir o build isolado. Verifique a região e a disponibilidade do CodeBuild.",
  };
}

export function buildRolePolicy(input: Context, repositoryName?: string) {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Action: ["s3:GetBucketLocation", "s3:GetBucketAcl"],
        Resource: `arn:aws:s3:::${input.bucket}`,
      },
      {
        Effect: "Allow",
        Action: ["s3:GetObject", "s3:GetObjectVersion"],
        Resource: `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/source.zip`,
      },
      {
        Effect: "Allow",
        Action: ["s3:PutObject"],
        Resource: `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/build.zip`,
      },
      {
        Effect: "Allow",
        Action: ["s3:PutObject"],
        Resource: `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/logs/*`,
      },
      ...(repositoryName
        ? [
            {
              Effect: "Allow",
              Action: "ecr:GetAuthorizationToken",
              Resource: "*",
            },
            {
              Effect: "Allow",
              Action: [
                "ecr:BatchCheckLayerAvailability",
                "ecr:InitiateLayerUpload",
                "ecr:UploadLayerPart",
                "ecr:CompleteLayerUpload",
                "ecr:PutImage",
                "ecr:BatchGetImage",
              ],
              Resource: `arn:aws:ecr:${input.region}:${input.accountId}:repository/${repositoryName}`,
            },
          ]
        : []),
    ],
  };
}
export function buildSpecification(build: Build) {
  if (build.container) {
    const { registry, image } = build.container;
    return JSON.stringify({
      version: "0.2",
      phases: {
        build: {
          commands: [
            'aws ecr get-login-password --region "$AWS_DEFAULT_REGION" | docker login --username AWS --password-stdin ' +
              shell(registry),
            `docker build --platform linux/amd64 -t ${shell(image)} .`,
            `docker push ${shell(image)}`,
          ],
        },
      },
    });
  }
  // Builds get a fresh CodeBuild container and a role scoped to this source/output,
  // never the deployment session, database, signing key or GitHub App credentials.
  return JSON.stringify({
    version: "0.2",
    phases: {
      install: { "runtime-versions": { nodejs: 22 } },
      build: {
        commands: [
          `cd "$CODEBUILD_SRC_DIR"/${shell(build.installDirectory ?? build.rootDirectory)}`,
          build.installCommand,
          `cd "$CODEBUILD_SRC_DIR"/${shell(build.rootDirectory)}`,
          build.buildCommand,
          // Publish only an explicit, non-symlink directory inside the source tree.
          `INFRAI_OUTPUT=${shell(build.outputDirectory)} INFRAI_ENTRY=${shell(build.entry ?? "index.html")} node -e 'const fs=require("fs"),p=require("path");const root=fs.realpathSync(process.cwd());const out=fs.realpathSync(process.env.INFRAI_OUTPUT);if(out!==root&&!out.startsWith(root+p.sep))process.exit(1);if(!fs.statSync(p.join(out,process.env.INFRAI_ENTRY)).isFile())process.exit(1);const dest=p.join(process.env.CODEBUILD_SRC_DIR,".infrai-output");fs.rmSync(dest,{recursive:true,force:true});fs.mkdirSync(dest,{recursive:true});for(const n of fs.readdirSync(out)){if([".infrai-output","node_modules",".git"].includes(n))continue;fs.cpSync(p.join(out,n),p.join(dest,n),{recursive:true,dereference:false,filter:s=>!fs.lstatSync(s).isSymbolicLink()});}'`,
        ],
      },
    },
    artifacts: {
      files: ["**/*"],
      "base-directory": ".infrai-output",
      "discard-paths": "no",
    },
  });
}
export async function buildStaticSite(
  input: Context,
  build: Build,
  progress: Progress,
) {
  return sha256(await buildCodeArtifact(input, build, progress));
}
export async function buildCodeArtifact(
  input: Context,
  build: Build,
  progress: Progress,
) {
  const application = build.container
    ? "da imagem ECS"
    : build.entry
      ? "da Lambda"
      : "do frontend";
  const options = {
    region: input.region,
    credentials: input.credentials,
    maxAttempts: 2,
  };
  const iam = new IAMClient(options),
    codebuild = new CodeBuildClient(options),
    s3 = new S3Client(options);
  const name = `infrai-build-${input.runId}`;
  const roleArn = `arn:aws:iam::${input.accountId}:role/${name}`;
  const projectArn = `arn:aws:codebuild:${input.region}:${input.accountId}:project/${name}`;
  let roleCreated = false,
    projectCreated = false,
    buildId: string | undefined,
    done = false;
  let stage = "SOURCE";
  try {
    const object = await s3.send(
      new GetObjectCommand({
        Bucket: input.bucket,
        ExpectedBucketOwner: input.accountId,
        Key: build.sourceKey,
      }),
    );
    if (
      (object.ContentLength ?? 0) > 20_000_000 ||
      sha256(await object.Body!.transformToByteArray()) !== build.sourceHash
    )
      throw new SiteError(
        "SITE_BUILD_FAILED",
        "O código do build mudou. Inicie outro deploy.",
      );
    await progress(
      `Preparando o build isolado ${application} no AWS CodeBuild.`,
    );
    stage = "CREATE_ROLE";
    await iam.send(
      new CreateRoleCommand({
        RoleName: name,
        Tags: [{ Key: "infrai-run", Value: input.runId }],
        AssumeRolePolicyDocument: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: { Service: "codebuild.amazonaws.com" },
              Action: "sts:AssumeRole",
              Condition: {
                StringEquals: { "aws:SourceAccount": input.accountId },
                ArnEquals: { "aws:SourceArn": projectArn },
              },
            },
          ],
        }),
      }),
    );
    roleCreated = true;
    stage = "ROLE_POLICY";
    await iam.send(
      new PutRolePolicyCommand({
        RoleName: name,
        PolicyName: "BuildArtifacts",
        PolicyDocument: JSON.stringify(
          buildRolePolicy(input, build.container?.repositoryName),
        ),
      }),
    );
    // IAM trust/policy propagation is eventual. Share this deadline with
    // retries of builds that fail in the queue before starting execution.
    stage = "CREATE_PROJECT";
    const roleDeadline = Date.now() + 60000;
    for (let attempt = 0; ; attempt++) {
      try {
        await codebuild.send(
          new CreateProjectCommand({
            name,
            serviceRole: roleArn,
            timeoutInMinutes: 20,
            queuedTimeoutInMinutes: 5,
            concurrentBuildLimit: 1,
            source: {
              type: "S3",
              location: `${input.bucket}/${build.sourceKey}`,
              buildspec: buildSpecification(build),
            },
            artifacts: build.container
              ? { type: "NO_ARTIFACTS" }
              : {
                  type: "S3",
                  location: input.bucket,
                  path: `runs/${input.runId}/site`,
                  name: "build.zip",
                  namespaceType: "NONE",
                  packaging: "ZIP",
                  encryptionDisabled: false,
                },
            environment: {
              type: "LINUX_CONTAINER",
              image: "aws/codebuild/standard:7.0",
              computeType: "BUILD_GENERAL1_SMALL",
              privilegedMode: !!build.container,
            },
            logsConfig: {
              cloudWatchLogs: { status: "DISABLED" },
              s3Logs: {
                status: "ENABLED",
                location: codebuildLogsLocation(input),
                encryptionDisabled: false,
              },
            },
            tags: [{ key: "infrai-run", value: input.runId }],
          }),
        );
        projectCreated = true;
        break;
      } catch (error) {
        if (!isBuildRolePropagationError(error) || Date.now() >= roleDeadline)
          throw error;
        if (attempt === 0)
          await progress(
            "Aguardando a propagação da role IAM temporária do build.",
          );
        await pause(Math.min(2000 * (attempt + 1), 8000));
      }
    }
    async function startBuild(attempt: number) {
      stage = "START_BUILD";
      const start = await codebuild.send(
        new StartBuildCommand({
          projectName: name,
          idempotencyToken: attempt
            ? `${input.runId}-iam-${attempt}`
            : input.runId,
        }),
      );
      if (!start.build?.id)
        throw new SiteError(
          "SITE_BUILD_FAILED",
          "O CodeBuild não confirmou o início do build.",
        );
      stage = "BUILD_STATUS";
      return start.build.id;
    }
    let buildAttempt = 0;
    buildId = await startBuild(buildAttempt);
    const deadline = Date.now() + 26 * 60000;
    let lastPhase = "",
      lastProgress = 0;
    while (Date.now() < deadline) {
      const result = (
        await codebuild.send(new BatchGetBuildsCommand({ ids: [buildId] }))
      ).builds?.[0];
      if (!result)
        throw new SiteError(
          "SITE_BUILD_FAILED",
          "O build não pôde ser consultado.",
        );
      const phase = result.currentPhase ?? "QUEUED";
      if (phase !== lastPhase || Date.now() - lastProgress > 30000) {
        const labels: Record<string, string> = {
          SUBMITTED: "Solicitando capacidade",
          QUEUED: "Aguardando capacidade",
          PROVISIONING: "Iniciando o ambiente",
          DOWNLOAD_SOURCE: "Baixando o código",
          INSTALL: "Preparando Node.js",
          PRE_BUILD: "Preparando dependências",
          BUILD: "Instalando dependências e compilando",
          POST_BUILD: "Finalizando o build",
          UPLOAD_ARTIFACTS: "Salvando o pacote compilado",
          FINALIZING: "Encerrando o build",
          COMPLETED: "Build encerrado",
        };
        await progress(
          `${labels[phase] ?? "Compilando a aplicação"} no CodeBuild.`,
        );
        lastPhase = phase;
        lastProgress = Date.now();
      }
      if (result.buildStatus === "SUCCEEDED") {
        done = true;
        if (build.container) return new Uint8Array();
        stage = "BUILD_OUTPUT";
        const output = await s3.send(
          new GetObjectCommand({
            Bucket: input.bucket,
            ExpectedBucketOwner: input.accountId,
            Key: `runs/${input.runId}/site/build.zip`,
          }),
        );
        if ((output.ContentLength ?? 0) > 60_000_000)
          throw new SiteError(
            "SITE_BUILD_FAILED",
            "O build excede o limite de publicação.",
          );
        const bytes = await output.Body!.transformToByteArray();
        if (!build.entry && !readSiteZip(bytes)["index.html"])
          throw new SiteError(
            "SITE_BUILD_FAILED",
            "O build não contém index.html na pasta de saída.",
          );
        return bytes;
      }
      if (
        ["FAILED", "FAULT", "STOPPED", "TIMED_OUT"].includes(
          result.buildStatus ?? "",
        )
      ) {
        done = true;
        if (isQueuedBuildRoleFailure(result, roleArn)) {
          stage = "QUEUE_ROLE";
          const retryDelay = 3000 * (buildAttempt + 1);
          if (buildAttempt >= 2 || Date.now() + retryDelay >= roleDeadline)
            throw new SiteError(
              "SITE_BUILD_FAILED",
              "O CodeBuild não conseguiu assumir a role temporária antes de baixar o código. Verifique a confiança IAM da role de build.",
            );
          await progress(
            "A role temporária ainda não está disponível para o CodeBuild. Tentando iniciar o build novamente.",
          );
          await pause(retryDelay);
          buildId = await startBuild(++buildAttempt);
          done = false;
          lastPhase = "";
          continue;
        }
        throw new SiteError(
          "SITE_BUILD_FAILED",
          `O build ${application} falhou. Confira os registros do CodeBuild.`,
        );
      }
      await pause(3000);
    }
    throw new SiteError("SITE_BUILD_FAILED", "O build excedeu o tempo limite.");
  } catch (error) {
    const failure = codebuildFailure(error);
    logEvent("error", "deployment.site_build_failed", {
      ...errorFields(error),
      runId: input.runId,
      stage,
      code: error instanceof SiteError ? error.code : failure.code,
    });
    if (error instanceof SiteError) throw error;
    throw new SiteError("SITE_BUILD_FAILED", failure.message);
  } finally {
    if (buildId && !done)
      await codebuild
        .send(new StopBuildCommand({ id: buildId }))
        .catch(() => {});
    if (projectCreated)
      await codebuild.send(new DeleteProjectCommand({ name })).catch(() => {});
    if (roleCreated) {
      await iam
        .send(
          new DeleteRolePolicyCommand({
            RoleName: name,
            PolicyName: "BuildArtifacts",
          }),
        )
        .catch(() => {});
      await iam.send(new DeleteRoleCommand({ RoleName: name })).catch(() => {});
    }
  }
}
export const contentType = (name: string) =>
  (
    ({
      html: "text/html; charset=utf-8",
      css: "text/css; charset=utf-8",
      js: "text/javascript; charset=utf-8",
      mjs: "text/javascript; charset=utf-8",
      json: "application/json",
      svg: "image/svg+xml",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      ico: "image/x-icon",
      woff: "font/woff",
      woff2: "font/woff2",
      txt: "text/plain; charset=utf-8",
      xml: "application/xml",
      pdf: "application/pdf",
      wasm: "application/wasm",
    }) as Record<string, string>
  )[name.split(".").at(-1) ?? ""] ?? "application/octet-stream";

async function ensureSiteVersioning(
  s3: S3Client,
  bucket: { Bucket: string; ExpectedBucketOwner: string },
  progress: Progress,
) {
  const versioning = await s3.send(new GetBucketVersioningCommand(bucket));
  if (versioning.Status === "Enabled") return;
  if (versioning.Status === "Suspended")
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O versionamento do bucket do site está suspenso. Reative o versionamento para publicar.",
    );
  await progress("Ativando o versionamento do bucket do site.");
  await s3.send(
    new PutBucketVersioningCommand({
      ...bucket,
      VersioningConfiguration: { Status: "Enabled" },
    }),
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await s3.send(new GetBucketVersioningCommand(bucket));
    if (current.Status === "Enabled") return;
    if (current.Status === "Suspended") break;
    if (attempt < 4) await pause(2000);
  }
  throw new SiteError(
    "SITE_PUBLISH_FAILED",
    "O S3 ainda não confirmou o versionamento do bucket do site. Tente publicar novamente após a ativação.",
  );
}

export async function publishStaticSite(
  input: Context & { siteBuildHash?: string | undefined },
  state: unknown,
  progress: Progress,
) {
  const target = siteTarget(state, input.bucket);
  const options = {
    region: input.region,
    credentials: input.credentials,
    maxAttempts: 2,
  };
  const s3 = new S3Client(options),
    cloudfront = new CloudFrontClient(options);
  const object = await s3.send(
    new GetObjectCommand({
      Bucket: input.bucket,
      ExpectedBucketOwner: input.accountId,
      Key: `runs/${input.runId}/site/build.zip`,
    }),
  );
  if ((object.ContentLength ?? 0) > 60_000_000)
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O build excede o tamanho máximo de publicação.",
    );
  const bytes = await object.Body!.transformToByteArray();
  if (!input.siteBuildHash || sha256(bytes) !== input.siteBuildHash)
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O build mudou após o planejamento. Inicie outro deploy.",
    );
  const files = readSiteZip(bytes);
  if (!files["index.html"])
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O build não contém index.html na pasta de saída.",
    );
  const siteBucket = {
    Bucket: target.bucket,
    ExpectedBucketOwner: input.accountId,
  };
  try {
    await ensureSiteVersioning(s3, siteBucket, progress);
  } catch (error) {
    if (error instanceof SiteError) throw error;
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O S3 não confirmou o versionamento do bucket. Confira as permissões s3:GetBucketVersioning e s3:PutBucketVersioning da conexão AWS.",
    );
  }
  await progress(
    `Publicando ${Object.keys(files).length} arquivo(s) do frontend no S3.`,
  );
  const names = Object.keys(files).filter((n) => !n.endsWith(".html"));
  // Assets first, entrypoints last. Never delete objects or set public ACLs.
  const upload = async (name: string) => {
    const saved = await s3.send(
      new PutObjectCommand({
        ...siteBucket,
        Key: `${target.prefix ? `${target.prefix}/` : ""}${name}`,
        Body: files[name]!,
        ContentType: contentType(name),
        CacheControl: name.endsWith(".html")
          ? "no-cache, max-age=0, must-revalidate"
          : /[.-][a-f0-9]{8,}[.-]/i.test(name)
            ? "public, max-age=31536000, immutable"
            : "public, max-age=300",
      }),
    );
    if (!saved.VersionId || saved.VersionId === "null")
      throw new SiteError(
        "SITE_PUBLISH_FAILED",
        "O S3 não retornou um ID de versão para um dos arquivos. Confira se o versionamento terminou de propagar no bucket.",
      );
  };
  for (let offset = 0; offset < names.length; offset += 8)
    await Promise.all(names.slice(offset, offset + 8).map(upload));
  for (const name of Object.keys(files).filter((n) => n.endsWith(".html")))
    await upload(name);
  await progress(
    "Atualizando o cache do CloudFront e aguardando a distribuição ficar disponível.",
  );
  const invalidation = await cloudfront.send(
    new CreateInvalidationCommand({
      DistributionId: target.distributionId,
      InvalidationBatch: {
        CallerReference: input.runId,
        Paths: { Quantity: 1, Items: ["/*"] },
      },
    }),
  );
  if (!invalidation.Invalidation?.Id)
    throw new SiteError(
      "SITE_PUBLISH_FAILED",
      "O CloudFront não confirmou a atualização do cache.",
    );
  const deadline = Date.now() + 15 * 60000;
  while (Date.now() < deadline) {
    const [distribution, refreshed] = await Promise.all([
      cloudfront.send(
        new GetDistributionCommand({ Id: target.distributionId }),
      ),
      cloudfront.send(
        new GetInvalidationCommand({
          DistributionId: target.distributionId,
          Id: invalidation.Invalidation.Id,
        }),
      ),
    ]);
    if (
      distribution.Distribution?.Status === "Deployed" &&
      refreshed.Invalidation?.Status === "Completed"
    ) {
      const url = `https://${target.domain}/`;
      const response = await fetch(url, {
        method: "HEAD",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) {
        await progress("Site publicado. A URL do CloudFront está respondendo.");
        return url;
      }
    }
    await pause(10000);
  }
  throw new SiteError(
    "SITE_PUBLISH_FAILED",
    "Os arquivos foram enviados, mas o CloudFront ainda não confirmou a disponibilidade. Verifique a distribuição antes de tentar novamente.",
  );
}
