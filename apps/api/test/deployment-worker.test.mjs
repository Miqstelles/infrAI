import "reflect-metadata";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DeploymentWorker,
  spawnDeploymentRunner,
} from "../dist/deployments/deployment.worker.js";
import {
  sealSnapshot,
  snapshotHash,
} from "../dist/deployments/deployment.contracts.js";
import { RunnerInputError } from "../dist/deployments/deployment-runner-protocol.js";

const key = Buffer.alloc(32, 9);
function fixture() {
  const id = randomUUID(),
    environmentId = randomUUID(),
    queueJobId = randomUUID(),
    executionId = randomUUID();
  const snapshot = {
    files: [
      { path: "infra/terraform/main.tf", content: "reviewed" },
      { path: "infra/terraform/.terraform.lock.hcl", content: "lock" },
    ],
    variables: { aws_region: "sa-east-1", password: "test-secret" },
    artifactId: randomUUID(),
    sourceKind: "terraform",
  };
  const execution = {
    id,
    environmentId,
    queueJobId,
    executionId,
    phase: "apply",
    operation: "DEPLOY",
    snapshot: sealSnapshot(snapshot, key, environmentId),
    contentHash: snapshotHash(snapshot),
    planHash: "a".repeat(64),
    environment: { connection: { id: randomUUID() } },
  };
  const report = {
    runId: id,
    phase: "apply",
    contentHash: execution.contentHash,
    planHash: execution.planHash,
    success: true,
    changes: [],
    logs: ["Done"],
  };
  const mockRepository = {
    claimExecution: mock.fn(async () => execution),
    heartbeat: mock.fn(async () => ({ count: 1 })),
    stopped: mock.fn(async () => {}),
    finish: mock.fn(async () => {}),
    markRecovery: mock.fn(async () => {}),
  };
  const mockCloud = {
    settings: () => ({ key }),
    prepare: mock.fn(
      async () => "https://bucket.s3.sa-east-1.amazonaws.com/run",
    ),
    inspect: mock.fn(async () => ({ report, progress: null })),
  };
  const target = new DeploymentWorker(mockRepository, mockCloud);
  target.run = mock.fn(async () => 0);
  return {
    id,
    environmentId,
    queueJobId,
    executionId,
    execution,
    report,
    mockRepository,
    mockCloud,
    target,
  };
}

test("should execute a claimed snapshot once and persist its final report", async () => {
  // Arrange
  const f = fixture();
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.deepEqual(f.mockRepository.claimExecution.mock.calls[0].arguments, [
    f.id,
    f.queueJobId,
  ]);
  assert.equal(f.target.run.mock.callCount(), 1);
  assert.deepEqual(f.mockRepository.stopped.mock.calls[0].arguments, [
    f.id,
    f.executionId,
  ]);
  assert.deepEqual(f.mockRepository.finish.mock.calls[0].arguments, [
    f.id,
    "apply",
    f.report,
    key,
  ]);
  assert.equal(f.mockRepository.markRecovery.mock.callCount(), 0);
});

test("should skip a replay that cannot claim a fresh execution", async () => {
  // Arrange
  const f = fixture();
  f.mockRepository.claimExecution = async () => null;
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.target.run.mock.callCount(), 0);
  assert.equal(f.mockCloud.prepare.mock.callCount(), 0);
});

test("should fail safely if federation fails before starting Terraform", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.prepare = async () => {
    throw new Error("AccessDenied");
  };
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.target.run.mock.callCount(), 0);
  assert.equal(f.mockRepository.stopped.mock.callCount(), 1);
  const report = f.mockRepository.finish.mock.calls[0].arguments[2];
  assert.equal(report.success, false);
  assert.equal(report.errorCode, "RUNNER_FAILED");
  assert.equal(JSON.stringify(report).includes("test-secret"), false);
});

test("should keep an uncertain child execution locked instead of retrying apply", async () => {
  // Arrange
  const f = fixture();
  f.target.run = mock.fn(async () => {
    throw new Error("connection lost");
  });
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.target.run.mock.callCount(), 1);
  assert.deepEqual(f.mockRepository.markRecovery.mock.calls[0].arguments, [
    f.id,
    "apply",
  ]);
  assert.equal(f.mockRepository.finish.mock.callCount(), 0);
});

test("should persist a confirmed pre-execution input failure instead of REPORT_UNAVAILABLE", async () => {
  // Arrange
  const f = fixture();
  f.target.run = mock.fn(async () => {
    throw new RunnerInputError("RUNNER_INPUT_INVALID", "credentials");
  });
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.mockRepository.stopped.mock.callCount(), 1);
  assert.equal(f.mockRepository.markRecovery.mock.callCount(), 0);
  const report = f.mockRepository.finish.mock.calls[0].arguments[2];
  assert.equal(report.errorCode, "RUNNER_INPUT_INVALID");
  assert.equal(report.success, false);
  assert.equal(JSON.stringify(report).includes("test-secret"), false);
});

test("should receive a safe startup failure from the real isolated runner entrypoint", async () => {
  // Arrange: plain HTTP is rejected before any fetch, AWS call or Terraform.
  const controller = new AbortController();
  // Act and Assert
  await assert.rejects(
    spawnDeploymentRunner("http://invalid-input.example/", controller.signal),
    (error) =>
      error instanceof RunnerInputError &&
      error.code === "RUNNER_INPUT_INVALID" &&
      error.field === "url",
  );
});

test("should retain a stopped marker when report retrieval fails", async () => {
  // Arrange
  const f = fixture();
  f.mockCloud.inspect = async () => {
    throw new Error("S3 unavailable");
  };
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.mockRepository.stopped.mock.callCount(), 1);
  assert.equal(f.mockRepository.finish.mock.callCount(), 0);
  assert.equal(f.target.run.mock.callCount(), 1);
});

test("should refuse a corrupted snapshot before obtaining AWS credentials", async () => {
  // Arrange
  const f = fixture();
  f.execution.contentHash = "b".repeat(64);
  // Act
  await f.target.process(f.id, f.queueJobId);
  // Assert
  assert.equal(f.mockCloud.prepare.mock.callCount(), 0);
  assert.equal(f.target.run.mock.callCount(), 0);
  assert.equal(
    f.mockRepository.finish.mock.calls[0].arguments[2].success,
    false,
  );
});

test("should start its child without API, database, signing or ambient AWS secrets", async () => {
  // Arrange
  const directory = await mkdtemp(join(tmpdir(), "infrai-child-env-"));
  const entry = join(directory, "inspect.mjs"),
    output = join(directory, "env.json");
  const names = [
    "DATABASE_URL",
    "GITHUB_APP_PRIVATE_KEY_BASE64",
    "DEPLOYMENT_OIDC_PRIVATE_KEY_BASE64",
    "AWS_ACCESS_KEY_ID",
    "AWS_PROFILE",
  ];
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = "never-inherit";
  await writeFile(
    entry,
    'import {writeFileSync} from "node:fs";writeFileSync(process.env.INFRAI_INPUT_URL,JSON.stringify(Object.keys(process.env)));',
  );
  try {
    // Act
    const exitCode = await spawnDeploymentRunner(
      output,
      new AbortController().signal,
      entry,
    );
    // Assert
    const keys = JSON.parse(await readFile(output, "utf8"));
    assert.equal(exitCode, 0);
    assert.deepEqual(
      names.filter((name) => keys.includes(name)),
      [],
    );
    assert.equal(keys.includes("INFRAI_INPUT_URL"), true);
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("should terminate the isolated process group when the worker is stopped", async () => {
  // Arrange
  const directory = await mkdtemp(join(tmpdir(), "infrai-child-abort-"));
  const entry = join(directory, "wait.mjs");
  await writeFile(entry, "setInterval(()=>{},1000);");
  const controller = new AbortController();
  try {
    // Act
    const running = spawnDeploymentRunner("unused", controller.signal, entry);
    controller.abort();
    const code = await running;
    // Assert
    assert.equal(code, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
