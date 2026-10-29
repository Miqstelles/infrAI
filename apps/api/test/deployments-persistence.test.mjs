import "reflect-metadata";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Only the disposable test database is allowed.",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
const pool = new pg.Pool({ connectionString: url });
after(async () => {
  await disconnect();
  await pool.end();
});

async function fixture() {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "Deployment test",
  });
  const project = await r.projects.create(ownerId, {
    name: "Deployment test",
    description: "Disposable deployment lifecycle",
    origin: "GREENFIELD",
  });
  const id = randomUUID();
  const connection = await r.deployments.createConnection(ownerId, project.id, {
    id,
    accountId: "123456789012",
    region: "sa-east-1",
    roleArn: `arn:aws:iam::123456789012:role/infrai-${id}`,
    executionPolicyArn: "arn:aws:iam::123456789012:policy/test",
    externalId: randomUUID(),
    bucket: `infrai-state-123456789012-${id}`,
  });
  await r.deployments.verifyConnection(id);
  const env = await r.deployments.createEnvironment(ownerId, project.id, {
    id: randomUUID(),
    name: "teste",
    connectionId: id,
  });
  const createRun = () =>
    r.deployments.createRun(ownerId, project.id, env.id, {
      id: randomUUID(),
      operation: "DEPLOY",
      snapshot: "test-ciphertext",
      contentHash: "a".repeat(64),
    });
  return { ownerId, project, connection, env, createRun };
}
async function ready(f, run) {
  await r.deployments.finish(run.id, "plan", {
    runId: run.id,
    phase: "plan",
    contentHash: run.contentHash,
    success: true,
    planHash: "b".repeat(64),
    changes: [{ address: "aws_s3_bucket.app", actions: ["create"] }],
    logs: ["Plan saved"],
  });
}

test("should serialize concurrent plans for the same environment", async () => {
  // GIVEN: One empty environment.
  const f = await fixture();
  // WHEN: Two plans are requested concurrently.
  const results = await Promise.allSettled([f.createRun(), f.createRun()]);
  // THEN: Only one active operation is persisted.
  assert.deepEqual(results.map((result) => result.status).sort(), [
    "fulfilled",
    "rejected",
  ]);
  const state = await r.deployments.list(f.ownerId, f.project.id);
  assert.equal(state.environments[0].runs.length, 1);
});

test("should atomically approve exactly once and preserve the snapshot", async () => {
  // GIVEN: A completed plan awaiting approval.
  const f = await fixture(),
    run = await f.createRun();
  await ready(f, run);
  // WHEN: Two approvals race for the same hash.
  const results = await Promise.allSettled([
    r.deployments.approve(f.ownerId, f.project.id, run.id, "b".repeat(64)),
    r.deployments.approve(f.ownerId, f.project.id, run.id, "b".repeat(64)),
  ]);
  // THEN: One approval wins and the environment remains recoverable.
  assert.deepEqual(results.map((result) => result.status).sort(), [
    "fulfilled",
    "rejected",
  ]);
  const saved = await r.deployments.run(f.ownerId, f.project.id, run.id);
  assert.equal(saved.status, "APPLYING");
  assert.equal(saved.approvedBy, f.ownerId);
  assert.equal(saved.environment.lastSnapshot, run.snapshot);
  assert.equal(saved.environment.needsReview, true);
});

test("should refuse expired approval and release it for a new plan", async () => {
  // GIVEN: A plan that has expired in the control database.
  const f = await fixture(),
    run = await f.createRun();
  await ready(f, run);
  await pool.query(
    "UPDATE public.deployment_runs SET plan_expires_at = now() - interval '1 minute' WHERE id = $1",
    [run.id],
  );
  // WHEN: The user attempts approval.
  const approval = r.deployments.approve(
    f.ownerId,
    f.project.id,
    run.id,
    "b".repeat(64),
  );
  // THEN: Approval fails, and planning can replace the expired run.
  await assert.rejects(approval, /expirou/);
  const next = await f.createRun();
  assert.notEqual(next.id, run.id);
  assert.equal(
    (await r.deployments.run(f.ownerId, f.project.id, run.id)).status,
    "EXPIRED",
  );
});

test("should keep other users out of connections, environments and executions", async () => {
  // GIVEN: An owned project and another user ID.
  const f = await fixture(),
    run = await f.createRun(),
    other = randomUUID();
  // WHEN / THEN: Every lookup with the other identity fails.
  await assert.rejects(
    r.deployments.connection(other, f.project.id, f.connection.id),
    /não encontrada/,
  );
  await assert.rejects(
    r.deployments.environment(other, f.project.id, f.env.id),
    /não encontrado/,
  );
  await assert.rejects(
    r.deployments.run(other, f.project.id, run.id),
    /não encontrada/,
  );
  await assert.rejects(
    r.deployments.approve(other, f.project.id, run.id, "b".repeat(64)),
    /Projeto não encontrado/,
  );
});

test("should block project archival until a successful destruction completes", async () => {
  // GIVEN: An environment whose approved deployment completed.
  const f = await fixture(),
    run = await f.createRun();
  await ready(f, run);
  await r.deployments.approve(f.ownerId, f.project.id, run.id, "b".repeat(64));
  await r.deployments.finish(run.id, "apply", {
    runId: run.id,
    phase: "apply",
    contentHash: run.contentHash,
    success: true,
    planHash: "b".repeat(64),
    changes: [],
    logs: ["Applied"],
  });
  await assert.rejects(
    r.projects.remove(f.ownerId, f.project.id),
    /Destrua os recursos/,
  );
  const destroy = await r.deployments.createRun(
    f.ownerId,
    f.project.id,
    f.env.id,
    {
      id: randomUUID(),
      operation: "DESTROY",
      snapshot: "test-ciphertext",
      contentHash: "a".repeat(64),
    },
  );
  await ready(f, destroy);
  await r.deployments.approve(
    f.ownerId,
    f.project.id,
    destroy.id,
    "b".repeat(64),
  );
  // WHEN: Destruction completes successfully.
  await r.deployments.finish(destroy.id, "apply", {
    runId: destroy.id,
    phase: "apply",
    contentHash: destroy.contentHash,
    success: true,
    planHash: "b".repeat(64),
    changes: [],
    logs: ["Destroyed"],
  });
  // THEN: Archival is available again without deleting the history.
  assert.deepEqual(await r.projects.remove(f.ownerId, f.project.id), {
    id: f.project.id,
    deleted: true,
  });
});

test("should reject reports for another run without unlocking the environment", async () => {
  // GIVEN: An active plan.
  const f = await fixture(),
    run = await f.createRun();
  // WHEN: A mismatched report arrives.
  const completion = r.deployments.finish(run.id, "plan", {
    runId: randomUUID(),
    phase: "plan",
    contentHash: run.contentHash,
    success: true,
    planHash: "b".repeat(64),
    changes: [],
    logs: [],
  });
  // THEN: The report is rejected and the active run remains unchanged.
  await assert.rejects(completion, /INVALID_RUN_REPORT/);
  assert.equal(
    (await r.deployments.run(f.ownerId, f.project.id, run.id)).status,
    "PLANNING",
  );
});
