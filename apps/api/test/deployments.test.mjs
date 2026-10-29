import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { DeploymentsService } from "../dist/deployments/deployments.service.js";
import {
  DeploymentCloud,
  ExecutionUncertainError,
} from "../dist/deployments/deployment-cloud.js";
import { STSClient } from "@aws-sdk/client-sts";
import { ECSClient } from "@aws-sdk/client-ecs";
import {
  openSnapshot,
  sealSnapshot,
  snapshotHash,
  sha256,
  requiresDataLossApproval,
  planInput,
} from "../dist/deployments/deployment.contracts.js";
import {
  executeDeployment,
  planChanges,
} from "../dist/deployments/deployment-runner.js";
import { awsBootstrap } from "../dist/deployments/aws-bootstrap.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import { digest } from "../dist/terraform/aws-template.js";

const key = Buffer.alloc(32, 7);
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
  const connection = {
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
  const mockCloud = {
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
    target: new DeploymentsService(mockRepository, mockCloud, mockProjects),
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
  assert.equal(f.mockCloud.launch.mock.callCount(), 1);
  assert.deepEqual(result, { id: saved.id });
  assert.equal(JSON.stringify(saved).includes("secret-do-not-log"), false);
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
  assert.equal(f.mockCloud.launch.mock.callCount(), 0);
  assert.equal(f.mockRepository.createRun.mock.callCount(), 0);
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
  assert.equal(f.mockCloud.launch.mock.callCount(), 0);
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
  assert.equal(f.mockCloud.launch.mock.callCount(), 1);
  assert.equal(f.mockCloud.launch.mock.calls[0].arguments[1].phase, "apply");
});

test("should keep an ambiguous dispatch locked without automatically replaying apply", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.launch = mock.fn(async () => {
    throw new ExecutionUncertainError();
  });
  // Act
  await f.target.approve(f.ownerId, f.projectId, f.run.id, {
    planHash: f.run.planHash,
    confirm: true,
    environmentName: f.env.name,
    acknowledgeDataLoss: false,
  });
  // Assert
  assert.equal(f.mockCloud.launch.mock.callCount(), 1);
  assert.deepEqual(f.mockRepository.markRecovery.mock.calls[0].arguments, [
    f.run.id,
    "apply",
  ]);
  assert.equal(f.mockRepository.failDispatch.mock.callCount(), 0);
});

test("should release a run if dispatch failed before any task could start", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.launch = mock.fn(async () => {
    throw new Error("invalid task definition");
  });
  // Act
  await f.target.plan(f.ownerId, f.projectId, f.environmentId, {
    operation: "DESTROY",
    variables: {},
  });
  // Assert
  assert.deepEqual(f.mockRepository.failDispatch.mock.calls[0].arguments, [
    f.mockRepository.createRun.mock.calls[0].arguments[3].id,
    "plan",
  ]);
  assert.equal(f.mockRepository.markRecovery.mock.callCount(), 0);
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
  assert.equal(f.mockCloud.launch.mock.callCount(), 0);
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

test("should generate a private versioned backend and an ExternalId trust condition", () => {
  // Arrange
  const f = fixture();
  // Act
  const template = awsBootstrap({
    id: f.environmentId,
    bucket: f.env.connection.bucket,
    externalId: "connection-id",
    principalArn: "arn:aws:iam::111111111111:role/infrai",
    executionPolicyArn: "arn:aws:iam::123456789012:policy/Deployment",
  });
  // Assert
  const role = template.Resources.DeploymentRole.Properties;
  assert.deepEqual(role.AssumeRolePolicyDocument.Statement[0].Condition, {
    StringEquals: { "sts:ExternalId": "connection-id" },
  });
  assert.equal(template.Resources.StateBucket.DeletionPolicy, "Retain");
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
    "-input=false",
    "-no-color",
    "-lock-timeout=60s",
    "tfplan",
  ]);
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
    DEPLOYMENT_PRINCIPAL_ARN: "arn:aws:iam::111111111111:role/infrai",
    DEPLOYMENT_RUNNER_REGION: "sa-east-1",
    DEPLOYMENT_ECS_CLUSTER: "infrai",
    DEPLOYMENT_TASK_DEFINITION:
      "arn:aws:ecs:sa-east-1:111111111111:task-definition/runner:1",
    DEPLOYMENT_SUBNETS: "subnet-test",
    DEPLOYMENT_SECURITY_GROUPS: "sg-test",
    DEPLOYMENT_ENCRYPTION_KEY: key.toString("base64"),
  };
  const target = new DeploymentCloud({ get: (name) => values[name] });
  return { ...f, target, values };
}

test("should reject a role that does not enforce ExternalId", async (t) => {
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
  await assert.rejects(
    f.target.verify({
      ...f.env.connection,
      roleArn: "arn:aws:iam::123456789012:role/test",
      externalId: "external-test",
    }),
    /sem ExternalId/,
  );
});

test("should verify delegated account, bucket protections and missing ExternalId denial", async (t) => {
  // Arrange
  const f = cloudFixture();
  const requests = [];
  t.mock.method(STSClient.prototype, "send", async (command) => {
    requests.push(command.input);
    if (command.constructor.name === "GetCallerIdentityCommand")
      return { Account: "123456789012" };
    if (command.input.ExternalId === undefined) {
      const error = new Error("AccessDenied");
      error.name = "AccessDenied";
      throw error;
    }
    return {
      Credentials: {
        AccessKeyId: "test",
        SecretAccessKey: "secret",
        SessionToken: "token",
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
  await f.target.verify({
    ...f.env.connection,
    roleArn: "arn:aws:iam::123456789012:role/test",
    externalId: "external-test",
  });
  // Assert
  assert.equal(Object.hasOwn(requests[0], "ExternalId"), false);
  assert.equal(requests[1].ExternalId, "external-test");
});

test("should refuse an executor that exposes a platform task role", async (t) => {
  // Arrange
  const f = cloudFixture();
  const requests = [];
  t.mock.method(ECSClient.prototype, "send", async (command) => {
    requests.push(command.constructor.name);
    return {
      taskDefinition: { taskRoleArn: "arn:aws:iam::111111111111:role/unsafe" },
    };
  });
  // Act / Assert
  await assert.rejects(
    f.target.launch(f.env.connection, f.run, f.snapshot),
    /UNSAFE_RUNNER/,
  );
  assert.deepEqual(requests, ["DescribeTaskDefinitionCommand"]);
});

test("should launch one pinned isolated task with a per-run manifest URL", async (t) => {
  // Arrange
  const f = cloudFixture();
  let request, manifest;
  t.mock.method(ECSClient.prototype, "send", async (command) => {
    if (command.constructor.name === "DescribeTaskDefinitionCommand")
      return {
        taskDefinition: {
          containerDefinitions: [
            {
              name: "runner",
              image: `registry/runner@sha256:${"a".repeat(64)}`,
            },
          ],
          requiresCompatibilities: ["FARGATE"],
        },
      };
    request = command.input;
    return { tasks: [{ taskArn: "arn:task:1" }] };
  });
  t.mock.method(S3Client.prototype, "send", async (command) => {
    manifest = JSON.parse(command.input.Body);
    return {};
  });
  f.target.assume = async () => ({
    accessKeyId: "test",
    secretAccessKey: "secret",
    sessionToken: "token",
  });
  // Act
  const result = await f.target.launch(f.env.connection, f.run, f.snapshot);
  // Assert
  assert.equal(result, "arn:task:1");
  assert.equal(request.count, 1);
  assert.equal(request.enableExecuteCommand, false);
  assert.equal(request.overrides.containerOverrides[0].environment.length, 1);
  assert.equal(
    request.overrides.containerOverrides[0].environment[0].name,
    "INFRAI_INPUT_URL",
  );
  assert.deepEqual(request.overrides.containerOverrides[0].command, [
    "node",
    "/runner/dist/deployment-runner-main.js",
  ]);
  assert.equal(
    manifest.stateKey,
    `environments/${f.environmentId}/terraform.tfstate`,
  );
  assert.equal(JSON.stringify(request).includes("secret-do-not-log"), false);
  assert.equal(request.taskDefinition, f.values.DEPLOYMENT_TASK_DEFINITION);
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
