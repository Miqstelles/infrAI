import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { JobsTestRepository } from "../dist/database/jobs-test.repository.js";
import { JobsService } from "../dist/jobs/jobs.service.js";
import { QueueRuntime } from "../dist/jobs/queue-runtime.js";
import { LlmLimiter } from "../dist/jobs/llm-limiter.js";
import { scaffoldHash } from "../dist/codebase/codebase.contracts.js";
import { createServer, createConnection } from "node:net";

assert.equal(
  process.env.AGENT_TEST_DATABASE_URL,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Only the disposable test database is allowed",
);
assert.equal(
  process.env.QUEUE_TEST_REDIS_URL,
  "redis://127.0.0.1:56379",
  "Only the disposable test Redis is allowed",
);

async function until(predicate) {
  const deadline = Date.now() + 15_000;
  while (!(await predicate())) {
    if (Date.now() > deadline)
      throw new Error("Test condition deadline exceeded");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function fixture(t, extra = {}) {
  const config = new ConfigService({
    DATABASE_URL: process.env.AGENT_TEST_DATABASE_URL,
    REDIS_URL: process.env.QUEUE_TEST_REDIS_URL,
    QUEUE_PREFIX: `test-${randomUUID()}`,
    SOURCE_WORKER_CONCURRENCY: "2",
    TERRAFORM_WORKER_ENABLED: "false",
    CODEBASE_WORKER_ENABLED: "false",
    ...extra,
  });
  const db = new JobsTestRepository(config);
  // All tests in this file run sequentially on the URL-guarded disposable DB.
  await db.clearOutbox();
  const target = new JobsService(config, db.outbox);
  const runtimes = [];
  const rowIds = [];
  const cleanups = [];
  t.after(async () => {
    await Promise.all(runtimes.map((runtime) => runtime.stop()));
    for (const name of ["source", "terraform", "codebase", "outbox"])
      await target.queue(name).obliterate({ force: true });
    await target.onModuleDestroy();
    for (const cleanup of cleanups) await cleanup();
    await db.removeOutbox(rowIds);
    await db.disconnect();
  });
  return { config, db, target, runtimes, rowIds, cleanups };
}

test("should roll back a handoff when the delivery transaction fails", async (t) => {
  // GIVEN
  const f = await fixture(t);
  const id = randomUUID();
  // WHEN
  await assert.rejects(f.db.rollbackHandoff(id), /delivery write failed/);
  // THEN
  assert.equal(await f.db.handoff(id), null);
});

test("should fence old codebase messages and deduplicate the same delivery transaction", async (t) => {
  // GIVEN
  const f = await fixture(t);
  const ownerId = randomUUID();
  const { projectId, installationId } = await f.db.seedCodebaseOwner(ownerId);
  f.cleanups.push(() => f.db.removeOwner(ownerId));
  const repository = f.db.codebases;
  const data = {
    installationId,
    repositoryName: "example",
    private: true,
    stack: {
      frontend: "next",
      backend: "none",
      runtime: "none",
      database: "none",
      orm: "none",
      auth: "none",
    },
    files: [],
    contentHash: scaffoldHash([]),
    generationInput: {
      scaffoldHash: null,
      planHash: "a".repeat(64),
      deliveryMode: "INITIAL",
    },
    deliveryMode: "INITIAL",
  };
  const first = await repository.save(ownerId, projectId, data);
  const duplicate = await repository.save(ownerId, projectId, data);
  assert.equal(duplicate.queueJobId, first.queueJobId);
  assert.equal(await f.db.countHandoffs(first.id), 1);
  await assert.rejects(
    repository.save(ownerId, projectId, {
      ...data,
      stack: { ...data.stack, frontend: "react-router" },
    }),
    { status: 409 },
  );
  const claimed = await repository.claimGeneration(first.id, first.queueJobId);
  await repository.failGeneration(first.id, claimed.leaseId, "TEST_RETRY");

  // WHEN: a user regenerates the same artifact while an old message remains.
  const next = await repository.save(ownerId, projectId, data);
  f.rowIds.push(first.queueJobId, next.queueJobId);
  const stale = await repository.claimGeneration(first.id, first.queueJobId);
  await f.target.terminalFailure("codebase", first.id, first.queueJobId);

  // THEN: the old message cannot claim or fail the new generation.
  assert.equal(stale, null);
  assert.notEqual(next.queueJobId, first.queueJobId);
  assert.equal((await f.db.artifact(first.id)).status, "GENERATING");
  assert.equal(
    (await repository.claimGeneration(next.id, next.queueJobId)).queueJobId,
    next.queueJobId,
  );
});

test("should distribute ten deliveries over two replicas with four active jobs", async (t) => {
  // GIVEN: real Redis and PostgreSQL, two replicas with concurrency=2 each.
  const f = await fixture(t);
  let active = 0,
    peak = 0;
  const completed = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const processor = {
    stop() {},
    async process(id) {
      active++;
      peak = Math.max(peak, active);
      await gate;
      completed.push(id);
      active--;
    },
  };
  for (let replica = 0; replica < 2; replica++) {
    const runtime = new QueueRuntime(
      f.target,
      f.config,
      processor,
      processor,
      processor,
      { enabled: false },
    );
    f.runtimes.push(runtime);
    await runtime.start();
  }
  const entities = Array.from({ length: 10 }, () => randomUUID());
  for (const id of entities)
    f.rowIds.push(await f.db.createHandoff("source", id));

  // WHEN: each durable handoff is dispatched twice, with the same Redis job ID.
  await f.target.dispatch();
  for (const id of f.rowIds)
    await f.target
      .queue("source")
      .add(
        "deliver",
        { entityId: entities[f.rowIds.indexOf(id)] },
        { jobId: id },
      );
  await until(() => active === 4);
  assert.equal(completed.length, 0);
  release();
  await until(() => completed.length === 10);

  // THEN: replicas fill four slots, and no submission executes twice.
  assert.equal(peak, 4);
  assert.deepEqual([...completed].sort(), [...entities].sort());
  assert.equal(await f.db.countPending(f.rowIds), 0);
});

test("should retry a transient processor error through Redis without a delivery tick", async (t) => {
  // GIVEN
  const f = await fixture(t);
  let attempts = 0;
  const processor = {
    stop() {},
    async process() {
      attempts++;
      if (attempts === 1) throw new Error("temporary upstream outage");
    },
  };
  const runtime = new QueueRuntime(
    f.target,
    f.config,
    processor,
    processor,
    processor,
    { enabled: false },
  );
  f.runtimes.push(runtime);
  await runtime.start();
  const entityId = randomUUID();
  const id = await f.db.createHandoff("source", entityId);
  f.rowIds.push(id);
  // WHEN
  await f.target
    .queue("source")
    .add(
      "deliver",
      { entityId },
      { jobId: id, attempts: 2, backoff: { type: "fixed", delay: 50 } },
    );
  await until(async () =>
    (await f.target.queue("source").getJob(id))?.isCompleted(),
  );
  // THEN
  assert.equal(attempts, 2);
});

test("should recover an unpublished handoff when the worker starts", async (t) => {
  // GIVEN: no initial Redis publish, simulating a crash after the DB commit.
  const f = await fixture(t);
  const received = [];
  const entityId = randomUUID();
  f.rowIds.push(await f.db.createHandoff("source", entityId));
  const processor = {
    stop() {},
    async process(id) {
      received.push(id);
    },
  };
  const runtime = new QueueRuntime(
    f.target,
    f.config,
    processor,
    processor,
    processor,
    { enabled: false },
  );
  f.runtimes.push(runtime);
  // WHEN
  await runtime.start();
  await until(() => received.length === 1);
  // THEN
  assert.deepEqual(received, [entityId]);
  assert.equal(await f.db.countPending(f.rowIds), 0);
});

test("should fail fast and recover a producer after Redis becomes available", async (t) => {
  // GIVEN: a local TCP proxy is initially unavailable, leaving Redis itself intact.
  const f = await fixture(t);
  const proxy = createServer((socket) => {
    const upstream = createConnection({ host: "127.0.0.1", port: 56379 });
    socket.pipe(upstream).pipe(socket);
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const port = proxy.address().port;
  await new Promise((resolve) => proxy.close(resolve));
  f.config.set("REDIS_URL", `redis://127.0.0.1:${port}`);
  const id = await f.db.createHandoff("source", randomUUID());
  f.rowIds.push(id);
  const started = performance.now();
  await f.target.dispatchAfterCommit(id);
  assert.ok(performance.now() - started < 5000);
  assert.equal(await f.db.countPending([id]), 1);
  await new Promise((resolve) => proxy.listen(port, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => proxy.close(resolve)));

  // WHEN: the same producer service retries the durable handoff after recovery.
  await f.target.dispatchAfterCommit(id);

  // THEN: it recreates its connection, publishes and acknowledges the same job.
  assert.equal(await f.db.countPending([id]), 0);
  assert.equal((await f.target.queue("source").getJob(id)).id, id);
});

test("should share the model concurrency limit across independent API and worker instances", async (t) => {
  // GIVEN
  const f = await fixture(t, { GLM_GLOBAL_CONCURRENCY: "2" });
  const first = new LlmLimiter(f.target, f.config),
    second = new LlmLimiter(f.target, f.config);
  t.after(async () => {
    await first.onModuleDestroy();
    await second.onModuleDestroy();
  });
  let active = 0,
    peak = 0;
  const operation = async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 40));
    active--;
    return "done";
  };
  // WHEN
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      (i % 2 ? first : second).run(AbortSignal.timeout(5000), operation),
    ),
  );
  // THEN
  assert.equal(peak, 2);
  assert.deepEqual(results, Array(6).fill("done"));
});
