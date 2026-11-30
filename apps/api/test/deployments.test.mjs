import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, generateKeyPairSync } from "node:crypto";
import { decodeJwt, jwtVerify, createLocalJWKSet } from "jose";
import { writeFile, readFile } from "node:fs/promises";
import { strToU8, zipSync } from "fflate";
import { join } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { ECRClient } from "@aws-sdk/client-ecr";
import { CodeBuildClient } from "@aws-sdk/client-codebuild";
import { IAMClient } from "@aws-sdk/client-iam";
import { DeploymentsService } from "../dist/deployments/deployments.service.js";
import { scaffoldHash } from "../dist/codebase/codebase.contracts.js";
import { BUNDLE_VERSION } from "../dist/codebase/terraform-bundle.js";
import { DeploymentsRepository } from "../dist/deployments/deployments.repository.js";
import { DeploymentCloud } from "../dist/deployments/deployment-cloud.js";
import {
  DeploymentIdentity,
  DEPLOYMENT_AUDIENCE,
  deploymentSubject,
} from "../dist/deployments/deployment-identity.js";
import { STSClient } from "@aws-sdk/client-sts";
import {
  openSnapshot,
  sealSnapshot,
  snapshotHash,
  sha256,
  planLogKey,
  legacyPlanLogKey,
  requiresDataLossApproval,
  planInput,
  deployInput,
  resultSchema,
} from "../dist/deployments/deployment.contracts.js";
import {
  executeDeployment,
  planChanges,
  parseDeploymentManifest,
} from "../dist/deployments/deployment-runner.js";
import { awsBootstrap } from "../dist/deployments/aws-bootstrap.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import { digest } from "../dist/terraform/aws-template.js";
import { validateAwsDeploymentPlan } from "../dist/deployments/aws-deployment-inputs.js";
import {
  LambdaArtifactBucket,
  lambdaBucketName,
} from "../dist/deployments/lambda-artifacts.js";
import { lambdaBuildConfiguration } from "../dist/deployments/lambda-build.js";
import {
  inspectDeploymentFiles,
  normalizeCloudFrontOutput,
} from "../dist/terraform/hcl-policy.js";
import { containerBuildConfiguration } from "../dist/deployments/container-build.js";
import { registryPreparationPlan } from "../dist/deployments/ecs-image.js";
import { redactTerraformPlan } from "../dist/deployments/terraform-plan-log.js";

const key = Buffer.alloc(32, 7);
const issuer = "https://infrai.example.test/v1/deployments/oidc";
const signingKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
}).privateKey.export({ format: "pem", type: "pkcs8" });
function fixture() {
  const ownerId = randomUUID(),
    projectId = randomUUID(),
    environmentId = randomUUID(),
    artifactId = randomUUID();
  const files = [
    { path: "infra/terraform/main.tf", content: PROVIDER_HCL },
    {
      path: "infra/terraform/variables.tf",
      content: 'variable "aws_region" { type = string }',
    },
    { path: "infra/terraform/.terraform.lock.hcl", content: "test lock" },
    { path: "infra/terraform/README.md", content: "Reviewed" },
    { path: "infra/terraform/.gitignore", content: ".terraform" },
  ];
  const snapshot = {
    files: files.filter((file) => /\.tf$|\.lock\.hcl$/.test(file.path)),
    variables: { aws_region: "sa-east-1", password: "secret-do-not-log" },
    artifactId,
    sourceKind: "terraform",
  };
  const connectionId = randomUUID();
  const queueJobId = randomUUID();
  const connection = {
    id: connectionId,
    projectId,
    oidcIssuer: issuer,
    roleArn: `arn:aws:iam::123456789012:role/infrai-${connectionId}`,
    accountId: "123456789012",
    region: "sa-east-1",
    verifiedAt: new Date(),
    bucket: `infrai-state-123456789012-${randomUUID()}`,
  };
  const env = {
    id: environmentId,
    name: "produção",
    connection,
    lastSnapshot: sealSnapshot(snapshot, key, environmentId),
  };
  const run = {
    id: randomUUID(),
    environmentId,
    queueJobId,
    executor: "RAILWAY",
    executionStartedAt: null,
    heartbeatAt: null,
    executorStoppedAt: null,
    operation: "DEPLOY",
    status: "AWAITING_APPROVAL",
    snapshot: env.lastSnapshot,
    contentHash: snapshotHash(snapshot),
    changes: [{ address: "aws_s3_bucket.app", actions: ["create"] }],
    planHash: "a".repeat(64),
    planExpiresAt: new Date(Date.now() + 900000),
    phase: "plan",
    taskArn: null,
    phaseStartedAt: new Date(),
    environment: env,
  };
  const mockRepository = {
    environment: mock.fn(async () => env),
    artifacts: mock.fn(async () => ({
      terraform: [
        {
          id: artifactId,
          validationReport: { valid: true, files, contentHash: digest(files) },
          createdAt: new Date(),
        },
      ],
      codebase: null,
    })),
    createRun: mock.fn(async (_owner, _project, _env, input) => ({
      ...run,
      ...input,
      status: "PLANNING",
    })),
    run: mock.fn(async () => run),
    approve: mock.fn(async () => ({
      ...run,
      phase: "apply",
      status: "APPLYING",
    })),
    attachTask: mock.fn(async () => ({ count: 1 })),
    markRecovery: mock.fn(async () => {}),
    failDispatch: mock.fn(async () => {}),
  };
  const mockJobs = { dispatchAfterCommit: mock.fn(async () => {}) };
  const mockCloud = {
    assertConnection: mock.fn(),
    settings: () => ({ key }),
    available: () => true,
    launch: mock.fn(async () => "arn:aws:ecs:test:task/1"),
  };
  const mockProjects = {
    assertOwned: mock.fn(async () => ({ id: projectId })),
  };
  return {
    ownerId,
    projectId,
    environmentId,
    artifactId,
    files,
    snapshot,
    env,
    run,
    mockRepository,
    mockCloud,
    mockJobs,
    target: new DeploymentsService(
      mockRepository,
      mockCloud,
      mockProjects,
      mockJobs,
    ),
  };
}

test("should bind encrypted snapshots to their environment and reject tampering", () => {
  // Arrange
  const f = fixture();
  // Act
  const decoded = openSnapshot(f.env.lastSnapshot, key, f.environmentId);
  // Assert
  assert.deepEqual(decoded, f.snapshot);
  assert.throws(() => openSnapshot(f.env.lastSnapshot, key, randomUUID()));
  assert.throws(() =>
    openSnapshot(f.env.lastSnapshot, Buffer.alloc(32, 8), f.environmentId),
  );
  assert.equal(f.env.lastSnapshot.includes("secret-do-not-log"), false);
});

test("should plan a validated artifact with pinned inputs and the connection region", async () => {
  // Arrange
  const f = fixture();
  // Act
  const result = await f.target.plan(f.ownerId, f.projectId, f.environmentId, {
    operation: "DEPLOY",
    artifactId: f.artifactId,
    sourceKind: "terraform",
    variables: { aws_region: "us-east-1", password: "secret-do-not-log" },
  });
  // Assert
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  const decoded = openSnapshot(saved.snapshot, key, f.environmentId);
  assert.equal(decoded.variables.aws_region, "sa-east-1");
  assert.equal(saved.contentHash, snapshotHash(decoded));
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 1);
  assert.deepEqual(result, { id: saved.id });
  assert.equal(JSON.stringify(saved).includes("secret-do-not-log"), false);
});

test("should authorize infrastructure deployment without a site build and reuse saved environment values", async () => {
  // Arrange
  const f = fixture();
  f.files[1].content +=
    '\nvariable "project_name" { type = string }\nvariable "environment" { type = string }';
  f.env.connectionId = f.env.connection.id;
  f.mockRepository.list = async () => ({
    project: { name: "Minha API" },
    connections: [f.env.connection],
  });
  f.mockRepository.defaultEnvironment = mock.fn(async () => f.env);

  // Act
  const result = await f.target.deploy(
    f.ownerId,
    f.projectId,
    deployInput.parse({ kind: "infrastructure" }),
  );

  // Assert
  assert.equal(result.environmentId, f.environmentId);
  assert.deepEqual(
    f.mockRepository.defaultEnvironment.mock.calls[0].arguments,
    [f.ownerId, f.projectId, f.env.connection.id],
  );
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  const snapshot = openSnapshot(saved.snapshot, key, f.environmentId);
  assert.equal(saved.autoDeployBy, f.ownerId);
  assert.equal(snapshot.site, undefined);
  assert.deepEqual(snapshot.variables, {
    aws_region: "sa-east-1",
    password: "secret-do-not-log",
    project_name: "minha-api",
    environment: "producao",
  });
  assert.equal(saved.contentHash, snapshotHash(snapshot));
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 1);
});

test("should recommend site publication for a verified static site before its first deploy", async (t) => {
  for (const { name, manifest, origin, expected } of [
    {
      name: "React Router on the configured S3 origin",
      manifest: { "react-router": "7", "@react-router/dev": "7" },
      origin: "aws_s3_bucket.site.bucket_regional_domain_name",
      expected: true,
    },
    {
      name: "Next.js without static export",
      manifest: { next: "16" },
      origin: "aws_s3_bucket.site.bucket_regional_domain_name",
      expected: undefined,
    },
    {
      name: "CloudFront pointing at a different origin",
      manifest: { "react-router": "7", "@react-router/dev": "7" },
      origin: '"example.test"',
      expected: undefined,
    },
  ]) {
    await t.test(name, async () => {
      // Arrange
      const f = fixture();
      const terraform = [
        ...f.files,
        {
          path: "infra/terraform/site.tf",
          content: `
variable "default_root_object" {
  default = "index.html"
}
resource "aws_s3_bucket" "site" {
  bucket = "test-static-site"
}
resource "aws_cloudfront_distribution" "site" {
  default_root_object = var.default_root_object
  origin {
    domain_name = ${origin}
  }
}`,
        },
      ];
      const scaffold = [
        { path: "pnpm-workspace.yaml", content: "packages: [apps/*]" },
        { path: "package.json", content: "{}" },
        {
          path: "apps/web/package.json",
          content: JSON.stringify({
            scripts: { build: "test-build" },
            dependencies: manifest,
          }),
        },
        {
          path: "apps/web/react-router.config.ts",
          content: "export default { ssr: true };",
        },
      ];
      f.mockRepository.list = mock.fn(async () => ({
        project: { id: f.projectId },
        environments: [],
        connections: [],
      }));
      f.mockRepository.artifacts.mock.mockImplementation(async () => ({
        terraform: [],
        codebase: {
          id: f.artifactId,
          createdAt: new Date(),
          files: [...terraform, ...scaffold],
          terraformValidation: {
            version: BUNDLE_VERSION,
            valid: true,
            planHash: "f".repeat(64),
            recommendationId: randomUUID(),
            alternativeId: randomUUID(),
            scaffoldHash: scaffoldHash(scaffold),
            terraformHash: scaffoldHash(terraform),
            deliveryMode: "INITIAL",
          },
        },
      }));

      // Act
      const state = await f.target.status(f.ownerId, f.projectId);

      // Assert
      assert.deepEqual(
        state.artifacts.map(({ id, staticSite }) => [id, staticSite]),
        [[f.artifactId, expected]],
      );
      assert.deepEqual(f.mockRepository.artifacts.mock.calls[0].arguments, [
        f.ownerId,
        f.projectId,
      ]);
      assert.equal(f.mockRepository.artifacts.mock.callCount(), 1);
    });
  }
});

test("should prepare the selected package for review instead of authorizing apply", async () => {
  // Arrange
  const f = fixture();
  f.mockRepository.list = async () => ({
    project: { name: "Minha API" },
    connections: [f.env.connection],
  });
  // Act
  await f.target.deploy(
    f.ownerId,
    f.projectId,
    deployInput.parse({
      kind: "infrastructure",
      environmentId: f.environmentId,
      artifactId: f.artifactId,
      reviewPlan: true,
    }),
  );
  // Assert
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  const snapshot = openSnapshot(saved.snapshot, key, f.environmentId);
  assert.equal(saved.autoDeployBy, undefined);
  assert.equal(snapshot.artifactId, f.artifactId);
  assert.equal(saved.contentHash, snapshotHash(snapshot));
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 1);
});

function s3Fixture() {
  const f = fixture();
  f.files[1].content +=
    '\nvariable "site_bucket_name" { type = string }\nvariable "logs_bucket_name" { type = string }\nvariable "domain_name" { type = string }';
  f.files.push({
    path: "infra/terraform/s3.tf",
    content:
      'resource "aws_s3_bucket" "site" {\n bucket = var.site_bucket_name\n tags = merge({}, { Description = "Página (com logs)" })\n}\nresource "aws_s3_bucket" "logs" { bucket = "${var.logs_bucket_name}" }',
  });
  f.mockRepository.list = async () => ({
    project: { name: "Site" },
    connections: [f.env.connection],
    environments: [f.env],
  });
  const plan = (variables) =>
    f.target.plan(
      f.ownerId,
      f.projectId,
      f.environmentId,
      {
        operation: "DEPLOY",
        artifactId: f.artifactId,
        sourceKind: "terraform",
        variables,
      },
      { projectName: "Site" },
    );
  return { ...f, plan };
}

test("should request the domain and assign distinct stable bucket names while pinning normalized S3 tags", async () => {
  // Arrange
  const f = s3Fixture();
  const variables = { domain_name: "example.com" };
  // Act
  const state = await f.target.status(f.ownerId, f.projectId);
  await f.plan(variables);
  await f.plan(variables);
  // Assert
  assert.deepEqual(
    state.artifacts[0].requiredVariables.map(({ name }) => name),
    ["aws_region", "domain_name"],
  );
  const saved = f.mockRepository.createRun.mock.calls.map(
    (call) => call.arguments[3],
  );
  const [first, second] = saved.map((run) =>
    openSnapshot(run.snapshot, key, f.environmentId),
  );
  assert.match(first.variables.site_bucket_name, /^infrai-s3-[a-f0-9]{24}$/);
  assert.match(first.variables.logs_bucket_name, /^infrai-s3-[a-f0-9]{24}$/);
  assert.notEqual(
    first.variables.site_bucket_name,
    first.variables.logs_bucket_name,
  );
  assert.deepEqual(second.variables, first.variables);
  assert.match(
    first.files.find(({ path }) => path.endsWith("/s3.tf")).content,
    /replace\(tostring\(infrai_tag_value\)/,
  );
  assert.equal(saved[0].contentHash, snapshotHash(first));
});

test("should preserve an existing bucket name and reject aliases before queuing a deployment", async () => {
  // Arrange
  const f = s3Fixture();
  f.env.lastSnapshot = sealSnapshot(
    {
      ...f.snapshot,
      variables: { ...f.snapshot.variables, site_bucket_name: "existing-site" },
    },
    key,
    f.environmentId,
  );
  // Act
  await f.plan({ domain_name: "example.com" });
  await assert.rejects(
    f.plan({ domain_name: "example.com", logs_bucket_name: "existing-site" }),
    /mesmo nome de bucket/,
  );
  // Assert
  assert.equal(f.mockRepository.createRun.mock.callCount(), 1);
  const [saved] = f.mockRepository.createRun.mock.calls;
  assert.equal(
    openSnapshot(saved.arguments[3].snapshot, key, f.environmentId).variables
      .site_bucket_name,
    "existing-site",
  );
});

test("should refuse a plan that could replace an already shared physical bucket", () => {
  // Arrange
  const plan = {
    resource_changes: [
      {
        type: "aws_s3_bucket",
        change: {
          before: { bucket: "shared-bucket" },
          after: { bucket: "new-site" },
        },
      },
      {
        type: "aws_s3_bucket",
        change: {
          before: { bucket: "shared-bucket" },
          after: { bucket: "shared-bucket" },
        },
      },
    ],
  };
  // Act / Assert
  assert.throws(() => validateAwsDeploymentPlan(plan), /estado já vincula/);
});

test("should decline duplicate evaluated bucket names and incomplete public domains", () => {
  // Arrange
  const bucket = {
    type: "aws_s3_bucket",
    change: { after: { bucket: "duplicate-bucket" } },
  };
  const dns = {
    type: "aws_route53_zone",
    change: { after: { name: "bluecaneta", vpc: [] } },
  };
  // Act / Assert
  assert.throws(
    () => validateAwsDeploymentPlan({ resource_changes: [bucket, bucket] }),
    /mesmo nome em dois buckets/,
  );
  assert.throws(
    () => validateAwsDeploymentPlan({ resource_changes: [dns] }),
    /domínio público completo/,
  );
});

test("should refuse unvalidated artifacts before starting any cloud operation", async () => {
  // Arrange
  const f = fixture();
  f.mockRepository.artifacts = async () => ({ terraform: [], codebase: null });
  // Act / Assert
  await assert.rejects(
    f.target.plan(f.ownerId, f.projectId, f.environmentId, {
      operation: "DEPLOY",
      artifactId: f.artifactId,
      sourceKind: "terraform",
      variables: {},
    }),
    /validado/,
  );
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 0);
  assert.equal(f.mockRepository.createRun.mock.callCount(), 0);
});

const gatewayLambda = `resource "aws_apigatewayv2_api" "tasks" {}
resource "aws_lambda_function" "app" { function_name = "tasks-app" }
resource "aws_apigatewayv2_integration" "tasks" {
  api_id           = aws_apigatewayv2_api.tasks.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_function.app.invoke_arn
}`;

test("should generate one scoped Lambda permission for API Gateway integrations in the execution snapshot", async () => {
  const file = {
    path: "infra/terraform/api.tf",
    content: `${gatewayLambda}\n${gatewayLambda.slice(gatewayLambda.indexOf('resource "aws_apigatewayv2_integration"')).replace('"tasks" {', '"another_route" {')}`,
  };
  const normal = await inspectDeploymentFiles([file]);
  assert.deepEqual(normal.files, [file]);
  const { files } = await inspectDeploymentFiles([file], true);
  assert.equal(files.length, 2);
  const { content, path } = files[1];
  assert.equal(path, "infra/terraform/infrai_gateway_permissions.tf");
  assert.equal(
    (content.match(/resource "aws_lambda_permission"/g) ?? []).length,
    1,
  );
  assert.ok(content.includes('"lambda:InvokeFunction"'));
  assert.ok(content.includes('"apigateway.amazonaws.com"'));
  assert.ok(
    content.includes('"\${aws_apigatewayv2_api.tasks.execution_arn}/*"'),
  );
  assert.ok(content.includes("aws_lambda_function.app.function_name"));
  assert.deepEqual((await inspectDeploymentFiles(files, true)).files, files);
});

test("should preserve a route-specific permission and integrations using an invocation role", async () => {
  const path = "infra/terraform/api.tf";
  const withPermission = `${gatewayLambda}
resource "aws_lambda_permission" "read_only" {
  function_name = "tasks-app"
  action        = "lambda:InvokeFunction"
  principal     = "apigateway.amazonaws.com"
  source_arn    = "\${aws_apigatewayv2_api.tasks.execution_arn}/prod/GET/tasks"
}`;
  const withRole = gatewayLambda.replace(
    "integration_type =",
    "credentials_arn = var.invocation_role\n  integration_type =",
  );
  for (const content of [withPermission, withRole]) {
    const file = { path, content };
    assert.deepEqual((await inspectDeploymentFiles([file], true)).files, [
      file,
    ]);
  }
});

test("should generate the scoped permission for REST API Gateway Lambda proxies", async () => {
  const content = gatewayLambda
    .replaceAll("aws_apigatewayv2_api", "aws_api_gateway_rest_api")
    .replaceAll("aws_apigatewayv2_integration", "aws_api_gateway_integration")
    .replace("api_id", "rest_api_id")
    .replace("integration_type", "type")
    .replace("integration_uri", "uri");
  const { files } = await inspectDeploymentFiles(
    [{ path: "infra/terraform/rest_api.tf", content }],
    true,
  );
  assert.ok(
    files[1].content.includes(
      '"\${aws_api_gateway_rest_api.tasks.execution_arn}/*"',
    ),
  );
});

test("should pin Lambda source and generate the private bucket and key before queuing the build", async () => {
  const f = fixture();
  f.files.push({
    path: "infra/terraform/lambda.tf",
    content: `variable "lambda_s3_bucket" { type = string }
variable "lambda_s3_key" { type = string }
resource "aws_lambda_function" "app" {
  runtime = "nodejs22.x"
  handler = "index.handler"
  s3_bucket = var.lambda_s3_bucket
  s3_key = var.lambda_s3_key
}`,
  });

  const pinnedSource = {
    kind: "codebase",
    files: [{ path: "package.json", content: "{}" }],
    settings: { rootDirectory: "." },
  };
  f.target.source = { pin: mock.fn(async () => pinnedSource) };
  f.mockRepository.list = async () => ({ project: { name: "demo" } });
  await f.target.deploy(f.ownerId, f.projectId, {
    kind: "infrastructure",
    artifactId: f.artifactId,
    sourceKind: "terraform",
    environmentId: f.environmentId,
    variables: {},
    reviewPlan: true,
  });
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  const snapshot = openSnapshot(saved.snapshot, key, f.environmentId);
  assert.equal(
    snapshot.variables.lambda_s3_bucket,
    lambdaBucketName({ ...f.env.connection, environmentId: f.environmentId }),
  );
  assert.equal(
    snapshot.variables.lambda_s3_key,
    "packages/" + sha256(saved.id) + ".zip",
  );
  assert.deepEqual(snapshot.lambda.source, pinnedSource);
  assert.deepEqual(snapshot.lambda.nodeHandlers, ["index.handler"]);
  assert.equal(saved.contentHash, snapshotHash(snapshot));
  assert.equal(saved.autoDeployBy, undefined);
});

test("should package the Hono server as a Lambda handler and install from the workspace", () => {
  const files = {
    "package.json": strToU8(
      '{"packageManager":"pnpm@10.29.3","workspaces":["apps/*"]}',
    ),
    "pnpm-workspace.yaml": strToU8('packages: ["apps/*"]'),
    "apps/server/package.json": strToU8('{"dependencies":{"hono":"catalog:"}}'),
    "apps/server/src/index.ts": strToU8(
      'import { Hono } from "hono";\nimport { serve } from "@hono/node-server";\nconst app = new Hono();\nserve({ fetch: app.fetch, port: 3000 });',
    ),
  };
  const build = lambdaBuildConfiguration(files, ["index.handler"]);
  assert.equal(build.installDirectory, ".");
  assert.equal(build.rootDirectory, "apps/server");
  assert.equal(build.entry, "index.mjs");
  assert.match(build.buildCommand, /esbuild.*index\.mjs/);
  const entry = Buffer.from(files["apps/server/src/index.ts"]).toString("utf8");
  assert.match(entry, /export const handler = infraiLambdaHandle\(app\)/);
  assert.doesNotMatch(entry, /@hono\/node-server|serve\(/);
});

const ecsTerraform = `variable "container_image" { type = string }
resource "aws_ecr_repository" "app" { name = "demo-psi" }
resource "aws_ecs_task_definition" "app" {
  family = "demo-psi"
  container_definitions = jsonencode([{name = "api", image = var.container_image}])
}
resource "aws_lb_target_group" "app" {
  health_check { path = "/" }
}`;

test("should complete the ECS execution topology in a saved Terraform snapshot", async () => {
  const content = `variable "container_image" { type = string }
resource "aws_ecr_repository" "app" { name = "demo-psi" }
resource "aws_iam_role" "execution" {
  name = "demo-psi-execution"
  assume_role_policy = jsonencode({ Statement = [{ Principal = { Service = "ecs-tasks.amazonaws.com" } }] })
}
resource "aws_cloudwatch_log_group" "api" { name = "/ecs/demo-psi" }
resource "aws_ecs_task_definition" "app" {
  execution_role_arn = aws_iam_role.execution.arn
  container_definitions = jsonencode([{ image = var.container_image, logConfiguration = { options = { awslogs-group = aws_cloudwatch_log_group.api.name } } }])
}
resource "aws_subnet" "public" {
  count = 2
  vpc_id = aws_vpc.main.id
}
resource "aws_internet_gateway" "igw" { vpc_id = aws_vpc.main.id }
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
}
resource "aws_security_group" "ecs" {
  description = "Descrição do serviço"
  ingress { description = "Tráfego do ALB na porta da API" }
}
resource "aws_lb" "alb" { subnets = aws_subnet.public[*].id }
resource "aws_lb_listener" "app" {
  default_action { target_group_arn = aws_lb_target_group.app.arn }
}
resource "aws_ecs_service" "app" {
  task_definition = aws_ecs_task_definition.app.arn
  network_configuration {
    subnets = aws_subnet.public[*].id
    assign_public_ip = true
  }
  load_balancer { target_group_arn = aws_lb_target_group.app.arn }
  depends_on = [aws_lb.alb]
}`;
  const source = [{ path: "infra/terraform/ecs.tf", content }];
  assert.deepEqual((await inspectDeploymentFiles(source)).files, source);
  const cfg = await inspectDeploymentFiles(source, true);
  const amended = cfg.files[0].content;
  const additions = cfg.files[1].content;
  assert.match(amended, /descricao do servico/i);
  assert.match(amended, /Trafego do ALB/);
  assert.match(amended, /wait_for_steady_state = true/);
  assert.match(
    amended,
    /depends_on = \[aws_iam_role_policy\.[\w_]+, aws_lb_listener\.app, aws_route_table_association\.[\w_]+, aws_lb\.alb\]/,
  );
  assert.match(additions, /role = aws_iam_role\.execution\.name/);
  assert.match(additions, /aws_ecr_repository\.app\.arn/);
  assert.match(additions, /aws_cloudwatch_log_group\.api\.arn/);
  assert.match(additions, /count = length\(aws_subnet\.public\)/);
  assert.match(additions, /route_table_id = aws_route_table\.public\.id/);
  assert.deepEqual(
    (await inspectDeploymentFiles(cfg.files, true)).files,
    cfg.files,
  );
  const destroy = (await inspectDeploymentFiles(source, true, "DESTROY")).files;
  assert.equal(destroy.length, 1);
  assert.match(destroy[0].content, /Trafego do ALB/);
  assert.doesNotMatch(destroy[0].content, /wait_for_steady_state|infrai_ecs_/);
});

test("should queue a connected ECS source without asking for a container image", async () => {
  const f = fixture();
  f.files.push({ path: "infra/terraform/ecs.tf", content: ecsTerraform });
  const source = {
    kind: "github",
    connectionId: randomUUID(),
    repositoryId: "43",
    commitSha: "d".repeat(40),
    settings: { rootDirectory: "." },
  };
  f.target.source = { pin: mock.fn(async () => source) };
  f.mockRepository.list = async () => ({ project: { name: "demo-psi" } });
  await f.target.deploy(f.ownerId, f.projectId, {
    kind: "infrastructure",
    artifactId: f.artifactId,
    sourceKind: "terraform",
    environmentId: f.environmentId,
    variables: {},
  });
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  const snapshot = openSnapshot(saved.snapshot, key, f.environmentId);
  assert.equal(snapshot.container.repositoryAddress, "aws_ecr_repository.app");
  assert.equal(snapshot.container.taskAddress, "aws_ecs_task_definition.app");
  assert.deepEqual(snapshot.container.source, source);
  assert.equal(saved.autoDeployBy, f.ownerId);
});

test("should prepare a Dockerfile and health endpoint for a standalone NestJS API", () => {
  const files = {
    "package.json": strToU8(
      '{"scripts":{"build":"tsc","start":"node dist/main.js"}}',
    ),
    "package-lock.json": strToU8("{}"),
    "src/main.ts": strToU8("const app = await NestFactory.create(AppModule);"),
    "src/tasks.controller.ts": strToU8(
      '@Controller("tasks")\nexport class TasksController { @Get() list() {} }',
    ),
  };
  const result = containerBuildConfiguration(files);
  assert.equal(result.healthPath, "/tasks");
  assert.match(
    Buffer.from(files.Dockerfile).toString("utf8"),
    /RUN npm run build && npm prune --omit=dev/,
  );
});

test("should refuse an ECS image bootstrap that changes other resources or replaces the registry", () => {
  const address = "aws_ecr_repository.app";
  const scope = { accountId: "123456789012", region: "sa-east-1" };
  const create = {
    address,
    change: { actions: ["create"], before: null, after: { name: "demo-psi" } },
  };
  const replace = {
    address,
    change: {
      actions: ["delete", "create"],
      before: { name: "old" },
      after: { name: "demo-psi" },
    },
  };
  const other = {
    address: "aws_iam_role.server",
    change: { actions: ["create"], after: {} },
  };
  assert.deepEqual(
    registryPreparationPlan({ resource_changes: [create] }, address, scope),
    { name: "demo-psi", create: true },
  );
  assert.throws(
    () =>
      registryPreparationPlan({ resource_changes: [replace] }, address, scope),
    /estável/,
  );
  assert.throws(
    () =>
      registryPreparationPlan(
        { resource_changes: [create, other] },
        address,
        scope,
      ),
    /só pode criar/,
  );
  const outsideRegion = {
    ...create,
    change: {
      ...create.change,
      after: { ...create.change.after, region: "us-east-1" },
    },
  };
  assert.throws(
    () =>
      registryPreparationPlan(
        { resource_changes: [outsideRegion] },
        address,
        scope,
      ),
    /região conectadas/,
  );
});

test("should provision private regional Lambda storage and avoid overwriting a staged ZIP", async () => {
  const f = fixture();
  const scope = { ...f.env.connection, environmentId: f.environmentId };
  const zip = zipSync({
    "index.mjs": strToU8("export const handler = () => ({});"),
  });
  const checksum = Buffer.from(sha256(zip), "hex").toString("base64");
  let exists = false;
  let stored = false;
  const send = mock.fn(async (command) => {
    switch (command.constructor.name) {
      case "HeadBucketCommand":
        if (!exists) throw { $metadata: { httpStatusCode: 404 } };
        return { BucketRegion: "sa-east-1" };
      case "CreateBucketCommand":
        exists = true;
        assert.equal(command.input.ObjectOwnership, "BucketOwnerEnforced");
        assert.equal(
          command.input.CreateBucketConfiguration.LocationConstraint,
          "sa-east-1",
        );
        return {};
      case "PutPublicAccessBlockCommand":
        assert.ok(
          Object.values(command.input.PublicAccessBlockConfiguration).every(
            Boolean,
          ),
        );
        return {};
      case "PutObjectCommand":
        assert.equal(command.input.ChecksumSHA256, checksum);
        assert.equal(command.input.IfNoneMatch, "*");
        if (stored) throw { $metadata: { httpStatusCode: 412 } };
        stored = true;
        return {};
      case "HeadObjectCommand":
        return { ChecksumSHA256: checksum };
      default:
        return {};
    }
  });
  const bucket = new LambdaArtifactBucket({ send }, scope);
  await assert.rejects(
    bucket.publish(zip, ["missing.handler"]),
    /não contém o módulo/,
  );
  assert.equal(send.mock.callCount(), 0);
  const first = await bucket.publish(zip, ["index.handler"]);
  assert.deepEqual(await bucket.publish(zip, ["index.handler"]), first);
  assert.equal(
    send.mock.calls.filter(
      ({ arguments: [c] }) => c.constructor.name === "CreateBucketCommand",
    ).length,
    1,
  );
});

test("should release a recovered destroy plan for approval without a build report", async () => {
  for (const workload of ["site", "lambda"]) {
    const f = fixture();
    const source = {
      kind: "codebase",
      files: [],
      settings: { rootDirectory: "." },
    };
    const snapshot = {
      ...f.snapshot,
      ...(workload === "site"
        ? { site: source }
        : {
            lambda: {
              source,
              bucket: lambdaBucketName({
                ...f.env.connection,
                environmentId: f.environmentId,
              }),
              key: `packages/${sha256(f.run.id)}.zip`,
              nodeHandlers: ["index.handler"],
            },
          }),
    };
    const run = {
      ...f.run,
      operation: "DESTROY",
      status: "RECOVERY_REQUIRED",
      contentHash: snapshotHash(snapshot),
      snapshot: sealSnapshot(snapshot, key, f.environmentId),
    };
    const report = {
      runId: run.id,
      phase: "plan",
      success: true,
      contentHash: run.contentHash,
      planHash: "a".repeat(64),
      changes: [{ address: "aws_lambda_function.app", actions: ["delete"] }],
      logs: [],
    };
    const update = mock.fn(async () => {});
    const tx = {
      $queryRaw: async () => [],
      deploymentRun: { findUniqueOrThrow: async () => run, update },
    };
    const repository = new DeploymentsRepository({
      $transaction: (fn) => fn(tx),
    });
    assert.equal(await repository.finish(run.id, "plan", report, key), null);
    const { data } = update.mock.calls[0].arguments[0];
    assert.equal(data.status, "AWAITING_APPROVAL");
    assert.equal(data.planHash, report.planHash);
    assert.equal(data.approvedAt, undefined);
    assert.equal(data.queueJobId, undefined);

    run.operation = "DEPLOY";
    await assert.rejects(
      repository.finish(run.id, "plan", report, key),
      /INVALID_SITE_BUILD_REPORT/,
    );
    assert.equal(update.mock.callCount(), 1);
  }
});

test("should retain the ECR in the environment after a failed image build", async () => {
  const f = fixture();
  const snapshot = {
    ...f.snapshot,
    container: {
      source: { kind: "codebase", files: [], settings: { rootDirectory: "." } },
      repositoryAddress: "aws_ecr_repository.app",
      taskAddress: "aws_ecs_task_definition.app",
      imageVariable: "container_image",
      manageRepositoryImages: true,
    },
  };
  const run = {
    ...f.run,
    status: "PLANNING",
    contentHash: snapshotHash(snapshot),
    snapshot: sealSnapshot(snapshot, key, f.environmentId),
  };
  const report = {
    runId: run.id,
    phase: "plan",
    success: false,
    contentHash: run.contentHash,
    changes: [],
    logs: [],
    registryPreparation: "ready",
    errorCode: "CONTAINER_BUILD_FAILED",
  };
  const updateEnv = mock.fn(async () => {});
  const updateRun = mock.fn(async () => {});
  const tx = {
    $queryRaw: async () => [],
    deploymentRun: { findUniqueOrThrow: async () => run, update: updateRun },
    deploymentEnvironment: { update: updateEnv },
  };
  const repository = new DeploymentsRepository({
    $transaction: (fn) => fn(tx),
  });
  assert.equal(await repository.finish(run.id, "plan", report, key), null);
  assert.equal(updateRun.mock.calls[0].arguments[0].data.status, "FAILED");
  assert.deepEqual(updateEnv.mock.calls[0].arguments[0].data, {
    needsReview: true,
    lastSnapshot: run.snapshot,
    hasResources: true,
  });
});

test("should destroy from the saved environment snapshot rather than new client inputs", async () => {
  // Arrange
  const f = fixture();
  // Act
  await f.target.plan(f.ownerId, f.projectId, f.environmentId, {
    operation: "DESTROY",
    variables: { password: "wrong" },
  });
  // Assert
  const saved = f.mockRepository.createRun.mock.calls[0].arguments[3];
  assert.deepEqual(
    openSnapshot(saved.snapshot, key, f.environmentId),
    f.snapshot,
  );
  assert.equal(f.mockRepository.artifacts.mock.callCount(), 0);
});

test("should require the environment name and acknowledgement for replacements", async () => {
  // Arrange
  const f = fixture();
  f.run.changes[0].actions = ["delete", "create"];
  // Act / Assert
  await assert.rejects(
    f.target.approve(f.ownerId, f.projectId, f.run.id, {
      planHash: f.run.planHash,
      confirm: true,
      environmentName: "wrong",
      acknowledgeDataLoss: true,
    }),
    /nome exato/,
  );
  await assert.rejects(
    f.target.approve(f.ownerId, f.projectId, f.run.id, {
      planHash: f.run.planHash,
      confirm: true,
      environmentName: f.env.name,
      acknowledgeDataLoss: false,
    }),
    /exclusões/,
  );
  assert.equal(f.mockRepository.approve.mock.callCount(), 0);
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 0);
});

test("should execute once only after persisting the approval for the reviewed hash", async () => {
  // Arrange
  const f = fixture();
  // Act
  await f.target.approve(f.ownerId, f.projectId, f.run.id, {
    planHash: f.run.planHash,
    confirm: true,
    environmentName: f.env.name,
    acknowledgeDataLoss: false,
  });
  // Assert
  assert.deepEqual(f.mockRepository.approve.mock.calls[0].arguments, [
    f.ownerId,
    f.projectId,
    f.run.id,
    f.run.planHash,
  ]);
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 1);
  assert.deepEqual(f.mockJobs.dispatchAfterCommit.mock.calls[0].arguments, [
    f.run.queueJobId,
  ]);
});

test("should leave a queued request durable without performing AWS work in the API", async () => {
  // Arrange
  const f = fixture();
  // Act
  await f.target.plan(f.ownerId, f.projectId, f.environmentId, {
    operation: "DESTROY",
    variables: {},
  });
  // Assert
  assert.equal(f.mockCloud.launch.mock.callCount(), 0);
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 1);
  assert.equal(f.mockRepository.markRecovery.mock.callCount(), 0);
});

test("should not try to execute a legacy connection with operator credentials", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.assertConnection = () => {
    throw new Error("Atualize a conexão OIDC");
  };
  // Act / Assert
  await assert.rejects(
    f.target.plan(f.ownerId, f.projectId, f.environmentId, {
      operation: "DESTROY",
      variables: {},
    }),
    /OIDC/,
  );
  assert.equal(f.mockRepository.createRun.mock.callCount(), 0);
});

test("should not execute an expired or concurrently approved plan", async () => {
  // Arrange
  const f = fixture();
  f.mockRepository.approve = async () => {
    throw new Error("Plano expirou");
  };
  // Act / Assert
  await assert.rejects(
    f.target.approve(f.ownerId, f.projectId, f.run.id, {
      planHash: f.run.planHash,
      confirm: true,
      environmentName: f.env.name,
      acknowledgeDataLoss: false,
    }),
    /expirou/,
  );
  assert.equal(f.mockJobs.dispatchAfterCommit.mock.callCount(), 0);
});

test("should list changed Terraform attributes without exposing the values", () => {
  // Arrange
  const changes = [
    {
      address: "aws_cloudfront_distribution.site",
      change: {
        actions: ["update"],
        before: {
          enabled: true,
          default_cache_behavior: [{ token: "OLD-SECRET" }],
        },
        after: {
          enabled: true,
          default_cache_behavior: [{ token: "NEW-SECRET" }],
        },
        after_unknown: { domain_name: true },
      },
    },
  ];
  // Act / Assert
  assert.deepEqual(planChanges({ resource_changes: changes }), [
    {
      address: "aws_cloudfront_distribution.site",
      actions: ["update"],
      attributes: ["default_cache_behavior", "domain_name"],
    },
  ]);
});

test("should accept the sensitivity masks emitted by Terraform 1.14 for creates and deletes", () => {
  // Arrange: Terraform emits a boolean mask for the side without a value.
  const evaluatedPlan = {
    resource_changes: [
      {
        address: "aws_s3_bucket.site",
        change: {
          actions: ["create"],
          before: null,
          after: { bucket: "sample-site" },
          after_unknown: { id: true },
          before_sensitive: false,
          after_sensitive: {},
        },
      },
      {
        address: "aws_s3_bucket.logs",
        change: {
          actions: ["delete"],
          before: { bucket: "sample-logs" },
          after: null,
          before_sensitive: {},
          after_sensitive: false,
        },
      },
      {
        address: "aws_secretsmanager_secret_version.sample",
        change: {
          actions: ["create"],
          before: null,
          after: { secret_string: "synthetic" },
          after_unknown: true,
          before_sensitive: false,
          after_sensitive: true,
        },
      },
    ],
  };
  // Act
  const target = planChanges(evaluatedPlan);
  // Assert
  assert.deepEqual(target, [
    {
      address: "aws_s3_bucket.site",
      actions: ["create"],
      attributes: ["bucket", "id"],
    },
    {
      address: "aws_s3_bucket.logs",
      actions: ["delete"],
      attributes: ["bucket"],
    },
    {
      address: "aws_secretsmanager_secret_version.sample",
      actions: ["create"],
    },
  ]);
  validateAwsDeploymentPlan(evaluatedPlan);
});

test("should summarize resource changes without exposing plan values", () => {
  // Arrange
  const json = {
    resource_changes: [
      {
        address: "aws_db_instance.db",
        change: {
          actions: ["delete", "create"],
          before: { password: "secret" },
          after: { password: "new-secret" },
        },
      },
      { address: "aws_s3_bucket.keep", change: { actions: ["no-op"] } },
    ],
  };
  // Act
  const changes = planChanges(json);
  // Assert
  assert.deepEqual(changes, [
    { address: "aws_db_instance.db", actions: ["delete", "create"] },
  ]);
  assert.equal(requiresDataLossApproval("DEPLOY", changes), true);
  assert.equal(requiresDataLossApproval("DESTROY", []), true);
  assert.throws(() => planChanges({ complete: false }));
  assert.equal(JSON.stringify(changes).includes("secret"), false);
});

test("should generate a private versioned backend and a scoped OIDC trust condition", () => {
  // Arrange
  const f = fixture();
  // Act
  const template = awsBootstrap({
    id: f.environmentId,
    bucket: f.env.connection.bucket,
    projectId: f.projectId,
    issuer,
    executionPolicyArn: "arn:aws:iam::123456789012:policy/Deployment",
  });
  // Assert
  const role = template.Resources.DeploymentRole.Properties;
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement[0].Condition, {
    StringEquals: {
      "infrai.example.test/v1/deployments/oidc:aud": DEPLOYMENT_AUDIENCE,
      "infrai.example.test/v1/deployments/oidc:sub": deploymentSubject({
        id: f.environmentId,
        projectId: f.projectId,
      }),
    },
  });
  assert.equal(template.Resources.StateBucket.DeletionPolicy, "Retain");
  assert.equal(
    role.AssumeRolePolicyDocument.Statement[0].Action,
    "sts:AssumeRoleWithWebIdentity",
  );
  assert.deepEqual(
    Object.values(template.Resources)
      .map((r) => r.Type)
      .sort(),
    [
      "AWS::IAM::OIDCProvider",
      "AWS::IAM::Role",
      "AWS::S3::Bucket",
      "AWS::S3::BucketPolicy",
    ],
  );
  assert.equal(template.Resources.OidcProvider.DeletionPolicy, "Retain");
  assert.equal(
    template.Resources.StateBucket.Properties.VersioningConfiguration.Status,
    "Enabled",
  );
  assert.equal(
    template.Resources.StateBucket.Properties.PublicAccessBlockConfiguration
      .BlockPublicPolicy,
    true,
  );
  assert.equal(JSON.stringify(template).includes("AdministratorAccess"), false);
  assert.equal(
    planInput.safeParse({
      operation: "DEPLOY",
      variables: { "../oops": "value" },
    }).success,
    false,
  );
});

function runnerFixture() {
  const f = fixture();
  const input = {
    ...f.snapshot,
    runId: f.run.id,
    phase: "plan",
    operation: "DEPLOY",
    contentHash: snapshotHash(f.snapshot),
    planHash: null,
    bucket: f.env.connection.bucket,
    accountId: "123456789012",
    region: "sa-east-1",
    stateKey: `environments/${f.environmentId}/terraform.tfstate`,
    prefix: `runs/${f.run.id}/plan`,
    credentials: {
      accessKeyId: "temporary-key",
      secretAccessKey: "temporary-secret",
      sessionToken: "temporary-token",
    },
  };
  return { ...f, input };
}

test("should prepare only the ECR, build the image and save the ECS plan by digest", async (t) => {
  const f = runnerFixture();
  const sourceBytes = Buffer.from("pinned-source");
  const digest = "d".repeat(64);
  const registry = `${f.input.accountId}.dkr.ecr.${f.input.region}.amazonaws.com`;
  const image = `${registry}/demo-psi@sha256:${digest}`;
  const repositoryAddress = "aws_ecr_repository.app";
  const taskAddress = "aws_ecs_task_definition.app";
  f.snapshot.files.push({
    path: "infra/terraform/ecs.tf",
    content: ecsTerraform,
  });
  f.snapshot.variables.container_image = `${registry}/pending:plan`;
  f.snapshot.container = {
    source: { kind: "codebase", files: [], settings: { rootDirectory: "." } },
    repositoryAddress,
    taskAddress,
    imageVariable: "container_image",
    manageRepositoryImages: true,
  };
  f.input.container = f.snapshot.container;
  f.input.siteBuild = {
    sourceKey: `runs/${f.run.id}/site/source.zip`,
    sourceHash: sha256(sourceBytes),
    rootDirectory: ".",
    outputDirectory: ".infrai-output",
    installCommand: "true",
    buildCommand: "true",
    healthPath: "/tasks",
  };
  f.input.contentHash = snapshotHash(f.snapshot);
  let report, role, project;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "GetObjectCommand") {
      assert.equal(command.input.Key, f.input.siteBuild.sourceKey);
      return { Body: { transformToByteArray: async () => sourceBytes } };
    }
    if (command.input.Key?.endsWith("result.json"))
      report = resultSchema.parse(JSON.parse(command.input.Body));
    return {};
  });
  t.mock.method(IAMClient.prototype, "send", async (command) => {
    if (command.constructor.name === "PutRolePolicyCommand")
      role = JSON.parse(command.input.PolicyDocument);
    return {};
  });
  t.mock.method(CodeBuildClient.prototype, "send", async (command) => {
    if (command.constructor.name === "CreateProjectCommand")
      project = command.input;
    if (command.constructor.name === "StartBuildCommand")
      return { build: { id: "build-123" } };
    if (command.constructor.name === "BatchGetBuildsCommand")
      return { builds: [{ buildStatus: "SUCCEEDED" }] };
    return {};
  });
  t.mock.method(ECRClient.prototype, "send", async (command) => {
    assert.equal(command.input.repositoryName, "demo-psi");
    assert.equal(command.input.imageIds[0].imageTag, `infrai-${f.run.id}`);
    return { imageDetails: [{ imageDigest: `sha256:${digest}` }] };
  });
  const repository = { name: "demo-psi" };
  const command = mock.fn(async (directory, args) => {
    if (args[0] === "plan") {
      const variables = JSON.parse(
        await readFile(join(directory, "infrai.auto.tfvars.json"), "utf8"),
      );
      assert.equal(
        variables.container_image,
        args.some((arg) => arg.startsWith("-target="))
          ? `${registry}/pending:plan`
          : image,
      );
      assert.match(
        await readFile(join(directory, "ecs.tf"), "utf8"),
        /path = "\/tasks"/,
      );
      await writeFile(
        join(directory, args.find((arg) => arg.startsWith("-out=")).slice(5)),
        "hashed-saved-plan",
      );
    }
    let stdout = "Plano de teste";
    if (args[0] === "show" && args.includes("-json"))
      stdout = JSON.stringify(
        args.includes("infrai-registry.tfplan")
          ? {
              resource_changes: [
                {
                  address: repositoryAddress,
                  change: {
                    actions: ["create"],
                    before: null,
                    after: repository,
                  },
                },
              ],
            }
          : {
              variables: { container_image: { value: image } },
              resource_changes: [
                {
                  address: repositoryAddress,
                  change: {
                    actions: ["no-op"],
                    before: repository,
                    after: repository,
                  },
                },
                {
                  address: taskAddress,
                  change: {
                    actions: ["create"],
                    before: null,
                    after: {
                      container_definitions: JSON.stringify([{ image }]),
                    },
                  },
                },
              ],
            },
      );
    return { code: 0, stdout };
  });
  assert.equal(await executeDeployment(f.input, command), true);
  assert.deepEqual(
    command.mock.calls
      .filter(({ arguments: [, args] }) => args[0] === "apply")
      .map(({ arguments: [, args] }) => args.at(-1)),
    ["infrai-registry.tfplan"],
  );
  assert.equal(report.registryPreparation, "ready");
  assert.equal(report.siteBuildHash, digest);
  assert.equal(report.planHash, sha256("hashed-saved-plan"));
  assert.equal(project.environment.privilegedMode, true);
  assert.match(project.source.buildspec, /docker push/);
  assert.ok(
    role.Statement.some(
      ({ Resource }) =>
        Resource ===
        `arn:aws:ecr:${f.input.region}:${f.input.accountId}:repository/demo-psi`,
    ),
  );
});

test("should stop before apply when the automatic Lambda ZIP checksum changed", async (t) => {
  const f = runnerFixture();
  const hash = "b".repeat(64);
  const artifact = {
    source: { kind: "codebase", files: [], settings: { rootDirectory: "." } },
    bucket: lambdaBucketName({ ...f.input, environmentId: f.environmentId }),
    key: `packages/${sha256(f.input.runId)}.zip`,
    nodeHandlers: ["index.handler"],
  };
  f.snapshot.lambda = artifact;
  f.input.lambda = artifact;
  f.input.phase = "apply";
  f.input.prefix = `runs/${f.input.runId}/apply`;
  f.input.planHash = "a".repeat(64);
  f.input.siteBuildHash = hash;
  f.input.contentHash = snapshotHash(f.snapshot);
  let report;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "HeadObjectCommand") {
      assert.equal(command.input.Bucket, artifact.bucket);
      assert.equal(command.input.Key, artifact.key);
      return { ChecksumSHA256: "wrong" };
    }
    if (command.input.Key.endsWith("result.json"))
      report = resultSchema.parse(JSON.parse(command.input.Body));
    return {};
  });
  const command = mock.fn();
  assert.equal(await executeDeployment(f.input, command), false);
  assert.equal(command.mock.callCount(), 0);
  assert.equal(report.errorCode, "LAMBDA_ARTIFACT_UNAVAILABLE");
});

test("should redact a native plan with credentials annotated by the AWS signer", () => {
  const credentials = {
    accessKeyId: "temporary-id",
    secretAccessKey: "temporary-secret",
    sessionToken: "temporary-session",
    $source: { CREDENTIALS_CODE: "test" },
  };
  const text = redactTerraformPlan(
    "Plan: 1 to add. temporary-secret",
    {},
    credentials,
  );
  assert.match(text, /Plan: 1 to add\./);
  assert.doesNotMatch(text, /temporary-secret/);
});

test("should preserve the public CloudFront output while masking sensitive output values", () => {
  // Arrange
  const domain = "d123abc.cloudfront.net";
  const signedUrl = "https://bucket.example/file?token=private-token";
  const credentials = {
    accessKeyId: "temporary-id",
    secretAccessKey: "temporary-secret",
    sessionToken: "temporary-session",
  };
  const plan = {
    output_changes: {
      cloudfront_domain_name: { after: domain, after_sensitive: false },
      private_download: { after: signedUrl, after_sensitive: true },
    },
  };
  const text = `Changes to Outputs:\n  + cloudfront_domain_name = "${domain}"\n  + private_download = "${signedUrl}"`;

  // Act
  const sanitized = redactTerraformPlan(text, plan, credentials);

  // Assert
  assert.ok(sanitized.includes(`cloudfront_domain_name = "${domain}"`));
  assert.ok(sanitized.includes("private_download = (sensitive value)"));
  assert.doesNotMatch(sanitized, /private-token/);
});

test("should replace a CloudFront output placeholder with the only managed distribution domain", async () => {
  // Arrange
  const distribution = {
    path: "infra/terraform/site.tf",
    content: 'resource "aws_cloudfront_distribution" "site" {}',
  };
  const outputs = {
    path: "infra/terraform/outputs.tf",
    content: [
      'output "cloudfront_domain_name" { value = "[URL REMOVIDA]" }',
      'output "other_url" { value = "[URL REMOVIDA]" }',
    ].join("\n"),
  };

  // Act
  const repaired = await normalizeCloudFrontOutput([distribution, outputs]);

  // Assert
  assert.deepEqual(repaired, [
    distribution,
    {
      ...outputs,
      content: [
        'output "cloudfront_domain_name" { value = aws_cloudfront_distribution.site.domain_name }',
        'output "other_url" { value = "[URL REMOVIDA]" }',
      ].join("\n"),
    },
  ]);
  const ambiguous = [
    distribution,
    {
      ...distribution,
      content: distribution.content.replace('"site"', '"other"'),
    },
    outputs,
  ];
  assert.deepEqual(await normalizeCloudFrontOutput(ambiguous), ambiguous);
});

test("should preserve sanitized failure diagnostics even when Terraform cannot save a plan", async (t) => {
  const f = runnerFixture();
  const objects = new Map();
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "PutObjectCommand")
      objects.set(command.input.Key, command.input.Body);
    return {};
  });
  const command = async (_directory, [action]) =>
    action === "plan"
      ? {
          code: 1,
          stdout: JSON.stringify({
            type: "diagnostic",
            diagnostic: {
              severity: "error",
              summary: "Descrição inválida para o grupo de segurança",
              detail:
                "Confirme o valor do campo description. secret-do-not-log temporary-secret",
            },
          }),
        }
      : { code: 0, stdout: "" };
  assert.equal(await executeDeployment(f.input, command), false);
  const result = JSON.parse(objects.get(planLogKey(f.run.id)));
  assert.equal(result.planHash, null);
  assert.match(result.text, /Falha no Terraform plan/);
  assert.match(result.text, /Descrição inválida para o grupo de segurança/);
  assert.doesNotMatch(result.text, /secret-do-not-log|temporary-secret/);
});

test("should save a destruction plan without applying or leaking secret variables", async (t) => {
  // Arrange
  const f = runnerFixture();
  f.input.operation = "DESTROY";
  const objects = new Map();
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "PutObjectCommand")
      objects.set(command.input.Key, command.input.Body);
    return {};
  });
  const command = mock.fn(async (directory, args, env) => {
    assert.equal(env.DATABASE_URL, undefined);
    assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, undefined);
    if (args[0] === "plan")
      await writeFile(join(directory, "tfplan"), "saved-plan");
    if (args[0] === "show" && args.includes("-no-color"))
      return {
        code: 0,
        stdout:
          '  # aws_s3_bucket.app will be destroyed\n  - resource "aws_s3_bucket" "app" {\n      - tags = {\n          - "Asset"   = "demo"\n        } -> null\n      - password = "secret-do-not-log" -> null\n    }\n\nPlan: 0 to add, 0 to change, 1 to destroy.\n',
      };
    return {
      code: 0,
      stdout:
        args[0] === "show"
          ? JSON.stringify({
              resource_changes: [
                {
                  address: "aws_s3_bucket.app",
                  change: {
                    actions: ["delete"],
                    before: { password: "secret-do-not-log" },
                  },
                },
              ],
            })
          : "",
    };
  });
  // Act
  const success = await executeDeployment(f.input, command);
  // Assert
  assert.equal(success, true);
  assert.equal(
    command.mock.calls.some((call) => call.arguments[1].includes("-destroy")),
    true,
  );
  assert.equal(
    command.mock.calls.some((call) => call.arguments[1][0] === "apply"),
    false,
  );
  const report = JSON.parse(objects.get(`${f.input.prefix}/result.json`));
  assert.equal(report.planHash, sha256("saved-plan"));
  assert.deepEqual(report.changes, [
    { address: "aws_s3_bucket.app", actions: ["delete"] },
  ]);
  assert.equal(JSON.stringify(report).includes("secret-do-not-log"), false);
  const log = JSON.parse(objects.get(planLogKey(f.input.runId)));
  assert.equal(log.runId, f.input.runId);
  assert.equal(log.contentHash, f.input.contentHash);
  assert.equal(log.planHash, report.planHash);
  assert.match(log.text, /          - "Asset"   = "demo"\n/);
  assert.match(log.text, /\n\nPlan: 0 to add, 0 to change, 1 to destroy\.\n$/);
  assert.equal(log.text.includes("secret-do-not-log"), false);
});

test("should retain the native Terraform output when review parsing blocks apply", async (t) => {
  // Arrange
  const f = runnerFixture();
  const objects = new Map();
  const native =
    "  # aws_s3_bucket.app will be created\n\nPlan: 1 to add, 0 to change, 0 to destroy.\n";
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "PutObjectCommand")
      objects.set(command.input.Key, command.input.Body);
    return {};
  });
  const command = mock.fn(async (directory, args) => {
    if (args[0] === "plan")
      await writeFile(join(directory, "tfplan"), "review-only");
    return {
      code: 0,
      stdout:
        args[0] !== "show"
          ? ""
          : args.includes("-json")
            ? JSON.stringify({
                resource_changes: [
                  {
                    address: "aws_s3_bucket.app",
                    change: {
                      actions: ["create"],
                      before_sensitive: "unsupported",
                    },
                  },
                ],
              })
            : native,
    };
  });
  // Act
  const target = await executeDeployment(f.input, command);
  // Assert
  assert.equal(target, false);
  assert.equal(JSON.parse(objects.get(planLogKey(f.input.runId))).text, native);
  assert.equal(objects.has(`runs/${f.input.runId}/plan/tfplan`), false);
  assert.equal(
    command.mock.calls.some((call) => call.arguments[1][0] === "apply"),
    false,
  );
});

test("should plan and confirm a published site's destruction without applying publication validation", async (t) => {
  // Arrange: a published static snapshot with an immutable object version.
  const f = runnerFixture();
  f.snapshot.site = {
    kind: "codebase",
    files: [{ path: "package.json", content: "{}" }],
    settings: { rootDirectory: "." },
  };
  f.input.site = f.snapshot.site;
  f.input.contentHash = snapshotHash(f.snapshot);
  f.input.operation = "DESTROY";
  const state = {
    values: {
      root_module: {
        resources: [
          {
            address: "aws_s3_bucket.site",
            type: "aws_s3_bucket",
            values: { bucket: "published-site", force_destroy: false },
          },
          {
            address: "aws_cloudfront_distribution.site",
            type: "aws_cloudfront_distribution",
            values: {},
          },
        ],
      },
    },
  };
  const objects = new Map();
  const removed = [];
  let shownPlan;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    switch (command.constructor.name) {
      case "PutObjectCommand":
        objects.set(command.input.Key, command.input.Body);
        return {};
      case "GetObjectCommand":
        return {
          ContentLength: Buffer.byteLength(objects.get(command.input.Key)),
          Body: {
            transformToByteArray: async () =>
              Buffer.from(objects.get(command.input.Key)),
          },
        };
      case "HeadObjectCommand":
        return { VersionId: "state-version" };
      case "GetBucketVersioningCommand":
        return { Status: "Enabled" };
      case "ListObjectVersionsCommand":
        return {
          Versions: [{ Key: "index.html", VersionId: "immutable-version" }],
        };
      case "DeleteObjectsCommand":
        removed.push(command.input);
        return {};
      case "DeleteObjectCommand":
        return {};
      default:
        throw Error("Unexpected AWS command");
    }
  });
  const command = mock.fn(async (directory, args) => {
    if (args[0] === "plan") {
      assert.ok(args.includes("-destroy"));
      const override = await readFile(
        join(directory, `infrai_destroy_inventory_${f.input.runId}.tf`),
        "utf8",
      );
      const marker = override.match(
        /variable "(infrai_destroy_inventory_[^"]+)"[\s\S]*?default = "([a-f0-9]{64})"/,
      );
      assert.ok(marker);
      shownPlan = {
        variables: { [marker[1]]: { value: marker[2] } },
        prior_state: state,
        resource_changes: [
          {
            address: "aws_s3_bucket.site",
            type: "aws_s3_bucket",
            change: { actions: ["delete"] },
          },
          {
            address: "aws_cloudfront_distribution.site",
            type: "aws_cloudfront_distribution",
            change: { actions: ["delete"] },
          },
        ],
      };
      await writeFile(join(directory, "tfplan"), "approved-destruction-plan");
    }
    if (args[0] === "apply") assert.equal(removed.length, 1);
    return {
      code: 0,
      stdout:
        args[0] === "show"
          ? JSON.stringify(args.includes("tfplan") ? shownPlan : state)
          : "",
    };
  });
  // Act: plan only, then simulate explicit approval of its exact saved hash.
  assert.equal(await executeDeployment(f.input, command), true);
  assert.equal(removed.length, 0);
  const planned = JSON.parse(objects.get(`${f.input.prefix}/result.json`));
  assert.equal(planned.success, true);
  assert.equal(planned.changes.length, 2);
  assert.equal(
    command.mock.calls.some((c) => c.arguments[1][0] === "apply"),
    false,
  );
  f.input.phase = "apply";
  f.input.prefix = `runs/${f.run.id}/apply`;
  f.input.planHash = planned.planHash;
  f.input.destroyApproved = true;
  const target = await executeDeployment(f.input, command);
  // Assert: only the confirmed object version was removed, then the saved plan applied.
  assert.equal(target, true);
  assert.deepEqual(removed, [
    {
      Bucket: "published-site",
      ExpectedBucketOwner: f.input.accountId,
      Delete: {
        Quiet: true,
        Objects: [{ Key: "index.html", VersionId: "immutable-version" }],
      },
    },
  ]);
  assert.equal(
    JSON.parse(objects.get(`${f.input.prefix}/result.json`)).success,
    true,
  );
});

test("should refuse to apply when the saved plan differs from the approved hash", async (t) => {
  // Arrange
  const f = runnerFixture();
  f.input.phase = "apply";
  f.input.prefix = `runs/${f.run.id}/apply`;
  f.input.planHash = sha256("approved");
  let report;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "GetObjectCommand")
      return {
        Body: { transformToByteArray: async () => Buffer.from("changed") },
      };
    if (
      command.constructor.name === "PutObjectCommand" &&
      command.input.Key.endsWith("result.json")
    )
      report = JSON.parse(command.input.Body);
    return {};
  });
  const command = mock.fn(async () => ({ code: 0, stdout: "" }));
  // Act
  const success = await executeDeployment(f.input, command);
  // Assert
  assert.equal(success, false);
  assert.equal(
    command.mock.calls.some((call) => call.arguments[1][0] === "apply"),
    false,
  );
  assert.equal(report.errorCode, "PLAN_MISMATCH");
  assert.equal(report.planHash, f.input.planHash);
});

test("should apply only the exact saved plan with no implicit regeneration", async (t) => {
  // Arrange
  const f = runnerFixture();
  f.input.phase = "apply";
  f.input.prefix = `runs/${f.run.id}/apply`;
  f.input.planHash = sha256("approved");
  t.mock.method(S3Client.prototype, "send", async (command) =>
    command.constructor.name === "GetObjectCommand"
      ? { Body: { transformToByteArray: async () => Buffer.from("approved") } }
      : {},
  );
  const command = mock.fn(async () => ({ code: 0, stdout: "" }));
  // Act
  const success = await executeDeployment(f.input, command);
  // Assert
  assert.equal(success, true);
  assert.deepEqual(
    command.mock.calls.map((call) => call.arguments[1][0]),
    ["init", "apply"],
  );
  assert.deepEqual(command.mock.calls[1].arguments[1], [
    "apply",
    "-json",
    "-input=false",
    "-no-color",
    "-lock-timeout=60s",
    "tfplan",
  ]);
});

test("should report only the public API URL from a successful deploy", async (t) => {
  const apiUrl = "https://api.example.test/prod/v1";
  const publicOutput = { sensitive: false, value: apiUrl };
  const cases = [
    { name: "canonical output", outputs: { api_url: publicOutput }, apiUrl },
    {
      name: "existing output",
      outputs: { api_base_url: publicOutput },
      apiUrl,
    },
    {
      name: "sensitive output",
      outputs: { api_url: { ...publicOutput, sensitive: true } },
    },
    { name: "private metadata", outputs: { database_url: publicOutput } },
    {
      name: "credentials in URL",
      outputs: {
        api_url: {
          ...publicOutput,
          value: "https://user:secret@api.example.test",
        },
      },
    },
    {
      name: "query in URL",
      outputs: {
        api_url: { ...publicOutput, value: `${apiUrl}?token=secret` },
      },
    },
    {
      name: "unsafe scheme",
      outputs: { api_url: { ...publicOutput, value: "javascript:alert(1)" } },
    },
    { name: "failed apply", outputs: { api_url: publicOutput }, code: 1 },
    {
      name: "destroy",
      outputs: { api_url: publicOutput },
      operation: "DESTROY",
    },
  ];
  let report;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "GetObjectCommand")
      return {
        Body: { transformToByteArray: async () => Buffer.from("approved") },
      };
    if (command.input.Key.endsWith("result.json"))
      report = resultSchema.parse(JSON.parse(command.input.Body));
    return {};
  });

  for (const fixture of cases) {
    const f = runnerFixture();
    f.input.phase = "apply";
    f.input.prefix = `runs/${f.run.id}/apply`;
    f.input.planHash = sha256("approved");
    f.input.operation = fixture.operation ?? "DEPLOY";
    f.input.destroyApproved = fixture.operation === "DESTROY";
    const command = async (_directory, [action]) => {
      if (action !== "apply") return { code: 0, stdout: "" };
      const stdout = [
        JSON.stringify({ type: "change_summary" }),
        JSON.stringify({ type: "outputs", outputs: fixture.outputs }),
      ].join("\n");
      return { code: fixture.code ?? 0, stdout };
    };
    report = undefined;
    assert.equal(
      await executeDeployment(f.input, command),
      !fixture.code,
      fixture.name,
    );
    assert.equal(report?.runId, f.run.id, fixture.name);
    assert.equal(report.apiUrl, fixture.apiUrl, fixture.name);
    assert.doesNotMatch(
      JSON.stringify(report),
      /secret|database_url/,
      fixture.name,
    );
  }
});

test("should save sanitized Terraform apply errors without source snippets or output values", async (t) => {
  const f = runnerFixture();
  f.input.phase = "apply";
  f.input.prefix = `runs/${f.run.id}/apply`;
  f.input.planHash = sha256("approved");
  let report;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.constructor.name === "GetObjectCommand")
      return {
        Body: { transformToByteArray: async () => Buffer.from("approved") },
      };
    if (command.input.Key.endsWith("result.json"))
      report = resultSchema.parse(JSON.parse(command.input.Body));
    return {};
  });
  const command = mock.fn(async (_directory, [action]) => {
    if (action === "show")
      return {
        code: 0,
        stdout: JSON.stringify({
          variables: { pin: { value: 2035 } },
          configuration: {
            root_module: { variables: { pin: { sensitive: true } } },
          },
        }),
      };
    if (action !== "apply") return { code: 0, stdout: "" };
    return {
      code: 1,
      stdout: [
        { type: "outputs", outputs: { raw: "output-must-not-leak" } },
        {
          type: "diagnostic",
          diagnostic: {
            severity: "error",
            summary: "creating S3 Bucket (example)",
            detail:
              "S3 CreateBucket: InvalidBucketName (request ID 123). PIN 2035, credential temporary-secret.",
            snippet: { code: "snippet-must-not-leak" },
          },
        },
      ]
        .map(JSON.stringify)
        .join("\n"),
      stderr: "debug-must-not-leak",
    };
  });

  assert.equal(await executeDeployment(f.input, command), false);
  assert.equal(report.errorCode, "TERRAFORM_FAILED");
  const logs = report.logs.join("\n");
  assert.match(
    logs,
    /Terraform apply: creating S3 Bucket \(example\)\nS3 CreateBucket: InvalidBucketName/,
  );
  assert.doesNotMatch(logs, /2035|temporary-secret|must-not-leak/);
  assert.deepEqual(
    command.mock.calls.map((call) => call.arguments[1][0]),
    ["init", "apply", "show"],
  );
});

test("should reject an altered snapshot before contacting AWS or Terraform", async () => {
  // Arrange
  const f = runnerFixture();
  f.input.variables.password = "tampered";
  const command = mock.fn();
  // Act / Assert
  await assert.rejects(executeDeployment(f.input, command), /PLAN_MISMATCH/);
  assert.equal(command.mock.callCount(), 0);
});

function cloudFixture() {
  const f = fixture();
  const values = {
    DEPLOYMENTS_ENABLED: "true",
    DEPLOYMENT_ENCRYPTION_KEY: key.toString("base64"),
    DEPLOYMENT_OIDC_ISSUER: issuer,
    DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64:
      Buffer.from(signingKey).toString("base64"),
  };
  const config = { get: (name) => values[name] };
  const identity = new DeploymentIdentity(config);
  const target = new DeploymentCloud(config, identity);
  return { ...f, target, identity, values };
}

test("should exchange a signed workload identity without operator AWS credentials", async (t) => {
  // Arrange
  const f = cloudFixture();
  let request;
  t.mock.method(STSClient.prototype, "send", async (command) => {
    request = command;
    return {
      Credentials: {
        AccessKeyId: "temporary",
        SecretAccessKey: "secret",
        SessionToken: "session",
      },
    };
  });
  // Act
  const result = await f.target.assume(f.env.connection);
  // Assert
  assert.equal(request.constructor.name, "AssumeRoleWithWebIdentityCommand");
  assert.equal(request.input.RoleArn, f.env.connection.roleArn);
  const { payload } = await jwtVerify(
    request.input.WebIdentityToken,
    createLocalJWKSet(f.identity.jwks()),
    { issuer, audience: DEPLOYMENT_AUDIENCE },
  );
  assert.equal(payload.sub, deploymentSubject(f.env.connection));
  assert.equal(payload.exp - payload.iat, 120);
  assert.deepEqual(result, {
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
});

test("should publish only public RSA verification keys and discovery metadata", () => {
  // Arrange
  const f = cloudFixture();
  // Act
  const keys = f.identity.jwks();
  const discovery = f.identity.discovery();
  // Assert
  assert.deepEqual(Object.keys(keys.keys[0]).sort(), [
    "alg",
    "e",
    "kid",
    "kty",
    "n",
    "use",
  ]);
  assert.equal(discovery.issuer, issuer);
  assert.equal(discovery.jwks_uri, issuer + "/jwks.json");
  assert.deepEqual(discovery.claims_supported, [
    "iss",
    "sub",
    "aud",
    "iat",
    "exp",
  ]);
});

test("should refuse issuer changes and unrelated role ARNs before reaching AWS", async (t) => {
  // Arrange
  const f = cloudFixture();
  const send = t.mock.method(STSClient.prototype, "send");
  // Act / Assert
  await assert.rejects(
    f.target.assume({ ...f.env.connection, oidcIssuer: null }),
    /OIDC/,
  );
  await assert.rejects(
    f.target.assume({
      ...f.env.connection,
      roleArn: "arn:aws:iam::123456789012:role/other",
    }),
    /OIDC/,
  );
  assert.equal(send.mock.callCount(), 0);
});

test("should reject an OIDC trust that accepts another project or connection", async (t) => {
  // Arrange
  const f = cloudFixture();
  t.mock.method(STSClient.prototype, "send", async () => ({
    Credentials: {
      AccessKeyId: "test",
      SecretAccessKey: "secret",
      SessionToken: "token",
    },
  }));
  // Act / Assert
  await assert.rejects(f.target.verify(f.env.connection), /outra conexão/);
});

test("should verify subject isolation, delegated account and backend protections", async (t) => {
  // Arrange
  const f = cloudFixture();
  const requests = [];
  t.mock.method(STSClient.prototype, "send", async (command) => {
    if (command.constructor.name === "GetCallerIdentityCommand")
      return { Account: f.env.connection.accountId };
    const payload = decodeJwt(command.input.WebIdentityToken);
    requests.push(payload);
    if (payload.sub !== deploymentSubject(f.env.connection)) {
      const error = new Error("denied");
      error.name = "AccessDenied";
      throw error;
    }
    return {
      Credentials: {
        AccessKeyId: "temporary",
        SecretAccessKey: "secret",
        SessionToken: "session",
      },
    };
  });
  t.mock.method(S3Client.prototype, "send", async () => ({
    Status: "Enabled",
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
    ServerSideEncryptionConfiguration: { Rules: [{}] },
    LocationConstraint: "sa-east-1",
  }));
  // Act
  await f.target.verify(f.env.connection);
  // Assert
  assert.notEqual(requests[0].sub, deploymentSubject(f.env.connection));
  assert.equal(requests[1].sub, deploymentSubject(f.env.connection));
});

test("should prepare a per-run S3 manifest for the Railway worker", async (t) => {
  // Arrange
  const f = cloudFixture();
  let manifest;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    manifest = JSON.parse(command.input.Body);
    return {};
  });
  f.target.assume = async () => ({
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
  // Act
  const url = await f.target.prepare(f.env.connection, f.run, f.snapshot);
  // Assert
  assert.equal(new URL(url).protocol, "https:");
  assert.equal(
    manifest.stateKey,
    `environments/${f.environmentId}/terraform.tfstate`,
  );
  assert.equal(manifest.credentials.accessKeyId, "temporary");
});

test("should read the run's native plan output only if its snapshot and plan match", async (t) => {
  // Arrange
  const f = cloudFixture();
  f.target.assume = async () => ({
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
  const text =
    "  # aws_s3_bucket.site will be created\n\nPlan: 1 to add, 0 to change, 0 to destroy.\n";
  const log = {
    runId: f.run.id,
    contentHash: f.run.contentHash,
    planHash: f.run.planHash,
    text,
  };
  const send = t.mock.method(S3Client.prototype, "send", async () => ({
    Body: { transformToString: async () => JSON.stringify(log) },
  }));
  // Act / Assert
  assert.equal(await f.target.readPlanLog(f.env.connection, f.run), text);
  assert.equal(send.mock.calls[0].arguments[0].input.Key, planLogKey(f.run.id));
  send.mock.mockImplementation(async (command) => {
    if (command.input.Key !== legacyPlanLogKey(f.run.id))
      throw Object.assign(new Error("Missing"), { name: "NoSuchKey" });
    return { Body: { transformToString: async () => JSON.stringify(log) } };
  });
  assert.equal(await f.target.readPlanLog(f.env.connection, f.run), text);
  log.planHash = "b".repeat(64);
  await assert.rejects(
    f.target.readPlanLog(f.env.connection, f.run),
    /PLAN_LOG_MISMATCH/,
  );
});

test("should expose only current managed CloudFront domains from the environment state", async (t) => {
  // Arrange
  const f = cloudFixture();
  f.target.assume = async () => ({
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
  const state = {
    outputs: { cloudfront_domain_name: { value: "doutput.cloudfront.net" } },
    resources: [
      {
        mode: "managed",
        type: "aws_cloudfront_distribution",
        instances: [
          { attributes: { domain_name: "dcurrent.cloudfront.net" } },
          { attributes: { domain_name: "dcurrent.cloudfront.net" } },
          {
            deposed: "stale",
            attributes: { domain_name: "dstale.cloudfront.net" },
          },
          { attributes: { domain_name: "dnot.cloudfront.net@other.test" } },
        ],
      },
      {
        mode: "data",
        type: "aws_cloudfront_distribution",
        instances: [
          { attributes: { domain_name: "dexternal.cloudfront.net" } },
        ],
      },
      {
        mode: "managed",
        type: "aws_s3_bucket",
        instances: [{ attributes: { bucket: "private-bucket" } }],
      },
    ],
  };
  const send = t.mock.method(S3Client.prototype, "send", async () => ({
    Body: { transformToString: async () => JSON.stringify(state) },
  }));

  // Act
  const urls = await f.target.readCloudFrontUrls(
    f.env.connection,
    f.environmentId,
  );

  // Assert
  assert.deepEqual(urls, ["https://dcurrent.cloudfront.net/"]);
  const [
    {
      arguments: [command],
    },
  ] = send.mock.calls;
  assert.deepEqual(command.input, {
    Bucket: f.env.connection.bucket,
    ExpectedBucketOwner: f.env.connection.accountId,
    Key: `environments/${f.environmentId}/terraform.tfstate`,
  });
  assert.equal(send.mock.callCount(), 1);
});

test("should transmit destructive execution consent only after persisted approval", async (t) => {
  // Arrange
  const f = cloudFixture();
  let manifest;
  f.target.assume = async () => ({
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
  t.mock.method(S3Client.prototype, "send", async (command) => {
    manifest = JSON.parse(command.input.Body);
    return {};
  });
  f.run.operation = "DESTROY";
  f.run.phase = "apply";
  // Act and Assert
  await f.target.prepare(f.env.connection, f.run, f.snapshot);
  assert.equal(manifest.destroyApproved, false);
  f.run.approvedBy = f.ownerId;
  f.run.approvedAt = new Date();
  await f.target.prepare(f.env.connection, f.run, f.snapshot);
  assert.equal(manifest.destroyApproved, true);
  f.run.phase = "plan";
  await f.target.prepare(f.env.connection, f.run, f.snapshot);
  assert.equal(manifest.destroyApproved, false);
});

test("should serialize only credential fields after the AWS SDK annotates the source upload identity", async (t) => {
  // Arrange: the SDK mutates its identity while uploading the frontend ZIP.
  const f = cloudFixture();
  const credentials = {
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  };
  const mockSource = {
    archive: mock.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      configuration: {
        rootDirectory: ".",
        installCommand: "true",
        buildCommand: "true",
        outputDirectory: ".",
      },
    })),
  };
  const target = new DeploymentCloud(
    { get: (name) => f.values[name] },
    f.identity,
    undefined,
    mockSource,
  );
  target.assume = async () => credentials;
  f.snapshot.site = {
    kind: "codebase",
    files: [{ path: "package.json", content: "{}" }],
    settings: { rootDirectory: "." },
  };
  f.run.phase = "plan";
  f.run.autoDeployBy = f.ownerId;
  f.run.contentHash = snapshotHash(f.snapshot);
  let manifest;
  t.mock.method(S3Client.prototype, "send", async (command) => {
    if (command.input.Key.endsWith("/source.zip"))
      credentials.$source = { CREDENTIALS_CODE: "e" };
    else manifest = JSON.parse(command.input.Body);
    return {};
  });
  // Act
  await target.prepare(f.env.connection, f.run, f.snapshot);
  // Assert: exercise the actual receiver contract, not only the producer's shape.
  assert.deepEqual(
    Object.keys(parseDeploymentManifest(manifest).input.credentials).sort(),
    ["accessKeyId", "secretAccessKey", "sessionToken"],
  );
  assert.deepEqual(manifest.credentials, {
    accessKeyId: "temporary",
    secretAccessKey: "secret",
    sessionToken: "session",
  });
  assert.equal(Object.hasOwn(credentials, "$source"), true);
  f.run.autoDeployBy = null;
  await target.prepare(f.env.connection, f.run, f.snapshot, f.ownerId);
  assert.equal(mockSource.archive.mock.calls[1].arguments[0], f.ownerId);
});

test("should expose the disabled feature without requiring deployment tables", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.available = () => false;
  // Act
  const result = await f.target.status(f.ownerId, f.projectId);
  // Assert
  assert.deepEqual(result, {
    enabled: false,
    project: { id: f.projectId },
    connections: [],
    environments: [],
    artifacts: [],
  });
  assert.equal(f.mockRepository.artifacts.mock.callCount(), 0);
});

test("should report a pending deployment schema as maintenance instead of HTTP 500", async () => {
  const f = fixture();
  f.mockRepository.list = async () => {
    throw Object.assign(new Error("missing column"), { code: "P2022" });
  };
  await assert.rejects(
    f.target.status(f.ownerId, f.projectId),
    (error) =>
      error.getStatus() === 503 &&
      error.getResponse().code === "DEPLOYMENT_SCHEMA_NOT_READY",
  );
});
