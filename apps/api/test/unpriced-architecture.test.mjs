import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { AgentRepository } from "../dist/agent/agent.repository.js";
import { RecommendationsRepository } from "../dist/recommendations/recommendations.repository.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { awsTemplate, digest } from "../dist/terraform/aws-template.js";
import {
  parseInput,
  unpricedPlanSchema,
} from "../dist/agent/agent.contracts.js";

const plan = {
  productType: "CRM",
  stack: ["Next.js"],
  estimatedUsers: 100,
  monthlyBudget: 150,
  requirements: [],
  summary: "Arquitetura AWS para revisão.",
  assumptions: ["Firebase Auth e API externa permanecem externos."],
  pricingStatus: "UNESTIMATED",
  provider: "aws",
  services: [
    { slug: "amazon-ec2", quantity: 1, justification: "Hospedar a aplicação." },
  ],
};
const signal = () => new AbortController().signal;

test("should propose an unpriced architecture without fetching prices or saving domain data", async (t) => {
  // Arrange
  const reader = {
    project: async () => ({ id: "project" }),
    prices: t.mock.fn(),
    catalog: t.mock.fn(),
  };
  const target = new AgentTools(
    { readContext: (work) => work(reader) },
    { assertOwned: t.mock.fn(async () => ({ id: "project" })) },
    {},
  );
  const dynamicPlan = {
    connections: [],
    ...plan,
    resources: [
      {
        type: "aws_instance",
        name: "web",
        quantity: 1,
        purpose: "Hospedar a aplicação.",
        dependsOn: [],
      },
    ],
  };
  // Act
  const actual = await target.execute(
    "propor_arquitetura_sem_custo",
    dynamicPlan,
    "owner",
    "project",
    signal(),
  );
  // Assert
  assert.deepEqual(actual, {
    plan: dynamicPlan,
    quote: null,
    requiresConfirmation: true,
  });
  assert.equal(reader.prices.mock.callCount(), 0);
  assert.equal(reader.catalog.mock.callCount(), 0);
});

for (const [name, services] of [
  ["empty services", []],
  ["unsupported service", [{ ...plan.services[0], slug: "aws-lambda" }]],
  ["duplicate services", [...plan.services, ...plan.services]],
  ["fractional instance count", [{ ...plan.services[0], quantity: 0.5 }]],
  ["too many instances", [{ ...plan.services[0], quantity: 11 }]],
  [
    "multiple RDS",
    [{ ...plan.services[0], slug: "amazon-rds-postgresql", quantity: 2 }],
  ],
  [
    "billing units instead of resource counts",
    [{ ...plan.services[0], slug: "amazon-s3", quantity: 50 }],
  ],
])
  test(`should reject ${name} before creating an unpriced draft`, () => {
    assert.throws(() => parseInput(unpricedPlanSchema, { ...plan, services }), {
      status: 400,
    });
  });

test("should reject invented price fields in an unpriced proposal", () => {
  assert.throws(
    () => parseInput(unpricedPlanSchema, { ...plan, monthlyCost: 0 }),
    { status: 400 },
  );
});

test("should finalize a validated unpriced draft after an empty catalog response", async (t) => {
  // Arrange
  let step = 0;
  const mockProvider = {
    complete: t.mock.fn(async () => {
      step++;
      const name =
        step === 1 ? "buscar_catalogo" : "propor_arquitetura_sem_custo";
      return {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        message:
          step === 3
            ? {
                role: "assistant",
                content: "Revise a arquitetura com custo não estimado.",
              }
            : {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: String(step),
                    type: "function",
                    function: {
                      name,
                      arguments: JSON.stringify(step === 1 ? {} : plan),
                    },
                  },
                ],
              },
      };
    }),
  };
  const target = new AgentRunner(
    mockProvider,
    {
      execute: async (name) =>
        name === "buscar_catalogo"
          ? []
          : { plan, quote: null, requiresConfirmation: true },
    },
    new AgentConfig(
      new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test-only" }),
    ),
  );
  // Act
  const actual = await target.run(
    "owner",
    "project",
    [],
    "Proponha AWS sem custo",
    signal(),
  );
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.deepEqual(actual.draft, {
    plan,
    quote: null,
    requiresConfirmation: true,
  });
  assert.equal(mockProvider.complete.mock.callCount(), 3);
  assert.deepEqual(mockProvider.complete.mock.calls[2].arguments[2], []);
});

function confirmationFixture(t, override = {}) {
  const session = {
    id: "session",
    projectId: "project",
    ownerId: "owner",
    status: "ACTIVE",
    draftId: "draft",
    draft: { plan, quote: null },
    lockedUntil: null,
    ...override,
  };
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
    agentSession: { findFirst: async () => session, update: t.mock.fn() },
  };
  const mockCatalog = { prices: t.mock.fn() };
  const mockRecommendations = {
    createConfirmedUnpriced: t.mock.fn(),
    createConfirmed: t.mock.fn(),
  };
  const mockProjects = {
    createDemandProfile: t.mock.fn(async () => ({ id: "profile" })),
  };
  const target = new AgentRepository(
    { $transaction: (work) => work(tx) },
    mockProjects,
    mockCatalog,
    mockRecommendations,
  );
  return { target, tx, mockCatalog, mockRecommendations, mockProjects };
}

test("should confirm an unpriced draft without querying catalog prices", async (t) => {
  // Arrange
  const { target, tx, mockCatalog, mockRecommendations } =
    confirmationFixture(t);
  // Act
  const actual = await target.confirm(
    "owner",
    "session",
    "draft",
    "test-model",
  );
  // Assert
  assert.equal(actual.projectId, "project");
  assert.equal(mockCatalog.prices.mock.callCount(), 0);
  assert.equal(mockRecommendations.createConfirmed.mock.callCount(), 0);
  assert.deepEqual(
    mockRecommendations.createConfirmedUnpriced.mock.calls[0].arguments,
    ["profile", actual.recommendationId, "draft", plan, "test-model", tx],
  );
  assert.deepEqual(tx.agentSession.update.mock.calls[0].arguments[0], {
    where: { id: "session" },
    data: {
      status: "CLOSED",
      confirmedRecommendationId: actual.recommendationId,
    },
  });
});

test("should not confirm a replaced draft or locked session", async (t) => {
  const first = confirmationFixture(t, { draftId: "new-draft" });
  await assert.rejects(
    first.target.confirm("owner", "session", "draft", "test"),
    { status: 409 },
  );
  assert.equal(first.mockProjects.createDemandProfile.mock.callCount(), 0);
  const second = confirmationFixture(t, {
    lockedUntil: new Date(Date.now() + 10000),
  });
  await assert.rejects(
    second.target.confirm("owner", "session", "draft", "test"),
    { status: 409 },
  );
  assert.equal(second.mockProjects.createDemandProfile.mock.callCount(), 0);
});

test("should keep repeated confirmation idempotent", async (t) => {
  const { target, mockRecommendations } = confirmationFixture(t, {
    confirmedRecommendationId: "existing",
  });
  assert.deepEqual(await target.confirm("owner", "session", "draft", "test"), {
    recommendationId: "existing",
    projectId: "project",
  });
  assert.equal(mockRecommendations.createConfirmedUnpriced.mock.callCount(), 0);
});

test("should persist unknown cost as null and finish only after inserting the specification", async (t) => {
  // Arrange
  const mockClient = {
    recommendation: {
      create: t.mock.fn(),
      update: t.mock.fn(async (input) => input),
    },
  };
  const target = new RecommendationsRepository({});
  // Act
  await target.createConfirmedUnpriced(
    "profile",
    "rec",
    "draft",
    plan,
    "test",
    mockClient,
  );
  // Assert
  const data = mockClient.recommendation.create.mock.calls[0].arguments[0].data;
  assert.equal(data.status, "PROCESSANDO");
  assert.equal(data.alternatives.create.estimatedMonthlyCost, null);
  assert.equal(data.alternatives.create.items, undefined);
  assert.deepEqual(data.alternatives.create.architectureSpec, {
    provider: "aws",
    services: plan.services,
  });
  assert.equal(
    mockClient.recommendation.update.mock.calls[0].arguments[0].data.status,
    "CONCLUIDA",
  );
});

function generationFixture(
  t,
  architectureSpec = { provider: "aws", services: plan.services },
) {
  const mockValidator = {
    validate: t.mock.fn(async (files) => ({
      files: [
        ...files,
        { path: "infra/terraform/.terraform.lock.hcl", content: "# test" },
      ],
      validation: { valid: true },
    })),
  };
  let saved;
  const target = new TerraformService(
    {
      alternative: async () => ({
        id: "alternative",
        items: [],
        estimatedMonthlyCost: null,
        architectureSpec,
      }),
      save: async (input) => {
        saved = input;
        return { id: "generation" };
      },
      get: async () => ({
        id: "generation",
        validationReport: {
          valid: true,
          files: saved.files,
          contentHash: digest(saved.files),
        },
      }),
    },
    {
      latest: async () => ({
        id: "snapshot",
        commitSha: "a".repeat(40),
        gitRef: "main",
        repositoryConnectionId: "connection",
        inspectionReport: { repository: "owner/repo" },
      }),
    },
    {
      connectedProject: async () => ({
        id: "connection",
        fullName: "owner/repo",
      }),
    },
    mockValidator,
    {},
  );
  return { target, mockValidator };
}

test("should generate Terraform from a persisted approved architecture without priced items", async (t) => {
  const { target } = generationFixture(t);
  const actual = await target.prepare("owner", "project", "recommendation");
  assert.equal(actual.valid, true);
  assert.match(
    actual.files.find((file) => file.path.endsWith("ec2.tf")).content,
    /count\s*=\s*1\b/,
  );
  assert.doesNotMatch(
    actual.files.find((file) => file.path.endsWith("README.md")).content,
    /Custo não estimado/,
  );
});

test("should reject an invalid persisted architecture before running Terraform", async (t) => {
  const { target, mockValidator } = generationFixture(t, {
    provider: "aws",
    services: [],
  });
  await assert.rejects(target.prepare("owner", "project", "recommendation"), {
    status: 409,
  });
  assert.equal(mockValidator.validate.mock.callCount(), 0);
});

test("should keep template generation compatible with approved codebase metadata", async (t) => {
  // Arrange
  const { target, mockValidator } = generationFixture(t, {
    provider: "aws",
    services: plan.services,
    codebaseStack: {
      frontend: "react-router",
      backend: "none",
      runtime: "none",
      database: "none",
      orm: "none",
      auth: "none",
    },
  });

  // Act
  const actual = await target.prepare("owner", "project", "recommendation");

  // Assert
  assert.equal(actual.valid, true);
  assert.equal(mockValidator.validate.mock.callCount(), 1);
  assert.ok(actual.files.some((file) => file.path.endsWith("ec2.tf")));
});

test("should not label quoted artifacts as unpriced", () => {
  const actual = awsTemplate(plan.services, "a".repeat(40));
  assert.doesNotMatch(
    actual.find((file) => file.path.endsWith("README.md")).content,
    /Custo não estimado/,
  );
});
