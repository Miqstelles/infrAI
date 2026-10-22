import { createMaintenanceContext } from "../dist/database/maintenance-context.js";
import "reflect-metadata";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { AgentService } from "../dist/agent/agent.service.js";
import { ProjectsController } from "../dist/agent/projects.controller.js";

// Refuse production/dev URLs: only the dedicated disposable database is allowed.
const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Start the documented disposable test container first.",
);
const { repositories, disconnect } = createMaintenanceContext(url);
after(disconnect);

async function fixture(overrides = {}) {
  const ownerId = randomUUID();
  const outsiderId = randomUUID();
  for (const id of [ownerId, outsiderId]) {
    await repositories.identity.upsertUser({
      id,
      email: `${id}@example.test`,
      name: "Test user",
    });
  }
  const project = await repositories.projects.seedCreateProject({
    data: {
      ownerId,
      name: "Private test project",
      description: "Aplicação web de teste.",
    },
  });
  const provider = await repositories.catalog.seedCreateCloudProvider({
    data: { name: "Test provider", slug: randomUUID() },
  });
  const cloudService = await repositories.catalog.seedCreateCloudService({
    data: {
      providerId: provider.id,
      name: randomUUID(),
      slug: randomUUID(),
      category: "COMPUTACAO",
      description: "Monthly compute",
      useCases: [],
      limitations: [],
    },
  });
  const price = await repositories.catalog.seedCreateServicePrice({
    data: {
      cloudServiceId: cloudService.id,
      region: "local",
      currency: "USD",
      billingUnit: "instancia-mes",
      unitPrice: "10.5",
      validFrom: new Date("2020-01-01"),
      collectedAt: new Date("2026-09-01"),
      sourceUrl: "https://example.test/prices",
    },
  });
  const plan = {
    connections: [],
    productType: "Aplicação web",
    stack: ["Node.js"],
    estimatedUsers: 100,
    monthlyBudget: 30,
    requirements: ["HTTPS"],
    summary: "Uma instância para validar o MVP.",
    assumptions: ["Carga pequena a validar"],
    items: [
      {
        priceId: price.id,
        quantity: 2,
        justification: "Duas instâncias no mês.",
      },
    ],
  };
  const config = new AgentConfig(
    new ConfigService({
      AGENT_ENABLED: "true",
      GLM_API_KEY: "test-only",
      ...overrides,
    }),
  );
  const tools = new AgentTools(repositories.agent, repositories.projects);
  let requests = 0;
  const mockProvider = {
    complete: async () => {
      const step = requests++ % 4;
      return {
        message:
          step === 3
            ? {
                role: "assistant",
                content: "Revise a proposta e confirme pelo botão.",
              }
            : {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: randomUUID(),
                    type: "function",
                    function: {
                      name: [
                        "consultar_projeto",
                        "buscar_catalogo",
                        "propor_plano",
                      ][step],
                      arguments: JSON.stringify(
                        step === 2
                          ? plan
                          : step === 1
                            ? { query: cloudService.name }
                            : {},
                      ),
                    },
                  },
                ],
              },
        usage: { prompt_tokens: 50, completion_tokens: 20 },
      };
    },
  };
  const runner = new AgentRunner(mockProvider, tools, config);
  const target = new AgentService(repositories.agent, config, tools, runner);
  const session = await target.createSession(ownerId, project.id);
  return {
    ownerId,
    outsiderId,
    project,
    price,
    plan,
    config,
    tools,
    target,
    session,
    requests: () => requests,
  };
}

test("should persist safe validation feedback and a corrected draft without confirming it", async () => {
  // GIVEN: a real project with a provider that first omits the required resources.
  const f = await fixture();
  const tools = new AgentTools(repositories.agent, repositories.projects);
  const { items, ...profile } = f.plan;
  const plan = {
    connections: [],
    ...profile,
    pricingStatus: "UNESTIMATED",
    provider: "aws",
    services: [
      { slug: "amazon-ec2", quantity: 1, justification: "Hospedar aplicação." },
    ],
    resources: [
      {
        type: "aws_instance",
        name: "web",
        quantity: 1,
        purpose: "Hospedar aplicação.",
        dependsOn: [],
      },
    ],
  };
  let calls = 0;
  const mockProvider = {
    complete: async () => {
      calls++;
      return {
        usage: { prompt_tokens: 10, completion_tokens: 10 },
        message:
          calls === 3
            ? { role: "assistant", content: "Revise a arquitetura." }
            : {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: String(calls),
                    type: "function",
                    function: {
                      name: "propor_arquitetura_sem_custo",
                      arguments: JSON.stringify(
                        calls === 1
                          ? {
                              ...plan,
                              resources: undefined,
                              PRIVATE_SENTINEL: "secret",
                            }
                          : plan,
                      ),
                    },
                  },
                ],
              },
      };
    },
  };
  const target = new AgentService(
    repositories.agent,
    f.config,
    tools,
    new AgentRunner(mockProvider, tools, f.config),
  );
  // WHEN: one user message runs through both attempts and persistence.
  const result = await target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Proponha AWS.",
  });
  // THEN: only the corrected draft is reviewable, rejected input is not persisted.
  assert.equal(result.turns[0].status, "COMPLETED");
  assert.equal(result.turns[0].stopReason, "final_answer");
  assert.equal(result.turns[0].calls[0].result.error, "TOOL_INPUT_INVALID");
  assert.equal(result.turns[0].calls[0].result.issues[0].field, "resources");
  assert.deepEqual(result.draft.plan, plan);
  assert.equal(result.confirmedRecommendationId, null);
  assert.equal(result.lockedUntil, null);
  assert.equal(calls, 3);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
  assert.equal(
    await repositories.projects.countDemandProfiles({
      where: { projectId: f.project.id },
    }),
    0,
  );
});

test("should persist trajectory and draft without writing domain records", async () => {
  // GIVEN a private project and real catalog
  const f = await fixture();
  // WHEN the bounded runner completes using a stubbed provider
  const result = await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  });
  // THEN only draft and sanitized trajectory are stored
  assert.equal(result.turns[0].stopReason, "final_answer");
  assert.equal(result.turns[0].calls.length, 3);
  assert.equal(result.turns[0].inputTokens, 200);
  assert.equal(result.draft.quote.monthlyCost, "21.0000");
  assert.equal(result.reservedTokens, 0);
  assert.equal(
    await repositories.projects.countDemandProfiles({
      where: { projectId: f.project.id },
    }),
    0,
  );
  assert.equal(result.lockedUntil, null);
});
test("should deny another user on sessions, tools and projects", async () => {
  const f = await fixture();
  const projects = new ProjectsController(
    repositories.projects,
    repositories.catalog,
  );
  await assert.rejects(f.target.getSession(f.outsiderId, f.session.id), {
    status: 404,
  });
  await assert.rejects(
    f.target.message(f.outsiderId, f.session.id, {
      requestId: randomUUID(),
      message: "Read secret project",
    }),
    { status: 404 },
  );
  await assert.rejects(
    f.tools.execute(
      "consultar_projeto",
      {},
      f.outsiderId,
      f.project.id,
      new AbortController().signal,
    ),
    { status: 404 },
  );
  await assert.rejects(projects.get({ id: f.outsiderId }, f.project.id), {
    status: 404,
  });
  assert.deepEqual((await projects.list({ id: f.outsiderId })).projects, []);
  assert.equal(f.requests(), 0);
});
test("should replay identical request without additional model calls", async () => {
  const f = await fixture();
  const input = {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  };
  await f.target.message(f.ownerId, f.session.id, input);
  const result = await f.target.message(f.ownerId, f.session.id, input);
  assert.equal(f.requests(), 4);
  assert.equal(result.turns.length, 1);
  assert.equal(result.reservedTokens, 0);
});
test("should reject reused request ID with different input", async () => {
  const f = await fixture();
  const input = {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  };
  await f.target.message(f.ownerId, f.session.id, input);
  await assert.rejects(
    f.target.message(f.ownerId, f.session.id, {
      ...input,
      message: "Outra solicitação",
    }),
    { status: 409 },
  );
  assert.equal(f.requests(), 4);
});
test("should atomically confirm once under concurrent double-clicks", async () => {
  const f = await fixture();
  const draft = await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  });
  const results = await Promise.all([
    f.target.confirm(f.ownerId, f.session.id, draft.draftId),
    f.target.confirm(f.ownerId, f.session.id, draft.draftId),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(
    await repositories.projects.countDemandProfiles({
      where: { projectId: f.project.id },
    }),
    1,
  );
  const recommendation = await repositories.recommendations.findWithItems({
    where: { id: results[0].recommendationId },
    include: { alternatives: { include: { items: true } } },
  });
  assert.equal(recommendation.status, "CONCLUIDA");
  assert.equal(
    recommendation.alternatives[0].estimatedMonthlyCost.toString(),
    "21",
  );
  assert.equal(
    recommendation.alternatives[0].items[0].appliedPriceId,
    f.price.id,
  );
  assert.equal(
    (await f.target.getSession(f.ownerId, f.session.id)).status,
    "CLOSED",
  );
});
test("should reject stale draft confirmation", async () => {
  const f = await fixture();
  await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  });
  await assert.rejects(
    f.target.confirm(f.ownerId, f.session.id, randomUUID()),
    { status: 409 },
  );
  assert.equal(
    await repositories.projects.countDemandProfiles({
      where: { projectId: f.project.id },
    }),
    0,
  );
});
test("should reject confirmation when a catalog service is deactivated", async () => {
  const f = await fixture();
  const draft = await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Proponha uma arquitetura.",
  });
  await repositories.catalog.updateServiceForMaintenance({
    where: { id: f.price.cloudServiceId },
    data: { active: false },
  });
  await assert.rejects(
    f.target.confirm(f.ownerId, f.session.id, draft.draftId),
    { status: 400 },
  );
  assert.equal(
    await repositories.projects.countDemandProfiles({
      where: { projectId: f.project.id },
    }),
    0,
  );
});
test("should allow messages across sessions regardless of retired daily quota", async () => {
  // GIVEN: an existing deployment still configured with the old daily budget.
  const f = await fixture({ AGENT_DAILY_TOKEN_BUDGET: "60000" });
  await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Primeiro turno",
  });
  const second = await f.target.createSession(f.ownerId, f.project.id);
  // WHEN: another session requests a turn on the same day.
  const result = await f.target.message(f.ownerId, second.id, {
    requestId: randomUUID(),
    message: "Segundo turno",
  });
  // THEN: the turn completes without reserving a cumulative quota.
  assert.equal(result.turns[0].stopReason, "final_answer");
  assert.equal(result.lockedUntil, null);
  assert.equal(
    (await f.target.getSession(f.ownerId, second.id)).reservedTokens,
    0,
  );
  assert.equal(f.requests(), 8);
});
test("should create more than thirty conversations on the same day", async () => {
  // GIVEN: thirty conversations already created today, including the fixture session.
  const f = await fixture();
  for (let i = 1; i < 30; i++) {
    await f.target.createSession(f.ownerId, f.project.id);
  }
  // WHEN: creating the thirty-first conversation.
  const result = await f.target.createSession(f.ownerId, f.project.id);
  // THEN: it is available to its owner without calling the model.
  const session = await f.target.getSession(f.ownerId, result.id);
  assert.equal(session.id, result.id);
  assert.equal(session.projectId, f.project.id);
  assert.equal(session.status, "ACTIVE");
  assert.equal(f.requests(), 0);
});
test("should allow a turn with exhausted historical session reservations", async () => {
  // GIVEN: a session already beyond the former cumulative token budget.
  const f = await fixture();
  await repositories.agent.updateSessionForMaintenance({
    where: { id: f.session.id },
    data: { reservedTokens: 2000000000 },
  });
  // WHEN: asking for another turn without resetting historical counters.
  const result = await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Continuar",
  });
  // THEN: historical usage neither blocks nor gets incremented.
  assert.equal(result.turns[0].stopReason, "final_answer");
  assert.equal(result.reservedTokens, 2000000000);
  assert.equal(result.lockedUntil, null);
  assert.equal(f.requests(), 4);
});
test("should reject concurrent session execution before calling model", async () => {
  const f = await fixture();
  await repositories.agent.updateSessionForMaintenance({
    where: { id: f.session.id },
    data: { lockedUntil: new Date(Date.now() + 60000), leaseId: randomUUID() },
  });
  await assert.rejects(
    f.target.message(f.ownerId, f.session.id, {
      requestId: randomUUID(),
      message: "Oi",
    }),
    { status: 409 },
  );
  assert.equal(f.requests(), 0);
});
test("should recover expired lease without changing historical reservations", async () => {
  const f = await fixture();
  await repositories.agent.updateSessionForMaintenance({
    where: { id: f.session.id },
    data: {
      lockedUntil: new Date(0),
      leaseId: randomUUID(),
      reservedTokens: 60000,
    },
  });
  await repositories.agent.createTurnForMaintenance({
    data: {
      sessionId: f.session.id,
      requestId: randomUUID(),
      userMessage: "Crashed turn",
      model: "stub",
      promptVersion: "test",
      toolsVersion: "test",
    },
  });
  const result = await f.target.message(f.ownerId, f.session.id, {
    requestId: randomUUID(),
    message: "Continuar",
  });
  assert.equal(result.turns[0].status, "FAILED");
  assert.equal(result.turns[0].stopReason, "interrupted");
  assert.equal(result.reservedTokens, 60000);
  assert.equal(result.lockedUntil, null);
});
test("should deny browser roles direct writes to the agent tables", async () => {
  const rows = await repositories.agent.browserPrivileges();
  assert.deepEqual(rows, [{ can_insert: false, can_read: false }]);
});

test("should renew only the current owner's unexpired lease", async () => {
  // GIVEN: an active turn whose lease is close to expiration.
  const f = await fixture();
  const leaseId = randomUUID();
  const claimed = await repositories.agent.claimTurn(
    f.ownerId,
    f.session.id,
    { requestId: randomUUID(), message: "Consulta longa" },
    leaseId,
    f.config,
  );
  await repositories.agent.updateSessionForMaintenance({
    where: { id: f.session.id },
    data: { lockedUntil: new Date(Date.now() + 5000) },
  });
  // WHEN: renewing with the valid owner and fencing token.
  const renewed = await repositories.agent.renewLease(
    f.ownerId,
    f.session.id,
    leaseId,
  );
  // THEN: it extends the lease, but wrong owners/tokens cannot renew it.
  assert.equal(renewed.count, 1);
  const session = await repositories.agent.getSession(f.ownerId, f.session.id);
  assert.ok(session.lockedUntil.getTime() > Date.now() + 60000);
  assert.equal(
    (await repositories.agent.renewLease(f.outsiderId, f.session.id, leaseId))
      .count,
    0,
  );
  assert.equal(
    (await repositories.agent.renewLease(f.ownerId, f.session.id, randomUUID()))
      .count,
    0,
  );
  await repositories.agent.updateSessionForMaintenance({
    where: { id: f.session.id },
    data: { lockedUntil: new Date(0) },
  });
  assert.equal(
    (await repositories.agent.renewLease(f.ownerId, f.session.id, leaseId))
      .count,
    0,
  );
  await repositories.agent.failTurn(
    f.ownerId,
    f.session.id,
    leaseId,
    claimed.turn.id,
  );
});

test("should keep the latest turn visible after forty historical turns", async () => {
  // GIVEN: a conversation longer than the old retrieval ceiling.
  const f = await fixture();
  for (let index = 0; index < 41; index++) {
    await repositories.agent.createTurnForMaintenance({
      data: {
        sessionId: f.session.id,
        requestId: randomUUID(),
        userMessage: `Mensagem ${index}`,
        answer: `Resposta ${index}`,
        status: "COMPLETED",
        model: "stub",
        promptVersion: "test",
        toolsVersion: "test",
        createdAt: new Date(1000 + index),
      },
    });
  }
  // WHEN: retrieving the conversation.
  const session = await repositories.agent.getSession(f.ownerId, f.session.id);
  // THEN: the latest answer is not silently hidden.
  assert.equal(session.turns.length, 41);
  assert.equal(session.turns.at(-1).answer, "Resposta 40");
});
