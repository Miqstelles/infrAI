import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { TerraformWorker } from "../dist/terraform/terraform.worker.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";
import { LlmError } from "../dist/agent/glm.provider.js";

function fixture(t, generate, costs) {
  const ownerId = randomUUID();
  const projectId = randomUUID();
  const connectionId = randomUUID();
  const snapshotId = randomUUID();
  const commitSha = "a".repeat(40);
  const job = {
    id: randomUUID(),
    leaseId: randomUUID(),
    sourceSnapshotId: snapshotId,
    sourceSnapshot: { commitSha },
    infrastructurePlan: {
      alternative: {
        recommendation: {
          demandProfile: {
            project: { id: projectId, ownerId, archivedAt: null },
          },
        },
      },
    },
    jobInput: {
      ownerId,
      projectId,
      connectionId,
      branch: "main",
      repository: "test/repository",
      commitSha,
      summary: "Bucket privado",
      assumptions: [],
      architecture: {
        provider: "aws",
        resources: [
          {
            type: "aws_s3_bucket",
            name: "app",
            quantity: 1,
            purpose: "Armazenamento privado",
            dependsOn: [],
          },
        ],
      },
    },
  };
  const mockRepository = {
    claimGeneration: t.mock.fn(async () => job),
    failGeneration: t.mock.fn(async () => {}),
    finishGeneration: t.mock.fn(async () => {}),
    generationStage: t.mock.fn(async () => {}),
  };
  const mockSources = {
    generationContext: t.mock.fn(async () => ({
      files: [],
      snapshot: { inspectionReport: {} },
    })),
    latest: t.mock.fn(async () => ({ id: snapshotId })),
  };
  const mockGithub = {
    connectedProject: t.mock.fn(async () => ({
      id: connectionId,
      fullName: job.jobInput.repository,
      defaultBranch: "main",
    })),
  };
  const mockGenerator = { generate: t.mock.fn(generate) };
  const target = new TerraformWorker(
    mockRepository,
    mockSources,
    mockGithub,
    mockGenerator,
    { get: () => undefined },
    { enabled: true },
    costs,
  );
  return { target, mockRepository, mockGenerator, job };
}

for (const wrapped of [false, true]) {
  test(`should persist deadline expiry when timeout is ${wrapped ? "wrapped by runtime" : "thrown directly"}`, async (t) => {
    // Arrange: expire the job deadline without waiting ten minutes.
    t.mock.method(AbortSignal, "timeout", () =>
      AbortSignal.abort(new DOMException("Test deadline", "TimeoutError")),
    );
    const { target, mockRepository, mockGenerator, job } = fixture(
      t,
      async (_input, signal) => {
        if (wrapped) throw new GenerationError("TERRAFORM_RUNTIME_UNAVAILABLE");
        signal.throwIfAborted();
      },
    );

    // Act
    await assert.rejects(
      target.process("job", { queueJobId: "queue-job", lastAttempt: true }),
    );

    // Assert
    assert.equal(mockGenerator.generate.mock.callCount(), 1);
    assert.deepEqual(mockRepository.failGeneration.mock.calls[0].arguments, [
      job.id,
      job.leaseId,
      "GENERATION_EXPIRED",
      false,
    ]);
    assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
  });
}

test("should preserve provider failures before the generation deadline", async (t) => {
  // Arrange
  const { target, mockRepository, job } = fixture(t, async () => {
    throw new LlmError("PROVIDER_RATE_LIMIT");
  });

  // Act
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: true }),
  );

  // Assert
  assert.deepEqual(mockRepository.failGeneration.mock.calls[0].arguments, [
    job.id,
    job.leaseId,
    "PROVIDER_RATE_LIMIT",
    false,
  ]);
  assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
});

test("should distinguish worker shutdown from deadline expiry", async (t) => {
  // Arrange
  const { target, mockRepository, job } = fixture(t, async (_input, signal) => {
    signal.throwIfAborted();
  });
  target.stop();

  // Act
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: true }),
  );

  // Assert
  assert.deepEqual(mockRepository.failGeneration.mock.calls[0].arguments, [
    job.id,
    job.leaseId,
    "GENERATION_INTERRUPTED",
    false,
  ]);
  assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
});

test("should stop a stale worker after the user has finalized the files with errors", async (t) => {
  // Arrange
  const { target, mockRepository } = fixture(t, async () => {
    throw new GenerationError("GENERATION_PROGRESS_FAILED");
  });
  mockRepository.failGeneration = t.mock.fn(async () => ({ count: 0 }));

  // Act
  await target.process("job", { queueJobId: "queue-job", lastAttempt: true });

  // Assert
  assert.equal(mockRepository.failGeneration.mock.callCount(), 1);
  assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
});

test("should persist generated Terraform even when Infracost has no prices available", async (t) => {
  // Arrange
  const files = [{ path: "infra/terraform/main.tf", content: "# generated" }];
  const estimate = {
    status: "UNAVAILABLE",
    totalMonthlyCost: null,
    errorCode: "ESTIMATION_FAILED",
  };
  const mockCosts = { estimate: t.mock.fn(async () => estimate) };
  const { target, mockRepository } = fixture(
    t,
    async () => ({ files, validation: { valid: true } }),
    mockCosts,
  );
  // Act
  await target.process("job", { queueJobId: "queue-job", lastAttempt: true });
  // Assert
  assert.equal(mockCosts.estimate.mock.callCount(), 1);
  assert.deepEqual(
    mockRepository.finishGeneration.mock.calls[0].arguments[2].validation,
    { valid: true, costEstimate: estimate },
  );
  assert.equal(mockRepository.failGeneration.mock.callCount(), 0);
});
