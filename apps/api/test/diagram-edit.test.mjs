import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  diagramEditInput,
  editedDiagramDraft,
} from "../dist/agent/diagram-edit.js";
import { AgentRepository } from "../dist/agent/agent.repository.js";
import { RecommendationsRepository } from "../dist/recommendations/recommendations.repository.js";

const ownerId = randomUUID();
const resource = (name) => ({
  type: "aws_lambda_function",
  name,
  quantity: 1,
  purpose: `Executa ${name}`,
  dependsOn: [],
});
const plan = {
  productType: "API",
  stack: ["Node.js"],
  estimatedUsers: 100,
  monthlyBudget: 0,
  summary: "API para processar mensagens.",
  assumptions: ["Volume a confirmar"],
  requirements: ["HTTPS"],
  provider: "aws",
  pricingStatus: "UNESTIMATED",
  services: [{ slug: "aws-lambda", quantity: 1, justification: "API" }],
  resources: [resource("api")],
  connections: [
    {
      from: "users",
      to: "aws_lambda_function.api",
      kind: "request",
      label: "HTTPS",
    },
  ],
};
function fixture(overrides = {}) {
  const source = {
    id: randomUUID(),
    projectId: randomUUID(),
    ownerId,
    status: "ACTIVE",
    draftId: randomUUID(),
    confirmedRecommendationId: null,
    lockedUntil: null,
    draft: { plan: structuredClone(plan), quote: null, model: "glm-5.3-flash" },
    ...overrides,
  };
  const stored = new Map([[source.id, structuredClone(source)]]);
  const audit = [];
  const alternative = {
    id: randomUUID(),
    architectureSpec: {
      provider: "aws",
      resources: structuredClone(plan.resources),
      connections: structuredClone(plan.connections),
      codebaseStack: { preserved: true },
    },
  };
  let stale = false;
  const mockTx = {
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
    agentSession: {
      findFirst: async ({ where }) =>
        where.id
          ? where.ownerId === ownerId
            ? structuredClone(stored.get(where.id))
            : null
          : { id: stale ? randomUUID() : source.id },
      update: async ({ where, data }) => {
        const next = { ...stored.get(where.id), ...data };
        stored.set(where.id, next);
        return { id: next.id };
      },
      create: async ({ data }) => {
        const next = {
          id: randomUUID(),
          status: "ACTIVE",
          confirmedRecommendationId: null,
          ...data,
        };
        stored.set(next.id, next);
        return { id: next.id };
      },
    },
    agentTurn: {
      create: async ({ data }) => {
        audit.push(data);
        return data;
      },
    },
    architectureAlternative: {
      findMany: async () => [alternative],
      update: async ({ data }) => Object.assign(alternative, data),
    },
  };
  const target = new AgentRepository(
    { $transaction: async (work) => work(mockTx) },
    {},
    {},
    {},
  );
  const input = {
    draftId: source.draftId,
    diagramRevision: null,
    resources: structuredClone(plan.resources),
    connections: structuredClone(plan.connections),
    layout: { overview: { users: { x: 200, y: 300 } } },
  };
  return {
    target,
    source,
    input,
    stored,
    audit,
    alternative,
    setStale: () => {
      stale = true;
    },
  };
}

test("should validate endpoints, replicas, dependencies, layout bounds and strict input", () => {
  // Arrange
  const { input } = fixture();
  const target = diagramEditInput;
  // Act / Assert
  assert.deepEqual(target.parse(input), input);
  assert.equal(
    target.safeParse({
      ...input,
      layout: {
        overview: { "legacy:apprunner:AWS App Runner": { x: 200, y: 300 } },
      },
    }).success,
    true,
  );
  assert.equal(
    target.safeParse({
      ...input,
      connections: [
        { ...input.connections[0], to: "aws_lambda_function.missing" },
      ],
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({
      ...input,
      connections: [input.connections[0], input.connections[0]],
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({
      ...input,
      resources: [
        { ...resource("api"), dependsOn: ["aws_lambda_function.api"] },
      ],
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({
      ...input,
      layout: { overview: { users: { x: -1, y: 0 } } },
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({
      ...input,
      layout: {
        overview: Object.fromEntries(
          Array.from({ length: 102 }, (_, i) => [`node${i}`, { x: 0, y: 0 }]),
        ),
      },
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({
      ...input,
      layout: { overview: { users: { x: Infinity, y: 0 } } },
    }).success,
    false,
  );
  assert.equal(
    target.safeParse({ ...input, ownerId: randomUUID() }).success,
    false,
  );
});

test("should discard stale quotes on manual architecture changes while preserving requirements and stack", () => {
  // Arrange
  const { input } = fixture();
  const { services: _services, pricingStatus: _status, ...profile } = plan;
  const previous = {
    plan: {
      ...profile,
      items: [
        { priceId: randomUUID(), quantity: 1, justification: "Preço anterior" },
      ],
    },
    quote: { monthlyCost: "99" },
    model: "glm",
  };
  input.resources.push(resource("worker"));
  // Act
  const target = editedDiagramDraft(previous, input);
  // Assert
  assert.equal(target.architectureChanged, true);
  assert.equal(target.draft.quote, null);
  assert.equal(target.draft.plan.pricingStatus, "UNESTIMATED");
  assert.equal("items" in target.draft.plan, false);
  assert.deepEqual(target.draft.plan.requirements, plan.requirements);
  assert.deepEqual(target.draft.plan.stack, plan.stack);
  assert.equal(target.draft.plan.resources.length, 2);
  assert.equal(previous.quote.monthlyCost, "99");
});

test("should copy saved positions into an approved recommendation alongside all resources", async () => {
  // Arrange
  const { input } = fixture();
  const target = new RecommendationsRepository({});
  let recorded;
  const mockClient = {
    recommendation: {
      create: async (args) => {
        recorded = args.data;
      },
      update: async () => ({ status: "CONCLUIDA" }),
    },
  };
  // Act
  await target.createConfirmedUnpriced(
    randomUUID(),
    randomUUID(),
    randomUUID(),
    plan,
    "manual",
    mockClient,
    input.layout,
  );
  // Assert
  assert.deepEqual(
    recorded.alternatives.create.architectureSpec.diagramLayout,
    input.layout,
  );
  assert.deepEqual(
    recorded.alternatives.create.architectureSpec.resources,
    plan.resources,
  );
  assert.deepEqual(
    recorded.alternatives.create.architectureSpec.connections,
    plan.connections,
  );
});

test("should keep a confirmed recommendation and draft version for layout-only saves", async () => {
  // Arrange
  const { target, source, input, stored, audit, alternative } = fixture({
    status: "CLOSED",
    confirmedRecommendationId: randomUUID(),
  });
  // Act
  const id = await target.editDiagram(ownerId, source.id, input);
  // Assert
  assert.equal(id, source.id);
  assert.equal(stored.size, 1);
  assert.equal(stored.get(id).draftId, source.draftId);
  assert.equal(
    stored.get(id).confirmedRecommendationId,
    source.confirmedRecommendationId,
  );
  assert.deepEqual(stored.get(id).draft.plan, source.draft.plan);
  assert.deepEqual(alternative.architectureSpec.diagramLayout, input.layout);
  assert.deepEqual(alternative.architectureSpec.codebaseStack, {
    preserved: true,
  });
  assert.deepEqual(alternative.architectureSpec.resources, plan.resources);
  assert.deepEqual(audit, []);
});

test("should create a new unapproved session after an approved architecture changes", async () => {
  // Arrange
  const { target, source, input, stored, audit, alternative } = fixture({
    status: "CLOSED",
    confirmedRecommendationId: randomUUID(),
  });
  const approvedSpec = structuredClone(alternative.architectureSpec);
  input.resources.push(resource("worker"));
  // Act
  const id = await target.editDiagram(ownerId, source.id, input);
  // Assert
  assert.notEqual(id, source.id);
  assert.deepEqual(stored.get(source.id), source);
  assert.deepEqual(alternative.architectureSpec, approvedSpec);
  assert.equal(stored.get(id).confirmedRecommendationId, null);
  assert.equal(stored.get(id).status, "ACTIVE");
  assert.equal(stored.get(id).draft.model, "manual");
  assert.equal(audit[0].sessionId, id);
  assert.equal(audit[0].model, "manual");
});

test("should rotate the unapproved draft and reject an old editor without dropping the current data", async () => {
  // Arrange
  const { target, source, input, stored, audit } = fixture();
  input.resources[0].purpose = "Recebe pedidos HTTPS";
  // Act
  const id = await target.editDiagram(ownerId, source.id, input);
  const saved = structuredClone(stored.get(id));
  // Assert
  assert.equal(id, source.id);
  assert.notEqual(saved.draftId, source.draftId);
  assert.equal(saved.draft.plan.resources[0].purpose, "Recebe pedidos HTTPS");
  assert.equal(audit.length, 1);
  await assert.rejects(
    target.editDiagram(ownerId, source.id, input),
    /diagrama mudou/,
  );
  assert.deepEqual(stored.get(id), saved);
});

test("should reject stale layout revisions after another layout save", async () => {
  // Arrange
  const { target, source, input, stored } = fixture();
  // Act
  await target.editDiagram(ownerId, source.id, input);
  const saved = structuredClone(stored.get(source.id));
  // Assert
  await assert.rejects(
    target.editDiagram(ownerId, source.id, input),
    /diagrama mudou/,
  );
  assert.deepEqual(stored.get(source.id), saved);
});

test("should refuse other owners, a busy conversation, and an outdated conversation", async () => {
  // Arrange
  const normal = fixture();
  const busy = fixture({ lockedUntil: new Date(Date.now() + 60000) });
  const stale = fixture();
  stale.setStale();
  // Act / Assert
  await assert.rejects(
    normal.target.editDiagram(randomUUID(), normal.source.id, normal.input),
    /não encontrada/,
  );
  await assert.rejects(
    busy.target.editDiagram(ownerId, busy.source.id, busy.input),
    /Aguarde/,
  );
  await assert.rejects(
    stale.target.editDiagram(ownerId, stale.source.id, stale.input),
    /mais recente/,
  );
  assert.equal(normal.audit.length + busy.audit.length + stale.audit.length, 0);
});
