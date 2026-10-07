import "reflect-metadata";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";
import { SourceService } from "../dist/source/source.service.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Only disposable test data is allowed.",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
after(disconnect);
const fixtures = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) {
    const job = await r.source.ownedJob(f.ownerId, f.project.id);
    if (job) await r.source.cancel(f.ownerId, f.project.id, job.id);
  }
});
const sha = "a".repeat(40);
const code =
  'import { getFirestore } from "firebase/firestore";\n' +
  Array.from({ length: 250 }, (_, i) => `export const value${i} = ${i};`).join(
    "\n",
  );
const path = "src/app/(dashboard)/clientes/[id]/page.tsx";
async function fixture() {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "Async test",
  });
  const project = await r.projects.create(ownerId, {
    name: "Queue test",
    description: "Isolated test",
    origin: "EXISTING_CODEBASE",
  });
  const externalId = BigInt(`0x${ownerId.replaceAll("-", "").slice(0, 12)}`);
  const installation = await r.github.seedCreateGitHubInstallation({
    data: {
      ownerId,
      githubInstallationId: externalId,
      accountId: externalId,
      accountLogin: "test",
      accountType: "USER",
      repositorySelection: "SELECTED",
      permissions: { contents: "read" },
      installedAt: new Date(),
    },
  });
  await r.github.connectRepository(
    project.id,
    installation.id,
    String(externalId),
    {
      owner: { login: "test" },
      name: "repo",
      full_name: "test/repo",
      default_branch: "main",
      private: true,
      archived: false,
    },
  );
  const calls = [];
  let currentCommit = sha;
  const source = new SourceService(
    r.github,
    {
      repositoryClient: async () => async (request) => {
        calls.push(request);
        if (request === "") return { id: Number(externalId) };
        if (request === "/commits/main")
          return { sha: currentCommit, commit: { tree: { sha } } };
        if (request.startsWith("/git/trees/"))
          return {
            truncated: false,
            tree: [
              {
                path,
                sha,
                size: Buffer.byteLength(code),
                mode: "100644",
                type: "blob",
              },
              {
                path: ".env",
                sha: "b".repeat(40),
                size: 40,
                mode: "100644",
                type: "blob",
              },
            ],
          };
        assert.equal(request, `/git/blobs/${sha}`);
        return {
          encoding: "base64",
          size: Buffer.byteLength(code),
          content: Buffer.from(code).toString("base64"),
        };
      },
    },
    r.source,
  );
  const result = {
    claim: async () => {
      const delivery = await r.source.ownedJob(ownerId, project.id);
      return r.source.claim(delivery.id, delivery.queueJobId);
    },
    ownerId,
    project,
    source,
    calls,
    setCommit: (value) => {
      currentCommit = value;
    },
  };
  fixtures.push(result);
  return result;
}
async function complete(f) {
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  await f.source.process(job, new AbortController().signal);
  return job;
}

test("should deduplicate simultaneous submissions into one durable Redis handoff", async () => {
  // GIVEN
  const f = await fixture();
  // WHEN
  const jobs = await Promise.all([
    f.source.inspect(f.ownerId, f.project.id),
    f.source.inspect(f.ownerId, f.project.id),
  ]);
  // THEN
  assert.equal(jobs[0].id, jobs[1].id);
  const claimed = await f.claim();
  assert.equal(claimed.id, jobs[0].id);
  assert.match(claimed.queueJobId, /^[a-f0-9-]{36}$/);
  assert.equal(f.calls.length, 0);
});
test("should persist full filtered files, progress and compact evidence", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  // WHEN
  await f.source.process(job, new AbortController().signal);
  // THEN
  const status = await f.source.status(f.ownerId, f.project.id);
  assert.equal(status.status, "CONCLUIDA");
  assert.equal(status.processedFiles, 1);
  assert.equal(status.totalFiles, 1);
  const snapshot = await r.source.latest(f.ownerId, f.project.id);
  assert.deepEqual(snapshot.inspectionReport.coverage, {
    treeFiles: 2,
    eligibleFiles: 1,
    indexedFiles: 1,
    excludedFiles: 1,
    deferredFiles: 0,
    unreadableFiles: 0,
    completeEligible: true,
  });
  assert.equal(snapshot.inspectionReport.signals.firebase.count, 1);
  assert.equal((await r.source.files(job.id))[0].content, code);
});
test("should search contents and return subsequent file pages with exact commit", async () => {
  // GIVEN
  const f = await fixture();
  const job = await complete(f);
  // WHEN
  const hits = await r.source.search(
    f.ownerId,
    f.project.id,
    "getFirestore",
    0,
    job.id,
  );
  const first = await r.source.read(f.ownerId, f.project.id, path, 0, job.id);
  const second = await r.source.read(
    f.ownerId,
    f.project.id,
    path,
    first.nextOffset,
    job.id,
  );
  // THEN
  assert.equal(hits.total, 1);
  assert.equal(hits.files[0].path, path);
  assert.equal(first.commitSha, sha);
  assert.equal(first.content + second.content, code);
  assert.equal(second.nextOffset, null);
});
test("should deny cross-owner status, search and file access", async () => {
  // GIVEN
  const f = await fixture();
  const job = await complete(f);
  const outsider = randomUUID();
  // WHEN / THEN
  await assert.rejects(
    f.source.status(outsider, f.project.id, job.id),
    (e) => e.getStatus() === 404,
  );
  await assert.rejects(
    r.source.search(outsider, f.project.id, "", 0, job.id),
    (e) => e.getStatus() === 404,
  );
  await assert.rejects(
    r.source.read(outsider, f.project.id, path, 0, job.id),
    (e) => e.getStatus() === 404,
  );
});
test("should resume a lost lease without fetching persisted blobs or changing commit", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const first = await f.claim();
  await r.source.checkpoint(
    first.id,
    first.leaseId,
    sha,
    {
      entries: [{ path, sha, size: code.length, type: "blob", mode: "100644" }],
      treeFiles: 1,
      eligibleFiles: 1,
      excludedFiles: 0,
      deferredFiles: 0,
      hasExistingTerraform: false,
    },
    1,
  );
  await r.source.storeFile(first.id, first.leaseId, {
    path,
    sha,
    content: code,
    sizeBytes: code.length,
    skipped: false,
    reason: null,
  });
  await r.source.seedUpdateInspection({
    where: { id: first.id },
    data: { lockedUntil: new Date(0) },
  });
  // WHEN
  const resumed = await f.claim();
  await f.source.process(resumed, new AbortController().signal);
  // THEN
  assert.notEqual(resumed.leaseId, first.leaseId);
  assert.equal(resumed.attempts, 2);
  assert.deepEqual(f.calls, [""]);
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).status,
    "CONCLUIDA",
  );
  await assert.rejects(
    r.source.checkpoint(first.id, first.leaseId, sha, {}, 0),
    /LEASE_LOST/,
  );
});
test("should prevent cancelled workers from persisting more files", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  // WHEN
  await r.source.cancel(f.ownerId, f.project.id, job.id);
  // THEN
  await assert.rejects(
    r.source.checkpoint(job.id, job.leaseId, sha, {}, 1),
    /LEASE_LOST/,
  );
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).errorCode,
    "CANCELLED",
  );
});
test("should stop access to indexed code after project deletion", async () => {
  // GIVEN
  const f = await fixture();
  const job = await complete(f);
  // WHEN
  await r.projects.remove(f.ownerId, f.project.id);
  // THEN
  await assert.rejects(
    r.source.read(f.ownerId, f.project.id, path, 0, job.id),
    (e) => e.getStatus() === 404,
  );
});
test("should persist an exhausted delivery without leaving the project stuck", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  await r.source.seedUpdateInspection({
    where: { id: job.id },
    data: { attempts: 3, lockedUntil: new Date(0) },
  });
  // WHEN
  await r.source.fail(job.id, job.leaseId, "QUEUE_RETRY_EXHAUSTED", false);
  const next = await f.claim();
  // THEN
  assert.equal(next, null);
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).status,
    "FALHOU",
  );
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).errorCode,
    "QUEUE_RETRY_EXHAUSTED",
  );
});

test("should return the last job snapshot even when a prior commit is reindexed", async () => {
  // GIVEN: A -> B -> A must not return B merely because its snapshot was created later.
  const f = await fixture();
  await complete(f);
  const first = await r.source.latest(f.ownerId, f.project.id);
  f.setCommit("b".repeat(40));
  await complete(f);
  f.setCommit(sha);
  // WHEN
  await complete(f);
  // THEN
  const latest = await r.source.latest(f.ownerId, f.project.id);
  assert.equal(latest.id, first.id);
  assert.equal(latest.commitSha, sha);
  const context = await r.projects.context(f.ownerId, f.project.id);
  assert.equal(context.sourceSnapshots[0].commitSha, sha);
});

test("should treat search wildcards as literal text", async () => {
  // GIVEN
  const f = await fixture();
  const job = await complete(f);
  // WHEN
  const result = await r.source.search(f.ownerId, f.project.id, "%", 0, job.id);
  // THEN
  assert.equal(result.total, 0);
});

test("should allow repeated indexing beyond the former daily quota", async () => {
  // GIVEN
  const f = await fixture();
  for (let i = 0; i < 10; i++) {
    const job = await f.source.inspect(f.ownerId, f.project.id);
    await r.source.cancel(f.ownerId, f.project.id, job.id);
  }
  // WHEN
  const next = await f.source.inspect(f.ownerId, f.project.id);
  // THEN
  assert.equal(next.status, "PENDENTE");
  await r.source.cancel(f.ownerId, f.project.id, next.id);
});

const batchFile = (filePath) => ({
  path: filePath,
  sha,
  content: code,
  sizeBytes: Buffer.byteLength(code),
  skipped: false,
  reason: null,
});

test("should persist a batch and count only new paths under concurrent duplicate writes", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  const files = [batchFile("src/one.ts"), batchFile("src/two.ts")];
  await r.source.checkpoint(job.id, job.leaseId, sha, {}, 2);

  // WHEN
  await Promise.all([
    r.source.storeFiles(job.id, job.leaseId, [...files, files[0]]),
    r.source.storeFiles(job.id, job.leaseId, files),
  ]);

  // THEN
  const stored = await r.source.files(job.id);
  assert.deepEqual(
    stored.map((file) => file.path),
    ["src/one.ts", "src/two.ts"],
  );
  assert.deepEqual(
    stored.map((file) => file.content),
    [code, code],
  );
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).processedFiles,
    2,
  );
});

test("should roll back all files and progress when one batch entry is invalid", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  const before = await r.source.ownedJob(f.ownerId, f.project.id, job.id);

  // WHEN
  await assert.rejects(
    r.source.storeFiles(job.id, job.leaseId, [
      batchFile("src/valid.ts"),
      batchFile("x".repeat(1025)),
    ]),
    (error) => error.code === "P2000",
  );

  // THEN
  const after = await r.source.ownedJob(f.ownerId, f.project.id, job.id);
  assert.deepEqual(await r.source.files(job.id), []);
  assert.equal(after.processedFiles, 0);
  assert.equal(after.lockedUntil.getTime(), before.lockedUntil.getTime());
});

test("should fence every file in a batch after a lease is reclaimed", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  await r.source.seedUpdateInspection({
    where: { id: job.id },
    data: { lockedUntil: new Date(0) },
  });
  const reclaimed = await f.claim();

  // WHEN
  await assert.rejects(
    r.source.storeFiles(job.id, job.leaseId, [
      batchFile("src/one.ts"),
      batchFile("src/two.ts"),
    ]),
    /INSPECTION_LEASE_LOST/,
  );

  // THEN
  assert.notEqual(reclaimed.leaseId, job.leaseId);
  assert.deepEqual(await r.source.files(job.id), []);
  assert.equal(
    (await f.source.status(f.ownerId, f.project.id)).processedFiles,
    0,
  );
});

test("should fence the full downloaded batch after cancellation", async () => {
  // GIVEN
  const f = await fixture();
  await f.source.inspect(f.ownerId, f.project.id);
  const job = await f.claim();
  await r.source.cancel(f.ownerId, f.project.id, job.id);

  // WHEN
  await assert.rejects(
    r.source.storeFiles(job.id, job.leaseId, [
      batchFile("src/one.ts"),
      batchFile("src/two.ts"),
    ]),
    /INSPECTION_LEASE_LOST/,
  );

  // THEN
  assert.deepEqual(await r.source.files(job.id), []);
  const status = await f.source.status(f.ownerId, f.project.id);
  assert.equal(status.processedFiles, 0);
  assert.equal(status.errorCode, "CANCELLED");
});
