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
  await target.tick();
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
  await target.tick();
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
