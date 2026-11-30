import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import {
  SourceService,
  InspectionError,
} from "../dist/source/source.service.js";
import { SourceWorker } from "../dist/source/source.worker.js";
import {
  eligibleSource,
  sanitizeSource,
} from "../dist/source/source-policy.js";
import { TerraformController } from "../dist/terraform/terraform.controller.js";
import { AgentTools } from "../dist/agent/agent.tools.js";

for (const path of [
  "src/app/(admin)/clientes/[id]/page.tsx",
  "src/services/firebase.ts",
  "src/hooks/use-client.ts",
  ".github/workflows/build.yml",
  "src/test/app.controller.ts",
  "index.html",
  "styles.css",
  "README.md",
]) {
  test(`should index application context in ${path}`, () => {
    assert.equal(
      eligibleSource({ path, type: "blob", mode: "100644", size: 6000 }),
      true,
    );
  });
}
for (const path of [
  "node_modules/x/index.ts",
  "production.tfvars",
  "terraform.tfstate.backup",
  "package-lock.json",
  "pnpm-lock.yaml",
  "key.pem",
  "src/.env",
  "src/../foo.ts",
  "src/credentials.json",
  "assets/bundle.min.css",
  "assets/hero.webp",
]) {
  test(`should exclude unsafe or generated context ${path}`, () => {
    assert.equal(
      eligibleSource({ path, type: "blob", mode: "100644", size: 500 }),
      false,
    );
  });
}
test("should preserve the full filtered manifest beyond 900 bytes", () => {
  const dependencies = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [`module-${i}`, "latest"]),
  );
  const result = sanitizeSource(
    "package.json",
    JSON.stringify({ dependencies }),
  );
  assert.equal(JSON.parse(result).dependencies.length, 200);
  assert.ok(result.length > 900);
});
test("should enqueue without calling GitHub and return HTTP 202 metadata", async (t) => {
  // Arrange
  const mockApi = { repositoryClient: t.mock.fn() };
  const mockRepository = {
    enqueue: t.mock.fn(async () => ({
      id: "job",
      status: "PENDENTE",
      totalFiles: 0,
      processedFiles: 0,
    })),
  };
  const target = new SourceService({}, mockApi, mockRepository);
  // Act
  const result = await target.inspect("owner", "project");
  // Assert
  assert.equal(result.id, "job");
  assert.equal(result.status, "PENDENTE");
  assert.deepEqual(mockRepository.enqueue.mock.calls[0].arguments, [
    "owner",
    "project",
  ]);
  assert.equal(mockApi.repositoryClient.mock.callCount(), 0);
  assert.equal(
    Reflect.getMetadata("__httpCode__", TerraformController.prototype.inspect),
    202,
  );
});
test("should retry transient worker errors without exposing exception secrets", async (t) => {
  // Arrange
  const mockRepository = {
    claim: async () => ({ id: "job", leaseId: "lease", attempts: 1 }),
    fail: t.mock.fn(),
  };
  const target = new SourceWorker(
    mockRepository,
    {
      process: async () => {
        throw new Error("PRIVATE_TOKEN");
      },
    },
    new ConfigService({}),
  );
  // Act
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: false }),
  );
  // Assert
  assert.deepEqual(mockRepository.fail.mock.calls[0].arguments, [
    "job",
    "lease",
    "INSPECTION_INTERRUPTED",
    true,
  ]);
});
test("should stop retries for a changed connection", async (t) => {
  const mockRepository = {
    claim: async () => ({ id: "job", leaseId: "lease", attempts: 1 }),
    fail: t.mock.fn(),
  };
  const target = new SourceWorker(
    mockRepository,
    {
      process: async () => {
        throw new InspectionError("CONNECTION_CHANGED");
      },
    },
    new ConfigService({}),
  );
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: false }),
  );
  assert.deepEqual(mockRepository.fail.mock.calls[0].arguments, [
    "job",
    "lease",
    "CONNECTION_CHANGED",
    false,
  ]);
});
test("should keep code tools scoped to the authenticated owner and pinned inspection", async (t) => {
  const id = "f56ec8cc-bdf8-4ce3-8348-dd40252e5eea";
  const mockSource = { read: t.mock.fn(async () => ({ content: "filtered" })) };
  const target = new AgentTools({}, {}, mockSource);
  const result = await target.execute(
    "ler_arquivo",
    { inspectionId: id, path: "src/app/page.tsx", offset: 4000 },
    "owner",
    "project",
    new AbortController().signal,
  );
  assert.deepEqual(result, { content: "filtered" });
  assert.deepEqual(mockSource.read.mock.calls[0].arguments, [
    "owner",
    "project",
    "src/app/page.tsx",
    4000,
    id,
  ]);
});

function processingFixture(t, count = 21, existingCount = 0) {
  const code = 'export const provider = "postgres";';
  const entries = Array.from({ length: count }, (_, index) => ({
    path: `src/file-${index}.ts`,
    sha: index.toString(16).padStart(40, "0"),
    size: Buffer.byteLength(code),
    mode: "100644",
    type: "blob",
  }));
  const toFile = (entry) => ({
    path: entry.path,
    sha: entry.sha,
    content: code,
    sizeBytes: Buffer.byteLength(code),
    skipped: false,
    reason: null,
  });
  const stored = entries.slice(0, existingCount).map(toFile);
  const connection = {
    id: "connection",
    githubRepositoryId: "42",
    fullName: "test/repo",
    defaultBranch: "main",
    ownerLogin: "test",
    name: "repo",
    installation: { githubInstallationId: "7" },
  };
  const job = {
    id: "job",
    leaseId: "lease",
    projectId: "project",
    project: { ownerId: "owner" },
    repositoryConnectionId: "connection",
    repositoryId: "42",
    repository: "test/repo",
    branch: "main",
    commitSha: "a".repeat(40),
    expiresAt: new Date("2026-10-10"),
    manifest: {
      entries,
      treeFiles: count,
      eligibleFiles: count,
      excludedFiles: 0,
      deferredFiles: 0,
      hasExistingTerraform: false,
    },
  };
  let active = 0;
  let peak = 0;
  const mockRequest = t.mock.fn(async (path) => {
    if (path === "") return { id: 42 };
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return {
      encoding: "base64",
      content: Buffer.from(code).toString("base64"),
      size: Buffer.byteLength(code),
    };
  });
  const mockGitHub = {
    connectedProject: t.mock.fn(async () => connection),
  };
  const mockRepository = {
    files: t.mock.fn(async () => stored.slice()),
    storeFiles: t.mock.fn(async (_id, _lease, files) => stored.push(...files)),
    finish: t.mock.fn(async (_id, _lease, data) => data),
  };
  const target = new SourceService(
    mockGitHub,
    { repositoryClient: async () => mockRequest },
    mockRepository,
  );
  return {
    target,
    job,
    entries,
    mockRequest,
    mockGitHub,
    mockRepository,
    code,
    getActive: () => active,
    getPeak: () => peak,
  };
}

test("should fetch four blobs concurrently and resume in bounded persisted batches", async (t) => {
  // Arrange
  const f = processingFixture(t, 22, 1);

  // Act
  const result = await f.target.process(f.job, new AbortController().signal);

  // Assert
  assert.equal(f.getPeak(), 4);
  assert.equal(f.getActive(), 0);
  assert.deepEqual(
    f.mockRepository.storeFiles.mock.calls.map(({ arguments: args }) => [
      args[0],
      args[1],
      args[2].length,
    ]),
    [
      ["job", "lease", 20],
      ["job", "lease", 1],
    ],
  );
  assert.deepEqual(
    f.mockRequest.mock.calls.map(({ arguments: args }) => args[0]),
    ["", ...f.entries.slice(1).map((entry) => `/git/blobs/${entry.sha}`)],
  );
  assert.deepEqual(result.inspectionReport.coverage, {
    treeFiles: 22,
    eligibleFiles: 22,
    indexedFiles: 22,
    excludedFiles: 0,
    deferredFiles: 0,
    unreadableFiles: 0,
    completeEligible: true,
  });
  assert.equal(
    result.sizeBytes,
    (await f.mockRepository.files()).reduce(
      (n, file) => n + Buffer.byteLength(file.content ?? ""),
      0,
    ),
  );
  assert.equal(f.mockRepository.finish.mock.callCount(), 1);
});

test("should drain failed parallel downloads without persisting a partial batch", async (t) => {
  // Arrange
  const f = processingFixture(t);
  const failure = new Error("network failure");
  f.mockRequest.mock.mockImplementationOnce(async () => {
    throw failure;
  }, 1);

  // Act
  await assert.rejects(
    f.target.process(f.job, new AbortController().signal),
    (error) => error === failure,
  );

  // Assert
  assert.equal(f.getActive(), 0);
  assert.equal(f.mockRequest.mock.callCount(), 5);
  assert.equal(f.mockRepository.storeFiles.mock.callCount(), 0);
  assert.equal(f.mockRepository.finish.mock.callCount(), 0);
});

test("should prevent a disconnected repository from persisting a downloaded batch", async (t) => {
  // Arrange
  const f = processingFixture(t, 4);
  f.mockGitHub.connectedProject.mock.mockImplementationOnce(
    async () => null,
    2,
  );

  // Act
  await assert.rejects(
    f.target.process(f.job, new AbortController().signal),
    (error) =>
      error instanceof InspectionError && error.code === "CONNECTION_CHANGED",
  );

  // Assert
  assert.equal(f.mockRequest.mock.callCount(), 5);
  assert.equal(f.mockRepository.storeFiles.mock.callCount(), 0);
  assert.equal(f.mockRepository.finish.mock.callCount(), 0);
});

test("should prevent cancellation during a parallel download from committing files", async (t) => {
  // Arrange
  const f = processingFixture(t, 4);
  const controller = new AbortController();
  f.mockRequest.mock.mockImplementationOnce(async () => {
    controller.abort();
    return {
      encoding: "base64",
      content: Buffer.from(f.code).toString("base64"),
    };
  }, 1);

  // Act
  await assert.rejects(
    f.target.process(f.job, controller.signal),
    (error) => error.name === "AbortError",
  );

  // Assert
  assert.equal(f.mockRepository.storeFiles.mock.callCount(), 0);
  assert.equal(f.mockRepository.finish.mock.callCount(), 0);
});

test("should retain skipped binary files and sanitized content in a batch", async (t) => {
  // Arrange
  const f = processingFixture(t, 2);
  f.mockRequest.mock.mockImplementationOnce(
    async () => ({
      encoding: "base64",
      content: Buffer.from([0, 1]).toString("base64"),
    }),
    1,
  );
  const sensitive = 'const token = "private";';
  f.mockRequest.mock.mockImplementationOnce(
    async () => ({
      encoding: "base64",
      content: Buffer.from(sensitive).toString("base64"),
    }),
    2,
  );

  // Act
  const result = await f.target.process(f.job, new AbortController().signal);

  // Assert
  const files = f.mockRepository.storeFiles.mock.calls[0].arguments[2];
  assert.deepEqual(
    files.map(({ content, skipped, reason }) => ({ content, skipped, reason })),
    [
      { content: null, skipped: true, reason: "BINARY_OR_SIZE" },
      { content: "[LINHA SENSÍVEL REMOVIDA]", skipped: false, reason: null },
    ],
  );
  assert.equal(result.inspectionReport.coverage.indexedFiles, 1);
  assert.equal(result.inspectionReport.coverage.unreadableFiles, 1);
});
