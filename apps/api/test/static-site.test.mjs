import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import { S3Client } from "@aws-sdk/client-s3";
import { IAMClient } from "@aws-sdk/client-iam";
import { CodeBuildClient } from "@aws-sdk/client-codebuild";
import { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import {
  siteBuildConfiguration,
  safeSitePath,
  readSiteZip,
  siteTarget,
  codebaseSiteFiles,
} from "../dist/deployments/site-assets.js";
import {
  buildRolePolicy,
  buildSpecification,
  buildStaticSite,
  publishStaticSite,
  codebuildLogsLocation,
  isBuildRolePropagationError,
  isQueuedBuildRoleFailure,
  codebuildFailure,
} from "../dist/deployments/site-publisher.js";
import { SiteSourceService } from "../dist/deployments/site-source.service.js";
import { DeploymentsService } from "../dist/deployments/deployments.service.js";
import { requiredDeploymentVariables } from "../dist/terraform/hcl-policy.js";
import {
  sha256,
  deployInput,
} from "../dist/deployments/deployment.contracts.js";
import { terraformFailure } from "../dist/deployments/deployment-runner.js";
import { validateCloudFrontPolicies } from "../dist/deployments/aws-deployment-inputs.js";

const files = (values) =>
  Object.fromEntries(Object.entries(values).map(([p, v]) => [p, strToU8(v)]));
const context = () => ({
  runId: randomUUID(),
  bucket: "infrai-state-123456789012-test",
  accountId: "123456789012",
  region: "sa-east-1",
  credentials: {
    accessKeyId: "test-only",
    secretAccessKey: "test-only",
    sessionToken: "test-only",
  },
});
function state(bucket = "app-site") {
  return {
    values: {
      root_module: {
        resources: [
          {
            type: "aws_s3_bucket",
            values: {
              bucket,
              bucket_regional_domain_name: `${bucket}.s3.sa-east-1.amazonaws.com`,
            },
          },
          {
            type: "aws_cloudfront_distribution",
            values: {
              id: "EXAMPLE123",
              domain_name: "dexample.cloudfront.net",
              origin: [
                {
                  domain_name: `${bucket}.s3.sa-east-1.amazonaws.com`,
                  origin_path: "",
                },
              ],
            },
          },
        ],
      },
    },
  };
}

test("should detect Vite and a frozen npm installation", () => {
  // Arrange
  const source = files({
    "package.json": JSON.stringify({
      scripts: { build: "vite build" },
      devDependencies: { vite: "1" },
    }),
    "package-lock.json": "{}",
  });
  // Act
  const target = siteBuildConfiguration(source, { rootDirectory: "." });
  // Assert
  assert.deepEqual(target, {
    rootDirectory: ".",
    installCommand: "npm ci",
    buildCommand: "npm run build",
    outputDirectory: "dist",
  });
});

test("should build a generated pnpm catalog workspace in the frontend directory as a static SPA", () => {
  // Arrange: the generator intentionally does not install dependencies or create a lockfile.
  const source = [
    {
      path: "package.json",
      content: JSON.stringify({
        packageManager: "pnpm@10.29.3",
        workspaces: ["apps/*", "packages/*"],
        scripts: { build: "pnpm -r build" },
      }),
    },
    {
      path: "pnpm-workspace.yaml",
      content: "packages:\n  - apps/*\ncatalog:\n  react: ^19.0.0\n",
    },
    {
      path: "apps/web/package.json",
      content: JSON.stringify({
        scripts: { build: "react-router build" },
        dependencies: { react: "catalog:", "react-router": "7.0.0" },
        devDependencies: { "@react-router/dev": "7.0.0", vite: "6.0.0" },
      }),
    },
    {
      path: "apps/web/react-router.config.ts",
      content: "export default { appDirectory: 'src' } satisfies Config;",
    },
    { path: "apps/web/.env.schema", content: "NODE_ENV=production" },
    { path: "apps/web/.env", content: "PRIVATE_SECRET=never-publish" },
  ];
  // Act
  const prepared = codebaseSiteFiles(source);
  const target = siteBuildConfiguration(prepared, { rootDirectory: "." });
  // Assert
  assert.deepEqual(target, {
    rootDirectory: "apps/web",
    installDirectory: ".",
    installCommand:
      "npm install --global pnpm@10.29.3 && pnpm install --no-frozen-lockfile",
    buildCommand: "pnpm run build",
    outputDirectory: "build/client",
  });
  assert.match(
    Buffer.from(prepared["apps/web/react-router.config.ts"]).toString(),
    /ssr: false/,
  );
  assert.equal(Object.hasOwn(prepared, "apps/web/.env.schema"), true);
  assert.equal(Object.hasOwn(prepared, "apps/web/.env"), false);
  const spec = JSON.parse(buildSpecification(target));
  assert.equal(spec.phases.build.commands[0], "cd \"$CODEBUILD_SRC_DIR\"/'.'");
  assert.equal(
    spec.phases.build.commands[2],
    "cd \"$CODEBUILD_SRC_DIR\"/'apps/web'",
  );
});
test("should publish plain HTML without requiring a package manager", () => {
  // Arrange
  const source = files({ "index.html": "<html></html>" });
  // Act
  const target = siteBuildConfiguration(source, { rootDirectory: "." });
  // Assert
  assert.deepEqual(target, {
    rootDirectory: ".",
    installCommand: "true",
    buildCommand: "true",
    outputDirectory: ".",
  });
});
test("should reject server Next.js and accept an explicit static export", () => {
  // Arrange
  const source = files({
    "package.json": JSON.stringify({
      scripts: { build: "next build" },
      dependencies: { next: "16" },
    }),
  });
  // Act and Assert
  assert.throws(
    () => siteBuildConfiguration(source, { rootDirectory: "." }),
    /output: 'export'/,
  );
  source["next.config.ts"] = strToU8("export default {output: 'export'}");
  assert.equal(
    siteBuildConfiguration(source, { rootDirectory: "." }).outputDirectory,
    "out",
  );
});
test("should reject ambiguous frontend folders instead of guessing", () => {
  // Arrange
  const source = files({
    "apps/a/package.json": "{}",
    "apps/b/package.json": "{}",
  });
  // Act and Assert
  assert.throws(
    () => siteBuildConfiguration(source, { rootDirectory: "." }),
    /Selecione a pasta/,
  );
});
test("should discard unsafe archive paths and credentials before building", () => {
  // Arrange
  const archive = zipSync(
    files({
      "repo/index.html": "ok",
      "repo/.env": "SECRET",
      "repo/.npmrc": "TOKEN",
      "repo/public/logo.svg": "svg",
      "repo/../../outside": "no",
    }),
  );
  // Act
  const target = readSiteZip(archive, true);
  // Assert
  assert.deepEqual(Object.keys(target).sort(), [
    "index.html",
    "public/logo.svg",
  ]);
  assert.equal(safeSitePath("/etc/passwd"), false);
});
test("should select only the S3 bucket actually connected to CloudFront", () => {
  // Arrange
  const input = state();
  input.values.root_module.resources.push({
    type: "aws_s3_bucket",
    values: {
      bucket: "unrelated",
      bucket_regional_domain_name: "unrelated.s3.sa-east-1.amazonaws.com",
    },
  });
  // Act
  const target = siteTarget(input, "state-bucket");
  // Assert
  assert.deepEqual(target, {
    bucket: "app-site",
    distributionId: "EXAMPLE123",
    domain: "dexample.cloudfront.net",
    prefix: "",
  });
  assert.throws(
    () => siteTarget(state("state-bucket"), "state-bucket"),
    /único frontend/,
  );
});
test("should bind a CodeBuild role to one source object and one build object", () => {
  // Arrange
  const input = context();
  // Act
  const target = buildRolePolicy(input);
  // Assert
  assert.deepEqual(
    target.Statement.slice(1).map((s) => s.Resource),
    [
      `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/source.zip`,
      `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/build.zip`,
      `arn:aws:s3:::${input.bucket}/runs/${input.runId}/site/logs/*`,
    ],
  );
  assert.equal(JSON.stringify(target).includes("terraform.tfstate"), false);
  assert.equal(JSON.stringify(target).includes('"s3:*"'), false);
});

test("should provide CodeBuild a bucket and prefix without a trailing slash", () => {
  // Arrange
  const input = context();
  // Act
  const target = codebuildLogsLocation(input);
  // Assert
  assert.equal(target, `${input.bucket}/runs/${input.runId}/site/logs`);
  assert.equal(target.endsWith("/"), false);
});
test("should retry IAM propagation but reject permanent CodeBuild configuration errors", () => {
  // Arrange
  const propagation = Object.assign(
    new Error(
      "CodeBuild is not authorized to perform: sts:AssumeRole on service role.",
    ),
    { name: "InvalidInputException" },
  );
  const configuration = Object.assign(
    new Error(
      "Invalid logsConfig: s3Logs location must be a valid S3 bucket, followed by slash and the prefix",
    ),
    { name: "InvalidInputException" },
  );
  // Act and Assert
  assert.equal(isBuildRolePropagationError(propagation), true);
  assert.equal(isBuildRolePropagationError(configuration), false);
  assert.equal(
    codebuildFailure(configuration).code,
    "CODEBUILD_LOGS_CONFIG_INVALID",
  );
  assert.match(codebuildFailure(configuration).message, /recusou.*logs/);
});
test("should not repeat invalid log configuration or launch a build after rejection", async (t) => {
  // Arrange
  const input = context(),
    source = zipSync(files({ "index.html": "ok" }));
  const calls = [];
  t.mock.method(S3Client.prototype, "send", async () => ({
    Body: { transformToByteArray: async () => source },
    ContentLength: source.length,
  }));
  t.mock.method(IAMClient.prototype, "send", async (command) => {
    calls.push(command.constructor.name);
    return {};
  });
  t.mock.method(CodeBuildClient.prototype, "send", async (command) => {
    calls.push(command.constructor.name);
    throw Object.assign(
      new Error(
        "Invalid logsConfig: s3Logs location must be a valid S3 bucket, followed by slash and the prefix",
      ),
      { name: "InvalidInputException" },
    );
  });
  const build = {
    sourceKey: `runs/${input.runId}/site/source.zip`,
    sourceHash: sha256(source),
    rootDirectory: ".",
    outputDirectory: ".",
    installCommand: "true",
    buildCommand: "true",
  };
  // Act and Assert
  await assert.rejects(
    buildStaticSite(input, build, async () => {}),
    /recusou.*logs/,
  );
  assert.deepEqual(calls, [
    "CreateRoleCommand",
    "PutRolePolicyCommand",
    "CreateProjectCommand",
    "DeleteRolePolicyCommand",
    "DeleteRoleCommand",
  ]);
});
test("should compile in CodeBuild and remove temporary IAM and project resources", async (t) => {
  // Arrange
  const input = context(),
    source = zipSync(files({ "index.html": "ok" })),
    output = zipSync(files({ "index.html": "built" }));
  const calls = [];
  t.mock.method(S3Client.prototype, "send", async (command) => ({
    Body: {
      transformToByteArray: async () =>
        command.input.Key.endsWith("source.zip") ? source : output,
    },
    ContentLength: output.length,
  }));
  t.mock.method(IAMClient.prototype, "send", async (command) => {
    calls.push(command.constructor.name);
    return {};
  });
  t.mock.method(CodeBuildClient.prototype, "send", async (command) => {
    calls.push(command.constructor.name);
    if (command.constructor.name === "StartBuildCommand")
      return { build: { id: "build-id" } };
    if (command.constructor.name === "BatchGetBuildsCommand")
      return {
        builds: [{ buildStatus: "SUCCEEDED", currentPhase: "COMPLETED" }],
      };
    return {};
  });
  const build = {
    sourceKey: `runs/${input.runId}/site/source.zip`,
    sourceHash: sha256(source),
    rootDirectory: ".",
    outputDirectory: ".",
    installCommand: "true",
    buildCommand: "true",
  };
  // Act
  const target = await buildStaticSite(input, build, async () => {});
  // Assert
  assert.equal(target, sha256(output));
  assert.deepEqual(calls, [
    "CreateRoleCommand",
    "PutRolePolicyCommand",
    "CreateProjectCommand",
    "StartBuildCommand",
    "BatchGetBuildsCommand",
    "DeleteProjectCommand",
    "DeleteRolePolicyCommand",
    "DeleteRoleCommand",
  ]);
  assert.equal(
    JSON.stringify(buildSpecification(build)).includes("DATABASE_URL"),
    false,
  );
});

test("should retry CodeBuild only after the temporary role was refused before downloading source", async (t) => {
  // Arrange
  const input = context();
  const roleArn = `arn:aws:iam::${input.accountId}:role/infrai-build-${input.runId}`;
  const source = zipSync(files({ "index.html": "source" }));
  const output = zipSync(files({ "index.html": "built" }));
  const tokens = [];
  const failedInQueue = {
    buildStatus: "FAILED",
    currentPhase: "COMPLETED",
    phases: [
      { phaseType: "SUBMITTED", phaseStatus: "SUCCEEDED" },
      {
        phaseType: "QUEUED",
        phaseStatus: "CLIENT_ERROR",
        contexts: [
          {
            statusCode: "ACCESS_DENIED",
            message: `Unable to assume role ${roleArn} for build test`,
          },
        ],
      },
      { phaseType: "COMPLETED" },
    ],
  };
  t.mock.method(IAMClient.prototype, "send", async () => ({}));
  t.mock.method(S3Client.prototype, "send", async (command) => ({
    Body: {
      transformToByteArray: async () =>
        command.input.Key.endsWith("source.zip") ? source : output,
    },
  }));
  const send = t.mock.method(
    CodeBuildClient.prototype,
    "send",
    async (command) => {
      if (command.constructor.name === "StartBuildCommand") {
        tokens.push(command.input.idempotencyToken);
        return { build: { id: `build-${tokens.length}` } };
      }
      if (command.constructor.name === "BatchGetBuildsCommand")
        return {
          builds: [
            command.input.ids[0] === "build-1"
              ? failedInQueue
              : { buildStatus: "SUCCEEDED" },
          ],
        };
      return {};
    },
  );
  const build = {
    sourceKey: `runs/${input.runId}/site/source.zip`,
    sourceHash: sha256(source),
    rootDirectory: ".",
    outputDirectory: ".",
    installCommand: "true",
    buildCommand: "true",
  };
  // Act
  const target = await buildStaticSite(input, build, async () => {});
  // Assert
  assert.equal(target, sha256(output));
  assert.deepEqual(tokens, [input.runId, `${input.runId}-iam-1`]);
  assert.equal(
    isQueuedBuildRoleFailure(
      {
        ...failedInQueue,
        phases: [...failedInQueue.phases, { phaseType: "BUILD" }],
      },
      roleArn,
    ),
    false,
  );
  assert.equal(
    isQueuedBuildRoleFailure(failedInQueue, `${roleArn}-other`),
    false,
  );
  assert.equal(
    send.mock.calls.some(
      (call) => call.arguments[0].constructor.name === "StopBuildCommand",
    ),
    false,
  );
});

test("should enable versioning before uploading the frontend and verify the public URL", async (t) => {
  // Arrange
  const input = context(),
    archive = zipSync(
      files({
        "index.html": "built",
        "assets/app-12345678.js": "js",
        ".env": "secret",
      }),
    ),
    uploads = [];
  let enabled = false;
  const mockS3 = t.mock.method(S3Client.prototype, "send", async (command) => {
    switch (command.constructor.name) {
      case "GetObjectCommand":
        return {
          ContentLength: archive.length,
          Body: { transformToByteArray: async () => archive },
        };
      case "GetBucketVersioningCommand":
        return enabled ? { Status: "Enabled" } : {};
      case "PutBucketVersioningCommand":
        enabled = true;
        return {};
      case "PutObjectCommand":
        uploads.push(command.input);
        return { VersionId: "v1" };
      default:
        throw new Error("Unexpected S3 command");
    }
  });
  t.mock.method(CloudFrontClient.prototype, "send", async (command) =>
    command.constructor.name === "GetDistributionCommand"
      ? { Distribution: { Status: "Deployed" } }
      : { Invalidation: { Id: "I123", Status: "Completed" } },
  );
  const mockFetch = t.mock.method(globalThis, "fetch", async () => ({
    ok: true,
  }));
  // Act
  const target = await publishStaticSite(
    { ...input, siteBuildHash: sha256(archive) },
    state(),
    async () => {},
  );
  // Assert
  assert.equal(target, "https://dexample.cloudfront.net/");
  assert.deepEqual(
    mockS3.mock.calls.map(
      ({ arguments: [command] }) => command.constructor.name,
    ),
    [
      "GetObjectCommand",
      "GetBucketVersioningCommand",
      "PutBucketVersioningCommand",
      "GetBucketVersioningCommand",
      "PutObjectCommand",
      "PutObjectCommand",
    ],
  );
  const activation = mockS3.mock.calls[2].arguments[0].input;
  assert.equal(activation.ExpectedBucketOwner, input.accountId);
  assert.equal(
    activation.Bucket,
    state().values.root_module.resources[0].values.bucket,
  );
  assert.deepEqual(activation.VersioningConfiguration, { Status: "Enabled" });
  assert.deepEqual(
    uploads.map((u) => u.Key),
    ["assets/app-12345678.js", "index.html"],
  );
  assert.equal(uploads[1].CacheControl, "no-cache, max-age=0, must-revalidate");
  assert.equal(uploads[0].ExpectedBucketOwner, input.accountId);
  assert.equal(mockFetch.mock.calls[0].arguments[0], target);
});
test("should stop publication when the S3 upload returns a null version", async (t) => {
  // Arrange
  const input = context();
  const archive = zipSync(files({ "index.html": "built" }));
  const s3 = t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "GetObjectCommand")
      return { Body: { transformToByteArray: async () => archive } };
    if (command.constructor.name === "GetBucketVersioningCommand")
      return { Status: "Enabled" };
    return { VersionId: "null" };
  });
  const cloudfront = t.mock.method(
    CloudFrontClient.prototype,
    "send",
    async () => ({}),
  );

  // Act and assert
  await assert.rejects(
    publishStaticSite(
      { ...input, siteBuildHash: sha256(archive) },
      state(),
      async () => {},
    ),
    /não retornou um ID de versão/,
  );
  assert.deepEqual(
    s3.mock.calls.map(({ arguments: [command] }) => command.constructor.name),
    ["GetObjectCommand", "GetBucketVersioningCommand", "PutObjectCommand"],
  );
  assert.equal(cloudfront.mock.callCount(), 0);
});
test("should refuse a changed build before uploading any site object", async (t) => {
  // Arrange
  const input = context(),
    archive = zipSync(files({ "index.html": "changed" }));
  const mockS3 = t.mock.method(S3Client.prototype, "send", async () => ({
    ContentLength: archive.length,
    Body: { transformToByteArray: async () => archive },
  }));
  // Act and Assert
  await assert.rejects(
    publishStaticSite(
      { ...input, siteBuildHash: "a".repeat(64) },
      state(),
      async () => {},
    ),
    /build mudou/,
  );
  assert.equal(mockS3.mock.callCount(), 1);
});
test("should reject a repository connection that changed after the deploy click", async () => {
  // Arrange
  const mockGithub = {
    connectedProject: mock.fn(async () => ({ id: randomUUID() })),
  };
  const target = new SiteSourceService(mockGithub, {});
  // Act and Assert
  await assert.rejects(
    target.archive(randomUUID(), randomUUID(), {
      kind: "github",
      connectionId: randomUUID(),
      commitSha: "a".repeat(40),
      settings: { rootDirectory: "." },
    }),
    /conexão GitHub mudou/,
  );
});
test("should parse only required Terraform variables and avoid exposing defaults", async () => {
  // Arrange
  const source = [
    {
      path: "infra/terraform/variables.tf",
      content:
        'variable "aws_region" { type = string }\nvariable "password" {\n type = string\n sensitive = true\n}\nvariable "optional" { default = "secret-default" }',
    },
  ];
  // Act
  const target = await requiredDeploymentVariables(source);
  // Assert
  assert.deepEqual(target, [
    { name: "aws_region", type: "string", sensitive: false },
    { name: "password", type: "string", sensitive: true },
  ]);
});
test("should select the latest validated package and authorize one automatic deployment", async () => {
  // Arrange
  const owner = randomUUID(),
    project = randomUUID(),
    connection = randomUUID(),
    environment = randomUUID(),
    artifact = randomUUID();
  const mockRepository = {
    list: async () => ({
      project: { name: "My site" },
      connections: [
        {
          id: connection,
          verifiedAt: new Date(),
          oidcIssuer: "https://issuer",
        },
      ],
    }),
    defaultEnvironment: mock.fn(async () => ({ id: environment })),
    environment: async () => ({ id: environment, lastSnapshot: null }),
    artifacts: async () => ({ terraform: [], codebase: null }),
  };
  const target = new DeploymentsService(
    mockRepository,
    { settings: () => ({}) },
    {},
    {},
  );
  target.artifactOptions = async () => [
    { id: artifact, sourceKind: "terraform", createdAt: new Date() },
  ];
  target.plan = mock.fn(async () => ({ id: randomUUID() }));
  // Act
  const result = await target.deploy(owner, project, deployInput.parse({}));
  // Assert
  assert.equal(result.environmentId, environment);
  assert.deepEqual(mockRepository.defaultEnvironment.mock.calls[0].arguments, [
    owner,
    project,
    connection,
  ]);
  assert.deepEqual(target.plan.mock.calls[0].arguments.slice(3), [
    {
      operation: "DEPLOY",
      artifactId: artifact,
      sourceKind: "terraform",
      variables: {},
    },
    { settings: { rootDirectory: "." }, projectName: "My site" },
  ]);
});
for (const { field, missing, kind, command, behavior } of [
  {
    field: "cache_policy_id",
    missing: "NoSuchCachePolicy",
    kind: "cache",
    command: "GetCachePolicyCommand",
    behavior: "ordered_cache_behavior",
  },
  {
    field: "response_headers_policy_id",
    missing: "NoSuchResponseHeadersPolicy",
    kind: "cabeçalhos",
    command: "GetResponseHeadersPolicyCommand",
    behavior: "default_cache_behavior",
  },
]) {
  test(`should stop before apply when CloudFront rejects the ${field}`, async (t) => {
    // Arrange
    const id = randomUUID();
    const credentials = {
      accessKeyId: "local-test",
      secretAccessKey: "local-test",
      sessionToken: "local-test",
    };
    const send = t.mock.method(CloudFrontClient.prototype, "send", async () => {
      throw Object.assign(new Error("AWS detail must not be returned"), {
        name: missing,
      });
    });
    const target = {
      resource_changes: [
        {
          type: "aws_cloudfront_distribution",
          change: {
            actions: ["create"],
            after: {
              [behavior]: [{ [field]: id }],
            },
          },
        },
      ],
    };
    // Act / Assert
    await assert.rejects(
      validateCloudFrontPolicies(target, credentials, async () => {}),
      new RegExp(`não encontrou a política de ${kind}`),
    );
    assert.equal(send.mock.callCount(), 1);
    assert.equal(send.mock.calls[0].arguments[0].input.Id, id);
    assert.equal(send.mock.calls[0].arguments[0].constructor.name, command);
  });
}

test("should redact arbitrary provider diagnostics into an actionable category", () => {
  // Arrange
  const diagnostic =
    "Error: AccessDenied with password=TOPSECRET token=PRIVATE";
  // Act
  const target = terraformFailure(diagnostic);
  // Assert
  assert.match(target, /policy/);
  assert.equal(target.includes("TOPSECRET"), false);
  assert.equal(target.includes("PRIVATE"), false);
});
