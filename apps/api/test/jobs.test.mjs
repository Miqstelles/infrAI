import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { OutboxRepository } from "../dist/jobs/outbox.repository.js";
import { JobsService } from "../dist/jobs/jobs.service.js";
import { validateEnvironment } from "../dist/config/environment.js";
import { TerraformWorker } from "../dist/terraform/terraform.worker.js";
import { CodebaseWorker } from "../dist/codebase/codebase.worker.js";
import { scaffoldHash } from "../dist/codebase/codebase.contracts.js";
import { BUNDLE_VERSION, planHash } from "../dist/codebase/terraform-bundle.js";

test("should replay the same Redis job ID when acknowledgement fails", async (t) => {
  // Arrange
  const row = { id: randomUUID(), queue: "source", entityId: randomUUID() };
  const mockDb = {
    queueOutbox: {
      findMany: t.mock.fn(async () => [row]),
      updateMany: t.mock.fn(async () => {
        throw new Error("database unavailable");
      }),
    },
  };
  const target = new JobsService(
    new ConfigService({}),
    new OutboxRepository(mockDb),
  );
  const mockQueue = { add: t.mock.fn(async () => {}) };
  target.queue = () => mockQueue;

  // Act
  await assert.rejects(target.dispatch(row.id), /database unavailable/);
  mockDb.queueOutbox.updateMany = t.mock.fn(async () => ({ count: 1 }));
  await target.dispatch(row.id);

  // Assert
  assert.deepEqual(
    mockQueue.add.mock.calls.map((call) => call.arguments),
    [
      ["deliver", { entityId: row.entityId }, { jobId: row.id }],
      ["deliver", { entityId: row.entityId }, { jobId: row.id }],
    ],
  );
  assert.deepEqual(
    mockDb.queueOutbox.findMany.mock.calls[0].arguments[0].where,
    { dispatchedAt: null, id: row.id },
  );
});

test("should retain an unacknowledged handoff when Redis is unavailable", async (t) => {
  // Arrange
  const mockDb = {
    queueOutbox: {
      findMany: async () => [
        { id: "job", queue: "source", entityId: "entity" },
      ],
      updateMany: t.mock.fn(),
    },
  };
  const target = new JobsService(
    new ConfigService({}),
    new OutboxRepository(mockDb),
  );
  target.queue = () => ({
    add: async () => {
      throw new Error("Redis unavailable");
    },
  });
  // Act
  await target.dispatchAfterCommit("job");
  // Assert
  assert.equal(mockDb.queueOutbox.updateMany.mock.callCount(), 0);
});

test("should persist terminal queue failures only for the current delivery revision", async (t) => {
  // Arrange
  const mockDb = {
    codebaseArtifact: { updateMany: t.mock.fn(async () => ({ count: 0 })) },
  };
  const target = new JobsService(
    new ConfigService({}),
    new OutboxRepository(mockDb),
  );
  // Act
  await target.terminalFailure("codebase", "artifact", "old-revision");
  // Assert
  assert.deepEqual(
    mockDb.codebaseArtifact.updateMany.mock.calls[0].arguments[0].where,
    { id: "artifact", queueJobId: "old-revision", status: "GENERATING" },
  );
});

test("should reject invalid Redis URLs, concurrency and prefixes before starting", () => {
  // Arrange / Act / Assert
  for (const environment of [
    { REDIS_URL: "https://example.com" },
    { REDIS_URL: "redis://localhost/not-a-db" },
    { SOURCE_WORKER_CONCURRENCY: "0" },
    { CODEBASE_WORKER_CONCURRENCY: "1.5" },
    { GLM_GLOBAL_CONCURRENCY: "NaN" },
    { QUEUE_PREFIX: "invalid:prefix" },
    { TERRAFORM_WORKER_ENABLED: "yes" },
    { NODE_ENV: "production" },
  ])
    assert.throws(() => validateEnvironment(environment));
  assert.equal(
    validateEnvironment({
      REDIS_URL: "rediss://user:password@example.com:6380/2",
      CODEBASE_WORKER_CONCURRENCY: "3",
    }).CODEBASE_WORKER_CONCURRENCY,
    "3",
  );
});

test("should ignore a stale queued generation without invoking the model", async (t) => {
  // Arrange
  const mockRepository = { claimGeneration: t.mock.fn(async () => null) };
  const mockGenerator = { generate: t.mock.fn() };
  const target = new TerraformWorker(
    mockRepository,
    {},
    {},
    mockGenerator,
    {},
    {},
  );
  // Act
  await target.process("artifact", {
    queueJobId: "superseded",
    lastAttempt: false,
  });
  // Assert
  assert.deepEqual(mockRepository.claimGeneration.mock.calls[0].arguments, [
    "artifact",
    "superseded",
  ]);
  assert.equal(mockGenerator.generate.mock.callCount(), 0);
});

test("should checkpoint an asynchronously generated scaffold before validating its bundle", async (t) => {
  // Arrange
  const ownerId = randomUUID(),
    projectId = randomUUID(),
    recommendationId = randomUUID(),
    alternativeId = randomUUID();
  const plan = {
    kind: "template",
    architecture: {
      provider: "aws",
      services: [
        { slug: "amazon-cloudwatch", quantity: 1, justification: "logs" },
      ],
    },
    unpriced: true,
  };
  const files = [
    { path: "package.json", content: "{}" },
    { path: "README.md", content: "test" },
  ];
  const stages = [];
  const job = {
    id: randomUUID(),
    leaseId: randomUUID(),
    projectId,
    repositoryName: "example",
    files: [],
    stack: {
      frontend: "next",
      backend: "none",
      runtime: "none",
      database: "none",
      orm: "none",
      auth: "none",
    },
    project: { ownerId, archivedAt: null },
    installation: { ownerId, status: "ACTIVE" },
    generationInput: {
      version: BUNDLE_VERSION,
      ownerId,
      projectId,
      recommendationId,
      alternativeId,
      plan,
      planHash: planHash(recommendationId, alternativeId, plan),
      scaffoldHash: null,
      summary: "test",
      assumptions: [],
      deliveryMode: "INITIAL",
    },
  };
  const mockRepository = {
    claimGeneration: async () => job,
    generationStage: async (_id, _lease, stage) => stages.push(stage),
    storeScaffold: t.mock.fn(async () => {}),
    failGeneration: t.mock.fn(async () => {}),
    finishGeneration: t.mock.fn(),
  };
  const mockScaffold = {
    generate: t.mock.fn(async () => ({
      files,
      contentHash: scaffoldHash(files),
    })),
  };
  const target = new CodebaseWorker(
    mockRepository,
    { alternative: async () => ({}) },
    {},
    {
      validate: async () => {
        throw new Error("validation unavailable");
      },
    },
    {},
    mockScaffold,
  );
  // Act
  await assert.rejects(
    target.process(job.id, { queueJobId: "revision", lastAttempt: true }),
  );
  // Assert
  assert.deepEqual(stages, ["SCAFFOLD", "VALIDATING"]);
  assert.deepEqual(mockScaffold.generate.mock.calls[0].arguments, [
    "example",
    job.stack,
  ]);
  assert.equal(
    mockRepository.storeScaffold.mock.calls[0].arguments[3].scaffoldHash,
    scaffoldHash(files),
  );
  assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
});
