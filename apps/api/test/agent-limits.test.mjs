import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { AgentService } from "../dist/agent/agent.service.js";
import { GlmProvider } from "../dist/agent/glm.provider.js";

const config = () =>
  new AgentConfig(
    new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test-only" }),
  );
const response = (tool_calls, content = null) => ({
  message: {
    role: "assistant",
    content,
    ...(tool_calls ? { tool_calls } : {}),
  },
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
const call = (id, name, args = {}) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const run = (target, signal = new AbortController().signal) =>
  target.run("owner", "project", [], "Analise o projeto", signal);

test("should use bounded defaults for deadline and reasoning", () => {
  // Arrange / Act
  const target = config();
  // Assert
  assert.equal(target.timeoutMs, 120000);
  assert.equal(target.reasoningEffort, "low");
  assert.equal(target.maxModelCalls, 5);
  assert.equal(target.maxCatalogCalls, 2);
  assert.equal(target.maxTools, 8);
});

test("should omit tools and tool_choice when requesting final text", async (t) => {
  // Arrange
  const mockFetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [
        {
          message: { role: "assistant", content: "Qual é a carga esperada?" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    }),
  );
  const target = new GlmProvider(config());
  // Act
  const actual = await target.complete(
    [{ role: "user", content: "Analise" }],
    new AbortController().signal,
    [],
  );
  // Assert
  const body = JSON.parse(mockFetch.mock.calls[0].arguments[1].body);
  assert.equal(Object.hasOwn(body, "tools"), false);
  assert.equal(Object.hasOwn(body, "tool_choice"), false);
  assert.equal(body.reasoning_effort, "low");
  assert.equal(actual.message.content, "Qual é a carga esperada?");
  assert.equal(mockFetch.mock.callCount(), 1);
});

test("should cap six catalog searches in one batch and still finalize", async (t) => {
  // Arrange
  let request = 0;
  const mockProvider = {
    complete: t.mock.fn(async (_messages, _signal, tools) => {
      request++;
      if (request === 1)
        return response([
          call("project", "consultar_projeto"),
          ...Array.from({ length: 6 }, (_, i) =>
            call(`catalog-${i}`, "buscar_catalogo", { query: `query-${i}` }),
          ),
        ]);
      assert.deepEqual(tools, []);
      return response(
        undefined,
        "Preciso confirmar o volume de acessos antes de propor a arquitetura.",
      );
    }),
  };
  const mockTools = { execute: t.mock.fn(async () => []) };
  const target = new AgentRunner(mockProvider, mockTools, config());
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.equal(actual.calls.length, 3);
  assert.equal(mockTools.execute.mock.callCount(), 3);
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  const transcript = mockProvider.complete.mock.calls[1].arguments[0];
  assert.equal(
    transcript.filter((message) => message.role === "tool").length,
    7,
  );
  assert.equal(
    JSON.parse(
      transcript.find((message) => message.tool_call_id === "catalog-5")
        .content,
    ).error,
    "TOOL_LIMIT",
  );
});

test("should reuse equivalent JSON without executing a duplicate tool", async (t) => {
  // Arrange
  let request = 0;
  const mockProvider = {
    complete: t.mock.fn(async () => {
      request++;
      if (request === 1)
        return response([
          call("a", "simular_custo", { quantity: 1, price: { b: 2, a: 1 } }),
        ]);
      if (request === 2)
        return response([
          call("b", "simular_custo", { price: { a: 1, b: 2 }, quantity: 1 }),
        ]);
      return response(undefined, "Confira as premissas de utilização.");
    }),
  };
  const mockTools = {
    execute: t.mock.fn(async () => ({ monthlyCost: "10.0000" })),
  };
  const target = new AgentRunner(mockProvider, mockTools, config());
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.equal(mockTools.execute.mock.callCount(), 1);
  assert.equal(mockProvider.complete.mock.callCount(), 3);
  const finalRequest = mockProvider.complete.mock.calls[2].arguments;
  assert.deepEqual(finalRequest[2], []);
  assert.deepEqual(
    finalRequest[0]
      .filter((message) => message.role === "tool")
      .map((message) => message.content),
    ['{"monthlyCost":"10.0000"}', '{"monthlyCost":"10.0000"}'],
  );
});

test("should remove exhausted catalog tools while allowing a proposal", async (t) => {
  // Arrange
  let request = 0;
  const draft = {
    plan: { summary: "Plano validado" },
    quote: { monthlyCost: "10.0000" },
  };
  const mockProvider = {
    complete: t.mock.fn(async (_messages, _signal, tools) => {
      request++;
      if (request === 1)
        return response([
          call("a", "buscar_catalogo"),
          call("b", "buscar_catalogo", { query: "compute" }),
        ]);
      if (request === 2) {
        assert.equal(
          tools.some((tool) => tool.function.name === "buscar_catalogo"),
          false,
        );
        assert.equal(
          tools.some((tool) => tool.function.name === "propor_plano"),
          true,
        );
        return response([call("c", "propor_plano")]);
      }
      assert.deepEqual(tools, []);
      return response(undefined, "Revise a proposta antes de confirmar.");
    }),
  };
  const mockTools = {
    execute: t.mock.fn(async (name) => (name === "propor_plano" ? draft : [])),
  };
  const target = new AgentRunner(mockProvider, mockTools, config());
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.deepEqual(actual.draft, draft);
  assert.equal(mockTools.execute.mock.callCount(), 3);
  assert.equal(mockProvider.complete.mock.callCount(), 3);
});

test("should finish the last model call without allowing tools", async (t) => {
  // Arrange
  let request = 0;
  const mockProvider = {
    complete: t.mock.fn(async (_messages, _signal, tools) => {
      request++;
      if (request < 5)
        return response([
          call(String(request), "simular_custo", { attempt: request }),
        ]);
      assert.deepEqual(tools, []);
      return response(undefined, "Vamos revisar as premissas.");
    }),
  };
  const target = new AgentRunner(
    mockProvider,
    { execute: async () => ({}) },
    { ...config(), turnBudget: 200000 },
  );
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.equal(mockProvider.complete.mock.callCount(), 5);
  assert.equal(actual.calls.length, 4);
});

test("should request final text when entering the deadline reserve", async (t) => {
  // Arrange
  let now = 0;
  t.mock.method(Date, "now", () => now);
  let request = 0;
  const mockProvider = {
    complete: t.mock.fn(async (_messages, _signal, tools) => {
      request++;
      if (request === 1) {
        now = 90001;
        return response([call("a", "consultar_projeto")]);
      }
      assert.deepEqual(tools, []);
      return response(undefined, "Qual é a região dos usuários?");
    }),
  };
  const target = new AgentRunner(
    mockProvider,
    { execute: async () => ({}) },
    config(),
  );
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "final_answer");
  assert.equal(mockProvider.complete.mock.callCount(), 2);
});

test("should not exceed token budget to force a final answer", async (t) => {
  // Arrange
  const mockProvider = { complete: t.mock.fn() };
  const target = new AgentRunner(
    mockProvider,
    {},
    { ...config(), turnBudget: 1 },
  );
  // Act
  const actual = await run(target);
  // Assert
  assert.equal(actual.stopReason, "budget_exhausted");
  assert.equal(mockProvider.complete.mock.callCount(), 0);
});

test("should discard an unconfirmed draft if finalization times out", async () => {
  // Arrange
  const controller = new AbortController();
  let request = 0;
  const mockProvider = {
    complete: async () => {
      if (++request === 1) return response([call("a", "propor_plano")]);
      controller.abort();
      throw new Error("deadline");
    },
  };
  const target = new AgentRunner(
    mockProvider,
    { execute: async () => ({ plan: {}, quote: {} }) },
    config(),
  );
  // Act
  const actual = await run(target, controller.signal);
  // Assert
  assert.equal(actual.stopReason, "timeout");
  assert.equal(actual.draft, undefined);
  assert.match(actual.answer, /limite de tempo/);
  assert.equal(request, 2);
});

test("should cancel the provider on the configured service deadline and save the result", async (t) => {
  // Arrange
  const mockRepository = {
    claimTurn: t.mock.fn(async () => ({
      duplicate: false,
      session: { projectId: "project" },
      turn: { id: "turn", userMessage: "Analise" },
    })),
    history: async () => [],
    completeTurn: t.mock.fn(async () => {}),
    getSession: async () => ({ id: "session" }),
    failTurn: t.mock.fn(async () => {}),
  };
  const mockProvider = {
    complete: async (_messages, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      ),
  };
  const settings = Object.assign(config(), { timeoutMs: 20 });
  const target = new AgentService(
    mockRepository,
    settings,
    {},
    new AgentRunner(mockProvider, {}, settings),
  );
  // Act
  const actual = await target.message("owner", "session", {
    message: "Analise",
    requestId: "request",
  });
  // Assert
  assert.deepEqual(actual, { id: "session" });
  assert.equal(mockRepository.completeTurn.mock.callCount(), 1);
  assert.equal(
    mockRepository.completeTurn.mock.calls[0].arguments[4].stopReason,
    "timeout",
  );
  assert.equal(mockRepository.failTurn.mock.callCount(), 0);
  assert.equal(
    mockRepository.claimTurn.mock.calls[0].arguments[4].timeoutMs,
    20,
  );
});
