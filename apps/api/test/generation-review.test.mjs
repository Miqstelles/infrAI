import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  repairReview,
  acceptRepair,
  acceptedErrorsSchema,
} from "../dist/terraform/generation-review.js";
import { digest } from "../dist/terraform/aws-template.js";
import {
  PROVIDER_HCL,
  GenerationError,
} from "../dist/terraform/dynamic-files.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { TerraformRepository } from "../dist/terraform/terraform.repository.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { CodebaseService } from "../dist/codebase/codebase.service.js";
import { CodebaseRepository } from "../dist/codebase/codebase.repository.js";
import {
  BUNDLE_VERSION,
  checkedBundle,
  planHash,
} from "../dist/codebase/terraform-bundle.js";
import { scaffoldHash } from "../dist/codebase/codebase.contracts.js";

const ownerId = randomUUID(),
  projectId = randomUUID(),
  id = randomUUID();
const connectionId = randomUUID(),
  recommendationId = randomUUID(),
  alternativeId = randomUUID();
const generated = [
  {
    path: "infra/terraform/variables.tf",
    content: 'variable "aws_region" { type = string }\n',
  },
  {
    path: "infra/terraform/bucket.tf",
    content: 'resource "aws_s3_bucket" "app" { unsupported_argument = true }\n',
  },
];
const files = [
  { path: "infra/terraform/main.tf", content: PROVIDER_HCL },
  ...generated,
  { path: "infra/terraform/.terraform.lock.hcl", content: "# test lock\n" },
  { path: "infra/terraform/.gitignore", content: ".terraform/\n" },
  {
    path: "infra/terraform/README.md",
    content: "# Erros de validação pendentes\n",
  },
];
const architecture = {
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
};
const diagnostics = [
  {
    rule: "UNSUPPORTED_ARGUMENT",
    path: generated[1].path,
    line: 1,
    field: "unsupported_argument",
  },
];
const draft = (overrides = {}) => ({
  files,
  contentHash: digest(files),
  attempts: 2,
  firstFailureAt: new Date().toISOString(),
  diagnostics,
  ...overrides,
});

test("should offer continuation only after two failures, a minute of repair, or final failure", () => {
  // Arrange
  const now = Date.now();
  const report = {
    repairDraft: draft({
      attempts: 1,
      firstFailureAt: new Date(now).toISOString(),
    }),
  };
  // Act / Assert
  assert.equal(repairReview(report, false, now + 59999).canContinue, false);
  assert.equal(repairReview(report, false, now + 60000).canContinue, true);
  assert.equal(repairReview(report, true, now).canContinue, true);
  assert.equal(
    repairReview({ repairDraft: draft() }, false, now).canContinue,
    true,
  );
});

test("should reject incomplete, tampered and noncanonical file sets", () => {
  // Arrange
  const changed = files.map((f, index) =>
    index === 0 ? { ...f, content: "provider replacement" } : f,
  );
  // Act / Assert
  assert.equal(
    repairReview({ repairDraft: draft({ contentHash: "0".repeat(64) }) }),
    null,
  );
  assert.equal(
    repairReview({
      repairDraft: draft({ files: [], contentHash: digest([]) }),
    }),
    null,
  );
  assert.equal(
    repairReview({
      repairDraft: draft({ files: changed, contentHash: digest(changed) }),
    }),
    null,
  );
  assert.equal(repairReview(null), null);
});

test("should bind explicit error acceptance to the reviewed bytes and authenticated owner", () => {
  // Arrange
  const report = { repairDraft: draft() };
  // Act
  const accepted = acceptRepair(report, false, digest(files), ownerId);
  // Assert
  assert.equal(accepted.validation.valid, false);
  assert.equal(accepted.validation.applied, false);
  assert.equal(accepted.validation.acceptedBy, ownerId);
  assert.deepEqual(accepted.files, files);
  assert.deepEqual(accepted.validation.diagnostics, diagnostics);
  assert.equal(
    acceptedErrorsSchema.safeParse(accepted.validation).success,
    true,
  );
  assert.throws(() => acceptRepair(report, false, "0".repeat(64), ownerId), {
    status: 409,
  });
  assert.throws(
    () =>
      acceptRepair(
        { repairDraft: draft({ attempts: 1 }) },
        false,
        digest(files),
        ownerId,
      ),
    { status: 409 },
  );
});

function terraformFixture(t) {
  const recommendationId = randomUUID();
  const state = {
    id,
    status: "PROCESSANDO",
    infrastructurePlan: { alternative: { recommendationId } },
    leaseId: "worker-lease",
    sourceSnapshotId: "snapshot",
    validationReport: { repairDraft: draft() },
    jobInput: {
      ownerId,
      projectId,
      connectionId,
      branch: "main",
      commitSha: "a".repeat(40),
      repository: "owner/repo",
      architecture,
      summary: "Projeto para revisão",
      assumptions: [],
    },
    sourceSnapshot: {
      commitSha: "a".repeat(40),
      expiresAt: new Date(Date.now() + 60000),
      inspectionReport: { repository: "owner/repo" },
    },
    artifact: { expiresAt: new Date(Date.now() + 60000) },
    repositoryDelivery: {
      id: "delivery",
      repositoryConnectionId: connectionId,
      baseBranch: "main",
      baseCommitSha: "a".repeat(40),
      headBranch: `infrai/terraform-${id}`,
      pullRequestUrl: null,
    },
  };
  const mockRepository = {
    get: t.mock.fn(async () => state),
    finishGeneration: t.mock.fn(async (_id, _lease, input) => {
      state.status = "CONCLUIDA";
      state.validationReport = {
        ...input.validation,
        files: input.files,
        contentHash: digest(input.files),
      };
    }),
    claim: t.mock.fn(async () => {}),
    complete: t.mock.fn(async () => {}),
  };
  const mockSources = { latest: t.mock.fn(async () => ({ id: "snapshot" })) };
  const mockGithub = {
    connectedProject: t.mock.fn(async () => ({
      id: connectionId,
      fullName: "owner/repo",
      defaultBranch: "main",
      installation: { githubInstallationId: 1n },
      githubRepositoryId: 2n,
      ownerLogin: "owner",
      name: "repo",
    })),
  };
  const mockPublisher = {
    publish: t.mock.fn(async () => ({
      headSha: "b".repeat(40),
      number: 1,
      url: "https://github.com/owner/repo/pull/1",
    })),
  };
  const target = new TerraformService(
    mockRepository,
    mockSources,
    mockGithub,
    {},
    mockPublisher,
    {},
    {},
  );
  return {
    target,
    state,
    recommendationId,
    mockRepository,
    mockSources,
    mockGithub,
    mockPublisher,
  };
}

test("should finalize a reviewed draft without claiming validation succeeded and publish its exact bytes", async (t) => {
  // Arrange
  const { target, mockRepository, mockPublisher, recommendationId } =
    terraformFixture(t);
  // Act
  const artifact = await target.continueWithErrors(
    ownerId,
    projectId,
    id,
    digest(files),
  );
  await target.publish(ownerId, projectId, id, artifact.contentHash);
  // Assert
  assert.equal(artifact.recommendationId, recommendationId);
  assert.equal(artifact.valid, false);
  assert.equal(artifact.acceptedWithErrors, true);
  assert.equal(artifact.stage, "COMPLETED_WITH_ERRORS");
  assert.deepEqual(artifact.diagnostics, diagnostics);
  assert.deepEqual(mockRepository.finishGeneration.mock.calls[0].arguments[3], {
    ownerId,
    projectId,
    contentHash: digest(files),
  });
  assert.equal(
    mockPublisher.publish.mock.calls[0].arguments[0].acceptedWithErrors,
    true,
  );
  assert.deepEqual(
    mockPublisher.publish.mock.calls[0].arguments[0].files,
    files,
  );
});

for (const change of ["source", "connection", "owner", "hash"]) {
  test(`should refuse continuation after ${change} changed`, async (t) => {
    // Arrange
    const { target, state, mockSources, mockGithub, mockRepository } =
      terraformFixture(t);
    if (change === "source")
      mockSources.latest = async () => ({ id: "new-snapshot" });
    if (change === "connection") mockGithub.connectedProject = async () => null;
    if (change === "owner") state.jobInput.ownerId = randomUUID();
    // Act / Assert
    await assert.rejects(
      target.continueWithErrors(
        ownerId,
        projectId,
        id,
        change === "hash" ? "0".repeat(64) : digest(files),
      ),
      { status: 409 },
    );
    assert.equal(mockRepository.finishGeneration.mock.callCount(), 0);
  });
}

test("should not expose or publish a failed draft as an accepted artifact", async (t) => {
  // Arrange
  const { target, mockPublisher } = terraformFixture(t);
  // Act
  const artifact = await target.get(ownerId, projectId, id);
  // Assert
  assert.equal(artifact.valid, false);
  assert.equal(artifact.acceptedWithErrors, false);
  assert.deepEqual(artifact.files, []);
  assert.equal(artifact.repair.contentHash, digest(files));
  await assert.rejects(target.publish(ownerId, projectId, id, digest(files)), {
    status: 409,
  });
  assert.equal(mockPublisher.publish.mock.callCount(), 0);
});

test("should fence concurrent Terraform completion before creating artifact metadata", async (t) => {
  // Arrange
  const mockCreate = t.mock.fn();
  const mockUpdate = t.mock.fn(async () => ({ count: 0 }));
  const target = new TerraformRepository({
    $transaction: (work) =>
      work({
        artifactGeneration: { updateMany: mockUpdate },
        generatedArtifact: { create: mockCreate },
      }),
  });
  const accepted = acceptRepair(
    { repairDraft: draft() },
    false,
    digest(files),
    ownerId,
  );
  // Act / Assert
  await assert.rejects(
    target.finishGeneration(
      id,
      "lease",
      { ...accepted, connectionId, branch: "main", commitSha: "a".repeat(40) },
      { ownerId, projectId, contentHash: digest(files) },
    ),
    { status: 409 },
  );
  assert.equal(mockCreate.mock.callCount(), 0);
  const where = mockUpdate.mock.calls[0].arguments[0].where;
  assert.deepEqual(where.validationReport, {
    path: ["repairDraft", "contentHash"],
    equals: digest(files),
  });
  assert.equal(
    where.infrastructurePlan.alternative.recommendation.demandProfile.project
      .ownerId,
    ownerId,
  );
});

test("should fence concurrent codebase completion and preserve owner/hash conditions", async (t) => {
  // Arrange
  const mockUpdate = t.mock.fn(async () => ({ count: 0 }));
  const target = new CodebaseRepository({
    codebaseArtifact: { updateMany: mockUpdate },
  });
  // Act / Assert
  await assert.rejects(
    target.finishGeneration(
      id,
      "lease",
      files,
      {},
      { ownerId, projectId, contentHash: digest(files) },
    ),
    { status: 409 },
  );
  const where = mockUpdate.mock.calls[0].arguments[0].where;
  assert.deepEqual(where.terraformValidation, {
    path: ["repairDraft", "contentHash"],
    equals: digest(files),
  });
  assert.equal(where.project.ownerId, ownerId);
  assert.equal(where.projectId, projectId);
});

test("should release a greenfield bundle with explicit errors and verifiable scaffold/Terraform hashes", async (t) => {
  // Arrange
  const scaffold = [
    { path: "package.json", content: '{"name":"demo"}' },
    { path: "README.md", content: "# Demo" },
  ];
  const plan = { kind: "dynamic", architecture };
  const input = {
    version: BUNDLE_VERSION,
    ownerId,
    projectId,
    recommendationId,
    alternativeId,
    plan,
    planHash: planHash(recommendationId, alternativeId, plan),
    scaffoldHash: scaffoldHash(scaffold),
    summary: "Projeto para revisão",
    assumptions: [],
    deliveryMode: "INITIAL",
  };
  const state = {
    id,
    status: "GENERATING",
    leaseId: "lease",
    files: scaffold,
    contentHash: scaffoldHash(scaffold),
    generationInput: input,
    terraformValidation: { repairDraft: draft() },
    installation: { status: "ACTIVE" },
  };
  const mockRepository = {
    get: async () => state,
    finishGeneration: t.mock.fn(async (_id, _lease, combined, validation) => {
      Object.assign(state, {
        files: combined,
        contentHash: scaffoldHash(combined),
        terraformValidation: validation,
        status: "READY",
      });
    }),
  };
  const target = new CodebaseService(
    mockRepository,
    { findOwned: async () => ({ id: projectId }) },
    {},
    {},
    {},
    { alternative: async () => ({}) },
    {},
    {},
    {},
    {},
  );
  // Act
  const artifact = await target.continueWithErrors(
    ownerId,
    projectId,
    id,
    digest(files),
  );
  // Assert
  assert.equal(artifact.terraformIncluded, true);
  assert.equal(artifact.acceptedWithErrors, true);
  assert.equal(artifact.status, "READY");
  assert.equal(
    checkedBundle(state.files, state.terraformValidation).valid,
    false,
  );
  assert.equal(state.terraformValidation.scaffoldHash, scaffoldHash(scaffold));
  assert.equal(state.terraformValidation.terraformHash, scaffoldHash(files));
  assert.throws(
    () =>
      checkedBundle(state.files, {
        ...state.terraformValidation,
        acceptedWithErrors: false,
      }),
    { status: 409 },
  );
});

for (const permitted of [true, false]) {
  test(`should ${permitted ? "checkpoint" : "refuse"} a failed Terraform draft after the independent security policy`, async (t) => {
    // Arrange
    const controller = new AbortController();
    const mockCheckpoint = t.mock.fn(async () => controller.abort());
    const mockPolicy = permitted
      ? new DynamicValidator().policy.bind(new DynamicValidator())
      : async () => {
          throw new GenerationError("KNOWN_SECRET_NOT_ALLOWED");
        };
    const target = new TerraformGenerator(
      {
        complete: async () => ({
          message: { content: JSON.stringify({ files: generated }) },
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      },
      {
        policy: mockPolicy,
        workspace: (_signal, work) =>
          work({
            schemas: async () => ({}),
            reviewFiles: async (raw) => [
              { path: files[0].path, content: PROVIDER_HCL },
              ...raw,
              files[3],
            ],
            validate: async () => {
              throw new GenerationError(
                "VALIDATION_FAILED",
                "Revise o argumento",
                generated,
                [{ rule: "UNSUPPORTED_ARGUMENT", fileIndex: 1, line: 1 }],
              );
            },
          }),
      },
    );
    // Act / Assert
    await assert.rejects(
      target.generate(
        {
          architecture,
          summary: "Projeto",
          assumptions: [],
          commitSha: "a".repeat(40),
          report: {},
          files: [],
        },
        controller.signal,
        async () => {},
        mockCheckpoint,
      ),
    );
    assert.equal(mockCheckpoint.mock.callCount(), permitted ? 1 : 0);
    if (permitted) {
      const checkpoint = mockCheckpoint.mock.calls[0].arguments[0];
      assert.equal(checkpoint.contentHash, digest(checkpoint.files));
      assert.equal(checkpoint.diagnostics[0].path, generated[1].path);
    }
  });
}
