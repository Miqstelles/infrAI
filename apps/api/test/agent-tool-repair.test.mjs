import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { ForbiddenException } from "@nestjs/common";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import {
  toolSchemas,
  unpricedPlanSchema,
  parseInput,
} from "../dist/agent/agent.contracts.js";
import {
  parseToolInput,
  ToolInputError,
} from "../dist/agent/tool-validation.js";

const name = "propor_arquitetura_sem_custo";
const plan = {
  productType: "Aplicação web",
  stack: ["Next.js"],
  estimatedUsers: 10,
  monthlyBudget: 20,
  requirements: ["Pico de 10 usuários simultâneos; média de 3."],
  summary: "Hospedagem AWS com banco existente externo.",
  assumptions: ["Banco já hospedado; não criar outro banco."],
  pricingStatus: "UNESTIMATED",
  provider: "aws",
  services: [
    { slug: "amazon-ec2", quantity: 1, justification: "Aplicação web." },
  ],
  resources: [
    {
      type: "aws_instance",
      name: "web",
      quantity: 1,
      purpose: "Aplicação web.",
      dependsOn: [],
    },
  ],
};
const call = (id, args, tool = name) => ({
  id,
  type: "function",
  function: {
    name: tool,
    arguments: typeof args === "string" ? args : JSON.stringify(args),
  },
});
const response = (calls, content = null) => ({
  message: {
    role: "assistant",
    content,
    ...(calls ? { tool_calls: calls } : {}),
  },
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
function fixture(t, responses, overrides = {}, readerOverrides = {}) {
  const reader = {
    project: t.mock.fn(async () => ({ id: "project" })),
    catalog: t.mock.fn(async () => []),
    ...readerOverrides,
  };
  const tools = new AgentTools(
    { readContext: (work) => work(reader) },
    { assertOwned: (ownerId, projectId) => reader.project(ownerId, projectId) },
    {},
  );
  const mockExecute = t.mock.method(tools, "execute");
  const snapshots = [];
  const mockProvider = {
    complete: t.mock.fn(async (messages, _signal, availableTools) => {
      snapshots.push(structuredClone({ messages, availableTools }));
      assert.ok(responses.length, "Unexpected model call");
      return responses.shift();
    }),
  };
  const config = new AgentConfig(
    new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test-only" }),
  );
  const target = new AgentRunner(mockProvider, tools, {
    ...config,
    ...overrides,
  });
  return { target, mockProvider, mockExecute, reader, snapshots };
}
const run = (target, signal = new AbortController().signal) =>
  target.run(
    "owner",
    "project",
    [],
    "Banco já hospedado. Máximo 10 simultâneos, média 3. Proponha AWS.",
    signal,
  );

for (const [label, broken, field, rule] of [
  [
    "missing resources",
    { ...plan, resources: undefined },
    "resources",
    "invalid_type",
  ],
  ["wrong provider", { ...plan, provider: "AWS" }, "provider", "invalid_value"],
  [
    "wrong quantity",
    { ...plan, resources: [{ ...plan.resources[0], quantity: "1" }] },
    "resources.0.quantity",
    "invalid_type",
  ],
  [
    "external dependency",
    {
      ...plan,
      resources: [
        { ...plan.resources[0], dependsOn: ["aws_db_instance.existing"] },
      ],
    },
    "resources.0.dependsOn.0",
    "unknown_dependency",
  ],
  [
    "cyclic dependency",
    {
      ...plan,
      resources: [{ ...plan.resources[0], dependsOn: ["aws_instance.web"] }],
    },
    "resources",
    "cyclic_dependencies",
  ],
  [
    "duplicate resources",
    { ...plan, resources: [...plan.resources, ...plan.resources] },
    "resources",
    "duplicate_resources",
  ],
])
  test(`should repair ${label} using the real tool schema`, async (t) => {
    // Arrange
    const { target, mockProvider, snapshots } = fixture(t, [
      response([call("bad", broken)]),
      response([call("fixed", plan)]),
      response(undefined, "Revise a arquitetura antes de confirmar."),
    ]);
    // Act
    const result = await run(target);
    // Assert
    assert.equal(result.stopReason, "final_answer");
    assert.deepEqual(result.draft, {
      plan,
      quote: null,
      requiresConfirmation: true,
    });
    assert.deepEqual(result.calls[0].arguments, { rejected: true });
    assert.equal(result.calls[0].result.error, "TOOL_INPUT_INVALID");
    assert.equal(result.calls[0].result.issues[0].field, field);
    assert.equal(result.calls[0].result.issues[0].rule, rule);
    const feedback = snapshots[1].messages.find(
      (m) => m.tool_call_id === "bad",
    );
    assert.deepEqual(JSON.parse(feedback.content), result.calls[0].result);
    assert.equal(mockProvider.complete.mock.callCount(), 3);
    assert.deepEqual(snapshots[2].availableTools, []);
    assert.equal(result.inputTokens, 30);
  });

test("should repair malformed JSON without persisting its contents", async (t) => {
  // Arrange
  const { target, mockExecute } = fixture(t, [
    response([call("bad", '{"secret":"PRIVATE_SENTINEL",')]),
    response([call("fixed", plan)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.calls[0].result.issues[0].rule, "invalid_json");
  assert.equal(mockExecute.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
});

test("should allow repeated corrections until the proposal is valid", async (t) => {
  // Arrange
  const bad = { ...plan, provider: "AWS" };
  const { target, mockProvider } = fixture(t, [
    ...Array.from({ length: 12 }, (_, i) => response([call(String(i), bad)])),
    response([call("fixed", plan)]),
    response(undefined, "Revise a proposta."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(result.draft.plan, plan);
  assert.equal(mockProvider.complete.mock.callCount(), 14);
  assert.equal(result.calls.length, 13);
  assert.equal(result.calls[11].result.retryable, true);
  assert.doesNotMatch(result.answer, /pergunta menor/);
});

test("should respond to every call in a recoverable batch before retrying", async (t) => {
  // Arrange
  const { target, snapshots } = fixture(t, [
    response([
      call("bad", { ...plan, provider: "AWS" }),
      call("catalog", {}, "buscar_catalogo"),
    ]),
    response([call("fixed", plan)]),
    response(undefined, "Revise."),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(
    snapshots[1].messages
      .filter((m) => m.role === "tool")
      .map((m) => m.tool_call_id),
    ["bad", "catalog"],
  );
});

test("should not claim a proposal succeeded if the model gives up repairing", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("bad", { ...plan, resources: undefined })]),
    response(undefined, "Sua proposta está aprovada!"),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "TOOL_INPUT_INVALID");
  assert.equal(result.draft, undefined);
  assert.match(result.answer, /resources/);
  assert.doesNotMatch(result.answer, /está aprovada/);
});

test("should keep a rejected context tool available and accept its correction without requiring a proposal", async (t) => {
  // Arrange
  const { target, snapshots, reader } = fixture(t, [
    response([call("bad", { extra: true }, "consultar_projeto")]),
    response([call("fixed", {}, "consultar_projeto")]),
    response(undefined, "Você quer manter o banco existente?"),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.answer, "Você quer manter o banco existente?");
  assert.equal(result.draft, undefined);
  assert.equal(
    snapshots[1].availableTools.some(
      (tool) => tool.function.name === "consultar_projeto",
    ),
    true,
  );
  assert.equal(
    snapshots[2].availableTools.some(
      (tool) => tool.function.name === "consultar_projeto",
    ),
    true,
  );
  assert.equal(reader.project.mock.callCount(), 2);
});

test("should keep cancellation terminal rather than retrying input errors", async (t) => {
  // Arrange
  const controller = new AbortController();
  const { target, mockProvider } = fixture(
    t,
    [response([call("proposal", plan)])],
    {},
    {
      project: async () => {
        controller.abort();
        throw ToolInputError.invalidJson();
      },
    },
  );
  // Act
  const result = await run(target, controller.signal);
  // Assert
  assert.equal(result.stopReason, "cancelled");
  assert.equal(result.draft, undefined);
  assert.equal(mockProvider.complete.mock.callCount(), 1);
});

for (const [label, error, code] of [
  [
    "authorization",
    new ForbiddenException("PRIVATE_SENTINEL"),
    "TOOL_REJECTED",
  ],
  ["database", new Error("postgresql://PRIVATE_SENTINEL"), "TOOL_UNAVAILABLE"],
])
  test(`should not retry ${label} failures as model input errors`, async (t) => {
    // Arrange
    const { target, mockProvider } = fixture(
      t,
      [response([call("proposal", plan)])],
      {},
      {
        project: async () => {
          throw error;
        },
      },
    );
    // Act
    const result = await run(target);
    // Assert
    assert.equal(result.stopReason, code);
    assert.equal(result.draft, undefined);
    assert.equal(mockProvider.complete.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SENTINEL/);
  });

test("should keep unknown tools blocked without model repair", async (t) => {
  // Arrange
  const { target, mockProvider } = fixture(t, [
    response([call("bad", {}, "run_sql")]),
  ]);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "TOOL_REJECTED");
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(result.draft, undefined);
});

test("should ignore the removed tool limit while repairing input", async (t) => {
  // Arrange
  const { target, mockExecute, snapshots } = fixture(
    t,
    [
      response([call("bad", { ...plan, provider: "AWS" })]),
      response([call("fixed", plan)]),
      response(undefined, "Revise a proposta."),
    ],
    { maxTools: 1 },
  );
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(result.draft.plan, plan);
  assert.equal(mockExecute.mock.callCount(), 2);
  assert.equal(
    snapshots[1].availableTools.some((tool) => tool.function.name === name),
    true,
  );
});

test("should bound diagnostics and exclude unknown keys and raw values", () => {
  // Arrange
  const bad = {
    ...plan,
    PRIVATE_SENTINEL: "postgresql://secret",
    resources: Array.from({ length: 30 }, () => ({
      ...plan.resources[0],
      quantity: "PRIVATE_SENTINEL",
    })),
  };
  // Act / Assert
  assert.throws(
    () => parseToolInput(toolSchemas[name], bad),
    (error) => {
      assert.ok(error instanceof ToolInputError);
      assert.equal(error.issues.length, 12);
      assert.doesNotMatch(
        JSON.stringify(error.getResponse()),
        /PRIVATE_SENTINEL|postgresql/,
      );
      return true;
    },
  );
});

test("should preserve legacy draft reading but require resources for new tool proposals", () => {
  // Arrange
  const { resources, ...legacy } = plan;
  // Act / Assert
  assert.deepEqual(parseInput(unpricedPlanSchema, legacy), legacy);
  assert.throws(() => parseToolInput(toolSchemas[name], legacy), {
    code: "TOOL_INPUT_INVALID",
  });
});
