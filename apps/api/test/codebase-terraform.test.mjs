import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { CodebaseService } from "../dist/codebase/codebase.service.js";
import { CodebaseWorker } from "../dist/codebase/codebase.worker.js";
import {
  BUNDLE_VERSION,
  checkedBundle,
  mergeBundle,
  planHash,
} from "../dist/codebase/terraform-bundle.js";
import { scaffoldHash } from "../dist/codebase/codebase.contracts.js";
import { awsTemplate } from "../dist/terraform/aws-template.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";

const ownerId = "00000000-0000-4000-8000-000000000001",
  projectId = "00000000-0000-4000-8000-000000000002";
const recommendationId = "00000000-0000-4000-8000-000000000003",
  alternativeId = "00000000-0000-4000-8000-000000000004",
  installationId = "00000000-0000-4000-8000-000000000005";
const stack = {
  frontend: "next",
  backend: "hono",
  runtime: "node",
  database: "postgres",
  orm: "prisma",
  auth: "better-auth",
};
const files = [
  { path: "package.json", content: '{"name":"example"}' },
  { path: "README.md", content: "# Example" },
];
const architecture = {
  provider: "aws",
  services: [{ slug: "amazon-cloudwatch", quantity: 1, justification: "Logs" }],
};
const templatePlan = { kind: "template", architecture, unpriced: true };
const alternative = {
  id: alternativeId,
  description: "Approved architecture",
  architectureSpec: architecture,
  estimatedMonthlyCost: null,
  items: [],
  recommendation: { assumptions: [] },
};
const tf = [
  ...awsTemplate(architecture.services, scaffoldHash(files), true),
  { path: "infra/terraform/.terraform.lock.hcl", content: "# test lock" },
];
const input = {
  installationId,
  repositoryName: "example",
  private: true,
  stack,
  recommendationId,
  alternativeId,
};

function serviceFixture() {
  const calls = [];
  let saved;
  let current = null;
  const mockRepository = {
    installation: async () => ({ id: installationId }),
    get: async () => current,
    save: async (owner, project, data) => {
      calls.push([owner, project]);
      saved = data;
    },
  };
  const mockProjects = {
    get: async () => ({ origin: "GREENFIELD" }),
    findOwned: async () => ({ id: projectId }),
  };
  const mockTerraform = {
    alternative: async (...args) => {
      calls.push(args);
      return alternative;
    },
  };
  const mockGenerator = {
    generate: async () => ({ files, contentHash: scaffoldHash(files) }),
  };
  const target = new CodebaseService(
    mockRepository,
    mockProjects,
    mockGenerator,
    {},
    {},
    mockTerraform,
    { requireKey: () => "test" },
    { get: () => "true" },
  );
  return {
    target,
    mockRepository,
    mockTerraform,
    mockGenerator,
    calls,
    saved: () => saved,
    setCurrent: (value) => {
      current = value;
    },
  };
}

test("should queue a scaffold bound to the owner's confirmed recommendation and alternative", async () => {
  // Arrange
  const { target, calls, saved } = serviceFixture();
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(calls[0], [
    ownerId,
    projectId,
    recommendationId,
    alternativeId,
  ]);
  assert.equal(saved().generationInput.scaffoldHash, null);
  assert.deepEqual(saved().files, []);
  assert.deepEqual(saved().generationInput.plan, templatePlan);
  assert.equal(saved().deliveryMode, "INITIAL");
  assert.equal(
    saved().generationInput.planHash,
    planHash(recommendationId, alternativeId, templatePlan),
  );
});

test("should reject an unconfirmed architecture before generating or saving a scaffold", async () => {
  // Arrange
  const { target, mockTerraform, mockGenerator, saved } = serviceFixture();
  mockTerraform.alternative = async () => {
    throw new Error("approval required");
  };
  mockGenerator.generate = async () => assert.fail("must not generate");
  // Act / Assert
  await assert.rejects(
    target.prepare(ownerId, projectId, input),
    /approval required/,
  );
  assert.equal(saved(), undefined);
});

test("should preserve runtime connections when a persisted dynamic spec also contains the service summary", async () => {
  // Arrange
  const { target, mockTerraform, saved } = serviceFixture();
  const resources = [
    {
      type: "aws_lambda_function",
      name: "producer",
      quantity: 1,
      purpose: "Produzir mensagens",
      dependsOn: [],
    },
    {
      type: "aws_sqs_queue",
      name: "jobs",
      quantity: 1,
      purpose: "Fila de mensagens",
      dependsOn: [],
    },
  ];
  const connections = [
    {
      from: "aws_lambda_function.producer",
      to: "aws_sqs_queue.jobs",
      kind: "event",
      label: "Publica mensagens",
    },
  ];
  mockTerraform.alternative = async () => ({
    ...alternative,
    architectureSpec: {
      provider: "aws",
      services: [
        { slug: "aws-lambda", quantity: 1, justification: "Producer" },
      ],
      resources,
      connections,
    },
  });
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(saved().generationInput.plan.architecture, {
    provider: "aws",
    resources,
    connections,
  });
});

test("should preserve the already published source and destination when preparing a Terraform PR", async () => {
  // Arrange
  const { target, setCurrent, mockGenerator, saved } = serviceFixture();
  setCurrent({
    files,
    contentHash: scaffoldHash(files),
    status: "PUBLISHED",
    installation: { accountLogin: "example", status: "ACTIVE" },
    stack,
    repositoryId: 41n,
    commitSha: "a".repeat(40),
    installationId,
    repositoryName: "example",
    private: true,
  });
  mockGenerator.generate = async () =>
    assert.fail("must reuse published source");
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(saved().files, files);
  assert.equal(saved().deliveryMode, "TERRAFORM_PR");
  await assert.rejects(
    target.prepare(ownerId, projectId, { ...input, repositoryName: "other" }),
    (error) => error.getStatus() === 409,
  );
});

function workerFixture(plan = templatePlan) {
  const stages = [];
  const failures = [];
  let output;
  const job = {
    id: "00000000-0000-4000-8000-000000000006",
    projectId,
    files,
    stack,
    leaseId: "lease",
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
      scaffoldHash: scaffoldHash(files),
      summary: "Approved",
      assumptions: [],
      deliveryMode: "INITIAL",
    },
  };
  const mockRepository = {
    claimGeneration: async () => job,
    generationStage: async (id, lease, stage) => stages.push(stage),
    finishGeneration: async (id, lease, combined, validation) => {
      output = { id, lease, files: combined, validation };
    },
    failGeneration: async (id, lease, code) =>
      failures.push({ id, lease, code }),
  };
  const mockTerraform = { alternative: async () => alternative };
  const mockGenerator = {
    generate: async () => ({
      files: tf,
      validation: { valid: true, applied: false },
    }),
  };
  const mockValidator = {
    validate: async (template) => {
      assert.ok(
        template
          .find((f) => f.path.endsWith("README.md"))
          .content.includes("Scaffold SHA-256"),
      );
      return { files: tf, validation: { valid: true, applied: false } };
    },
  };
  const target = new CodebaseWorker(
    mockRepository,
    mockTerraform,
    mockGenerator,
    mockValidator,
    { get: () => "false" },
  );
  return {
    target,
    job,
    mockRepository,
    mockGenerator,
    mockValidator,
    stages,
    failures,
    output: () => output,
  };
}

test("should merge validated Terraform with the exact scaffold before marking the bundle ready", async () => {
  // Arrange
  const { target, output, stages, failures } = workerFixture();
  // Act
  await target.process("job", { queueJobId: "queue-job", lastAttempt: true });
  // Assert
  assert.deepEqual(output().files, [...files, ...tf]);
  assert.equal(
    checkedBundle(output().files, output().validation).recommendationId,
    recommendationId,
  );
  assert.deepEqual(stages, ["VALIDATING"]);
  assert.deepEqual(failures, []);
});

test("should use scaffold provenance rather than invent a Git commit for dynamic Terraform", async () => {
  // Arrange
  const plan = {
    kind: "dynamic",
    architecture: {
      provider: "aws",
      resources: [
        {
          type: "aws_cloudwatch_log_group",
          name: "app",
          quantity: 1,
          purpose: "Logs",
          dependsOn: [],
        },
      ],
    },
  };
  const { target, mockGenerator, output } = workerFixture(plan);
  let source;
  mockGenerator.generate = async (input) => {
    source = input;
    return { files: tf, validation: { valid: true, applied: false } };
  };
  // Act
  await target.process("job", { queueJobId: "queue-job", lastAttempt: true });
  // Assert
  assert.equal(source.commitSha, undefined);
  assert.equal(source.scaffoldHash, scaffoldHash(files));
  assert.deepEqual(source.files, files);
  assert.equal(output().validation.valid, true);
});

test("should retain an explicit failed state without releasing a partial bundle when validation fails", async () => {
  // Arrange
  const { target, mockValidator, output, failures } = workerFixture();
  mockValidator.validate = async () => {
    throw new GenerationError("VALIDATION_FAILED");
  };
  // Act
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: true }),
  );
  // Assert
  assert.equal(output(), undefined);
  assert.equal(failures[0].code, "VALIDATION_FAILED");
});

test("should discard a scaffold modified after enqueueing", async () => {
  // Arrange
  const { target, job, mockValidator, output, failures } = workerFixture();
  job.files = [...files, { path: "changed.ts", content: "changed" }];
  mockValidator.validate = async () =>
    assert.fail("must not validate changed source");
  // Act
  await assert.rejects(
    target.process("job", { queueJobId: "queue-job", lastAttempt: true }),
  );
  // Assert
  assert.equal(output(), undefined);
  assert.equal(failures[0].code, "SOURCE_CHANGED");
});

test("should not overwrite an existing Terraform directory while merging", () => {
  // Arrange / Act / Assert
  assert.throws(
    () =>
      mergeBundle(
        [...files, { path: "infra/terraform/main.tf", content: "existing" }],
        tf,
      ),
    (error) => error.getStatus() === 409,
  );
});
