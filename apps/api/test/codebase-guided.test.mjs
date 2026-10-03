import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { CodebaseService } from "../dist/codebase/codebase.service.js";
import { CodebaseStackResolver } from "../dist/codebase/codebase-stack-resolver.js";
import { ScaffoldGenerator } from "../dist/codebase/scaffold-generator.js";
import { RecommendationsRepository } from "../dist/recommendations/recommendations.repository.js";
import { CodebaseRepository } from "../dist/codebase/codebase.repository.js";
import {
  planSchema,
  unpricedPlanSchema,
} from "../dist/agent/agent.contracts.js";
import {
  prepareCodebaseSchema,
  scaffoldHash,
} from "../dist/codebase/codebase.contracts.js";

const ownerId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";
const recommendationId = "00000000-0000-4000-8000-000000000003";
const alternativeId = "00000000-0000-4000-8000-000000000004";
const installationId = "00000000-0000-4000-8000-000000000005";
const frontendStack = {
  frontend: "react-router",
  backend: "none",
  runtime: "none",
  database: "none",
  orm: "none",
  auth: "none",
};
const manualStack = {
  frontend: "next",
  backend: "hono",
  runtime: "node",
  database: "postgres",
  orm: "prisma",
  auth: "better-auth",
};
const files = [
  { path: "package.json", content: '{"name":"landing"}' },
  { path: "README.md", content: "# Landing" },
];
const architecture = {
  provider: "aws",
  services: [{ slug: "amazon-cloudwatch", quantity: 1, justification: "Logs" }],
};
const alternative = {
  id: alternativeId,
  description: "Landing SPA React estática sem backend nem banco",
  architectureSpec: { ...architecture, codebaseStack: frontendStack },
  estimatedMonthlyCost: null,
  items: [],
  recommendation: { assumptions: [] },
};
const input = {
  installationId,
  repositoryName: "landing",
  private: true,
  recommendationId,
  alternativeId,
};
const legacyContext = {
  approvedStack: undefined,
  project: { name: "Landing", description: "Site estático" },
  profile: {
    stack: ["React", "Vite"],
    requirements: { items: ["Sem backend"] },
  },
  architecture,
  summary: alternative.description,
  assumptions: [],
};

function serviceFixture(t) {
  const state = {
    current: null,
    saved: undefined,
    alternative: structuredClone(alternative),
  };
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      message: { content: JSON.stringify({ stack: frontendStack }) },
    })),
  };
  const mockRepository = {
    installation: async () => ({ id: installationId }),
    get: async () =>
      state.current && {
        ...state.current,
        contentHash: scaffoldHash(state.current.files),
        installation: { accountLogin: "test", status: "ACTIVE" },
      },
    guidedProfile: t.mock.fn(async () => legacyContext.profile),
    save: t.mock.fn(async (owner, project, data) => {
      state.saved = data;
    }),
  };
  const mockGenerator = {
    generate: t.mock.fn(async () => ({
      files,
      contentHash: scaffoldHash(files),
    })),
  };
  const target = new CodebaseService(
    mockRepository,
    {
      get: async () => ({ origin: "GREENFIELD", ...legacyContext.project }),
      findOwned: async () => ({ id: projectId }),
    },
    mockGenerator,
    {},
    {},
    { alternative: async () => state.alternative },
    { requireKey: () => "test" },
    { get: () => "true" },
    new CodebaseStackResolver(mockProvider),
  );
  return { target, state, mockProvider, mockRepository, mockGenerator };
}

test("should accept guided preparation without a manually selected stack", () => {
  // Arrange / Act
  const actual = prepareCodebaseSchema.parse(input);
  // Assert
  assert.deepEqual(actual, input);
  assert.deepEqual(
    prepareCodebaseSchema.parse({ ...input, stack: frontendStack }).stack,
    frontendStack,
  );
});

test("should generate a real frontend-only scaffold without adding a server, database or authentication", async () => {
  // Arrange
  const target = new ScaffoldGenerator();
  // Act
  const actual = await target.generate("landing", frontendStack);
  // Assert
  assert.ok(actual.files.some((file) => file.path === "apps/web/package.json"));
  assert.equal(
    actual.files.some((file) =>
      /^apps\/server\/|^packages\/(?:db|auth|api)\//.test(file.path),
    ),
    false,
  );
  assert.ok(
    actual.files.every((file) => !file.content.includes("BETTER_AUTH_SECRET")),
  );
});

test("should generate a backend-only scaffold when the approved frontend is none", async () => {
  // Arrange
  const target = new ScaffoldGenerator();
  // Act
  const actual = await target.generate("api-only", {
    ...frontendStack,
    frontend: "none",
    backend: "hono",
    runtime: "node",
  });
  // Assert
  assert.ok(
    actual.files.some((file) => file.path === "apps/server/package.json"),
  );
  assert.equal(
    actual.files.some((file) => file.path.startsWith("apps/web/")),
    false,
  );
});

test("should reuse the approved concrete stack without a new IA request or profile query", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockRepository, mockGenerator } =
    serviceFixture(t);
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(state.saved.stack, frontendStack);
  assert.deepEqual(mockGenerator.generate.mock.calls[0].arguments, [
    "landing",
    frontendStack,
  ]);
  assert.equal(mockProvider.complete.mock.callCount(), 0);
  assert.equal(mockRepository.guidedProfile.mock.callCount(), 0);
});

test("should resolve a legacy proposal once using its idea, registered stack and approved architecture", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockRepository } = serviceFixture(t);
  state.alternative.architectureSpec = architecture;
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(state.saved.stack, frontendStack);
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.deepEqual(mockRepository.guidedProfile.mock.calls[0].arguments, [
    ownerId,
    projectId,
    recommendationId,
  ]);
  const [messages, , tools, options] =
    mockProvider.complete.mock.calls[0].arguments;
  const context = JSON.parse(messages[1].content);
  assert.deepEqual(context.profile, legacyContext.profile);
  assert.deepEqual(context.architecture, architecture);
  assert.deepEqual(tools, []);
  assert.equal(options.jsonOutput, true);
  assert.match(
    messages[0].content,
    /nem adicione funcionalidades, backend, banco ou autenticação ausentes/i,
  );
});

test("should preserve a manual explicit stack and skip IA resolution", async (t) => {
  // Arrange
  const { target, state, mockProvider } = serviceFixture(t);
  // Act
  await target.prepare(ownerId, projectId, { ...input, stack: manualStack });
  // Assert
  assert.deepEqual(state.saved.stack, manualStack);
  assert.equal(mockProvider.complete.mock.callCount(), 0);
});

test("should preserve the scaffold and chosen stack when retrying the same approved delivery", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockGenerator } = serviceFixture(t);
  state.current = {
    ...input,
    stack: manualStack,
    files,
    status: "FAILED",
    contentHash: scaffoldHash(files),
    generationInput: { recommendationId, alternativeId },
  };
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(state.saved.files, files);
  assert.deepEqual(state.saved.stack, manualStack);
  assert.equal(mockProvider.complete.mock.callCount(), 0);
  assert.equal(mockGenerator.generate.mock.callCount(), 0);
});

test("should return the in-progress delivery idempotently without resolving or rebuilding its stack", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockGenerator, mockRepository } =
    serviceFixture(t);
  state.current = {
    ...input,
    stack: manualStack,
    files,
    status: "GENERATING",
    generationInput: { recommendationId, alternativeId },
  };
  // Act
  const actual = await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(actual.stack, manualStack);
  assert.equal(actual.status, "GENERATING");
  assert.equal(mockProvider.complete.mock.callCount(), 0);
  assert.equal(mockGenerator.generate.mock.callCount(), 0);
  assert.equal(mockRepository.save.mock.callCount(), 0);
  await assert.rejects(
    target.prepare(ownerId, projectId, { ...input, stack: frontendStack }),
    (error) => error.getStatus() === 409,
  );
});

test("should select the new approved stack when a different recommendation replaces a failed delivery", async (t) => {
  // Arrange
  const { target, state, mockGenerator } = serviceFixture(t);
  state.current = {
    ...input,
    stack: manualStack,
    files,
    status: "FAILED",
    generationInput: { recommendationId: "old", alternativeId: "old" },
  };
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(state.saved.stack, frontendStack);
  assert.equal(mockGenerator.generate.mock.callCount(), 1);
});

test("should preserve a published repository's stack even when the new approval suggests another stack", async (t) => {
  // Arrange
  const { target, state, mockGenerator, mockProvider } = serviceFixture(t);
  state.current = {
    ...input,
    stack: manualStack,
    files,
    status: "PUBLISHED",
    repositoryId: 1n,
    commitSha: "a".repeat(40),
  };
  // Act
  await target.prepare(ownerId, projectId, input);
  // Assert
  assert.deepEqual(state.saved.stack, manualStack);
  assert.equal(state.saved.deliveryMode, "TERRAFORM_PR");
  assert.equal(mockProvider.complete.mock.callCount(), 0);
  assert.equal(mockGenerator.generate.mock.callCount(), 0);
});

test("should reject invalid approved metadata without replacing it with IA defaults", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockRepository, mockGenerator } =
    serviceFixture(t);
  state.alternative.architectureSpec.codebaseStack = {
    ...frontendStack,
    frontend: "angular",
  };
  // Act / Assert
  await assert.rejects(
    target.prepare(ownerId, projectId, input),
    (error) => error.getResponse().code === "CODEBASE_STACK_UNRESOLVED",
  );
  assert.equal(mockProvider.complete.mock.callCount(), 0);
  assert.equal(mockGenerator.generate.mock.callCount(), 0);
  assert.equal(mockRepository.save.mock.callCount(), 0);
});

test("should request proposal revision on unsupported legacy output without repeated paid calls", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockRepository } = serviceFixture(t);
  state.alternative.architectureSpec = architecture;
  mockProvider.complete = t.mock.fn(async () => ({
    message: { content: '{"error":"unsupported_stack"}' },
  }));
  // Act / Assert
  await assert.rejects(
    target.prepare(ownerId, projectId, input),
    (error) => error.getResponse().code === "CODEBASE_STACK_UNRESOLVED",
  );
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(mockRepository.save.mock.callCount(), 0);
});

test("should return an actionable temporary error when the legacy IA provider is unavailable", async (t) => {
  // Arrange
  const { target, state, mockProvider, mockRepository } = serviceFixture(t);
  state.alternative.architectureSpec = architecture;
  mockProvider.complete = t.mock.fn(async () => {
    throw new Error("provider unavailable");
  });
  // Act / Assert
  await assert.rejects(
    target.prepare(ownerId, projectId, input),
    (error) =>
      error.getStatus() === 503 &&
      error.getResponse().code === "CODEBASE_STACK_UNAVAILABLE",
  );
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(mockRepository.save.mock.callCount(), 0);
});

test("should persist codebase choices with both priced and unpriced approvals without requiring Terraform resource metadata", async (t) => {
  // Arrange
  const profile = {
    productType: "Landing",
    stack: ["React", "Vite"],
    codebaseStack: frontendStack,
    estimatedUsers: 100,
    monthlyBudget: 100,
    requirements: ["Static SPA"],
    summary: "Landing page React estática sem backend",
    assumptions: ["Sem dados persistentes"],
  };
  const priced = planSchema.parse({
    ...profile,
    items: [{ priceId: installationId, quantity: 1, justification: "Logs" }],
  });
  const unpriced = unpricedPlanSchema.parse({
    ...profile,
    ...architecture,
    pricingStatus: "UNESTIMATED",
  });
  const mockClient = {
    recommendation: { create: t.mock.fn(), update: async () => ({}) },
  };
  const target = new RecommendationsRepository({});
  // Act
  await target.createConfirmed(
    "profile",
    "rec",
    "draft",
    priced,
    { currency: "USD", monthlyCost: "1", items: [] },
    "test",
    mockClient,
  );
  await target.createConfirmedUnpriced(
    "profile",
    "rec",
    "draft",
    unpriced,
    "test",
    mockClient,
  );
  // Assert
  assert.deepEqual(
    mockClient.recommendation.create.mock.calls[0].arguments[0].data
      .alternatives.create.architectureSpec,
    { provider: "aws", codebaseStack: frontendStack },
  );
  assert.deepEqual(
    mockClient.recommendation.create.mock.calls[1].arguments[0].data
      .alternatives.create.architectureSpec,
    { ...architecture, codebaseStack: frontendStack },
  );
});

test("should load the registered profile belonging to the confirmed recommendation and owner", async (t) => {
  // Arrange
  const mockDb = {
    demandProfile: { findFirst: t.mock.fn(async () => legacyContext.profile) },
  };
  const target = new CodebaseRepository(mockDb);
  // Act
  const actual = await target.guidedProfile(
    ownerId,
    projectId,
    recommendationId,
  );
  // Assert
  assert.deepEqual(actual, legacyContext.profile);
  assert.deepEqual(mockDb.demandProfile.findFirst.mock.calls[0].arguments[0], {
    where: {
      projectId,
      project: { ownerId, archivedAt: null, origin: "GREENFIELD" },
      recommendations: { some: { id: recommendationId, status: "CONCLUIDA" } },
    },
    select: { productType: true, stack: true, requirements: true },
  });
});
