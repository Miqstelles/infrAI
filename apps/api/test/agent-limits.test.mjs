import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { EventEmitter } from "node:events";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { AgentService } from "../dist/agent/agent.service.js";
import { AgentController } from "../dist/agent/agent.controller.js";
import { GlmProvider } from "../dist/agent/glm.provider.js";
import { AGENT_HEARTBEAT_MS } from "../dist/agent/agent-lease.js";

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
  usage: { prompt_tokens: 100000, completion_tokens: 1000 },
});
const call = (id, name, args = {}) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const run = (target, signal = new AbortController().signal) =>
  target.run("owner", "project", [], "Analise", signal);

test("should ignore former limits even when stale environment values remain", () => {
  // Arrange / Act
  const target = new AgentConfig(
    new ConfigService({
      AGENT_TIMEOUT_MS: "1",
      AGENT_TURN_TOKEN_BUDGET: "1",
      AGENT_MAX_OUTPUT_TOKENS: "1",
    }),
  );
  // Assert
  for (const key of [
    "timeoutMs",
    "turnBudget",
    "maxOutput",
    "maxTools",
    "maxModelCalls",
    "maxCatalogCalls",
  ])
    assert.equal(Object.hasOwn(target, key), false);
  assert.equal(target.reasoningEffort, "low");
});

test("should omit chat output quota while keeping final-text tool protocol", async (t) => {
  // Arrange
  const mockFetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [
        {
          message: { role: "assistant", content: "Pronto" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );
  const target = new GlmProvider(config());
  // Act
  await target.complete([], new AbortController().signal, []);
  // Assert
  const body = JSON.parse(mockFetch.mock.calls[0].arguments[1].body);
  assert.equal(Object.hasOwn(body, "max_tokens"), false);
  assert.equal(Object.hasOwn(body, "tools"), false);
  assert.equal(Object.hasOwn(body, "tool_choice"), false);
  assert.equal(body.reasoning_effort, "low");
});

test("should execute all catalog calls in a batch and continue beyond former time and token budgets", async (t) => {
  // Arrange: advance the logical clock by ten minutes on every sample.
  let now = 0;
  t.mock.method(Date, "now", () => (now += 600000));
  let requests = 0;
  const mockProvider = {
    complete: t.mock.fn(async () =>
      ++requests <= 12
        ? response(
            Array.from({ length: 6 }, (_, i) =>
              call(`${requests}-${i}`, "buscar_catalogo", {
                query: `${requests}-${i}`,
              }),
            ),
          )
        : response(undefined, "Pronto"),
    ),
  };
  const mockTools = { execute: t.mock.fn(async () => []) };
  const target = new AgentRunner(mockProvider, mockTools);
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.calls.length, 72);
  assert.equal(mockTools.execute.mock.callCount(), 72);
  assert.equal(mockProvider.complete.mock.callCount(), 13);
  assert.equal(result.inputTokens, 1300000);
  assert.equal(result.outputTokens, 13000);
});

test("should cache equivalent tool input without forcing finalization", async (t) => {
  // Arrange
  let step = 0;
  const mockProvider = {
    complete: t.mock.fn(async () =>
      ++step === 1
        ? response([call("a", "simular_custo", { a: 1, b: 2 })])
        : step === 2
          ? response([call("b", "simular_custo", { b: 2, a: 1 })])
          : response(undefined, "Pronto"),
    ),
  };
  const mockTools = {
    execute: t.mock.fn(async () => ({ monthlyCost: "10.0000" })),
  };
  // Act
  const result = await run(new AgentRunner(mockProvider, mockTools));
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(mockTools.execute.mock.callCount(), 1);
  assert.equal(mockProvider.complete.mock.callCount(), 3);
  const [messages, , tools] = mockProvider.complete.mock.calls[2].arguments;
  assert.ok(tools.length > 0);
  assert.deepEqual(
    messages.filter((m) => m.role === "tool").map((m) => m.content),
    ['{"monthlyCost":"10.0000"}', '{"monthlyCost":"10.0000"}'],
  );
});

test("should accept tool output larger than the former 18 KB limit", async () => {
  // Arrange
  let step = 0;
  const target = new AgentRunner(
    {
      complete: async () =>
        ++step === 1
          ? response([call("a", "consultar_projeto")])
          : response(undefined, "Pronto"),
    },
    { execute: async () => ({ content: "x".repeat(20000) }) },
  );
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.calls[0].result.content.length, 20000);
});

test("should preserve the validated proposal when the model ignores final-text instructions", async () => {
  // Arrange
  const draft = { plan: { summary: "Proposta validada" }, quote: null };
  let executions = 0;
  const target = new AgentRunner(
    {
      complete: async () =>
        response([call("a", "propor_arquitetura_sem_custo")]),
    },
    {
      execute: async () => {
        executions++;
        return draft;
      },
    },
  );
  // Act
  const result = await run(target);
  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.deepEqual(result.draft, draft);
  assert.equal(executions, 1);
  assert.match(result.answer, /painel de revisão/);
});

function serviceFixture(t, renewal = async () => ({ count: 1 })) {
  let tick;
  const timer = { unref: t.mock.fn() };
  const interval = t.mock.method(
    globalThis,
    "setInterval",
    (callback, delay) => {
      assert.equal(delay, AGENT_HEARTBEAT_MS);
      tick = callback;
      return timer;
    },
  );
  const clear = t.mock.method(globalThis, "clearInterval", () => {});
  const repository = {
    claimTurn: async () => ({
      duplicate: false,
      session: { projectId: "project" },
      turn: { id: "turn", userMessage: "Analise" },
    }),
    history: async () => [],
    renewLease: t.mock.fn(renewal),
    completeTurn: t.mock.fn(async () => {}),
    getSession: async () => ({ id: "session" }),
    failTurn: t.mock.fn(async () => {}),
  };
  let finish;
  let observedSignal;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const runner = {
    run: async (_owner, _project, _history, _message, signal) => {
      observedSignal = signal;
      started();
      return new Promise((resolve) => {
        finish = () =>
          resolve({
            answer: "Pronto",
            stopReason: "final_answer",
            calls: [],
            inputTokens: 1,
            outputTokens: 1,
          });
        signal.addEventListener(
          "abort",
          () =>
            resolve({
              answer: "Cancelado",
              stopReason: "cancelled",
              calls: [],
              inputTokens: 0,
              outputTokens: 0,
            }),
          { once: true },
        );
      });
    },
  };
  return {
    target: new AgentService(repository, config(), {}, runner),
    repository,
    tick: () => tick(),
    ready,
    finish: () => finish(),
    signal: () => observedSignal,
    interval,
    clear,
  };
}
const message = { requestId: "request", message: "Analise" };
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("should renew a long-running turn repeatedly without imposing a deadline", async (t) => {
  // Arrange
  const f = serviceFixture(t);
  const pending = f.target.message("owner", "session", message);
  await f.ready;
  // Act: more than the former two-minute execution window in heartbeat cycles.
  for (let i = 0; i < 10; i++) {
    f.tick();
    await flush();
  }
  f.finish();
  const result = await pending;
  // Assert
  assert.deepEqual(result, { id: "session" });
  assert.equal(f.repository.renewLease.mock.callCount(), 10);
  assert.deepEqual(
    f.repository.renewLease.mock.calls[0].arguments.slice(0, 2),
    ["owner", "session"],
  );
  assert.equal(f.signal().aborted, false);
  assert.equal(f.repository.completeTurn.mock.callCount(), 1);
  assert.equal(f.repository.failTurn.mock.callCount(), 0);
  assert.ok(f.clear.mock.callCount() >= 1);
});

for (const [name, renewal, code] of [
  ["lost lease", async () => ({ count: 0 }), "LEASE_LOST"],
  [
    "database error",
    async () => {
      throw new Error("offline");
    },
    "LEASE_RENEWAL_FAILED",
  ],
])
  test(`should abort on ${name} without writing a stale draft`, async (t) => {
    // Arrange
    const f = serviceFixture(t, renewal);
    const pending = f.target.message("owner", "session", message);
    const rejection = assert.rejects(pending, { code });
    await f.ready;
    // Act
    f.tick();
    await rejection;
    // Assert
    assert.equal(f.signal().aborted, true);
    assert.equal(f.repository.completeTurn.mock.callCount(), 0);
    assert.equal(f.repository.failTurn.mock.callCount(), 1);
  });

test("should cancel explicitly and release the session", async (t) => {
  // Arrange
  const controller = new AbortController();
  const f = serviceFixture(t);
  const pending = f.target.message(
    "owner",
    "session",
    message,
    controller.signal,
  );
  await f.ready;
  // Act
  controller.abort();
  await pending;
  // Assert
  assert.equal(f.signal().aborted, true);
  assert.equal(
    f.repository.completeTurn.mock.calls[0].arguments[4].stopReason,
    "cancelled",
  );
  assert.equal(f.repository.failTurn.mock.callCount(), 0);
});

test("should propagate client disconnect through the controller and remove listeners", async () => {
  // Arrange
  const response = new EventEmitter();
  response.writableEnded = false;
  let observed;
  const target = new AgentController(
    {
      message: async (_owner, _session, _input, signal) => {
        observed = signal;
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, { once: true }),
        );
        return { id: "session" };
      },
    },
    config(),
  );
  // Act
  const pending = target.message(
    { id: "owner" },
    "session",
    { message: "Oi", requestId: "00000000-0000-4000-8000-000000000001" },
    response,
  );
  response.emit("close");
  await pending;
  // Assert
  assert.equal(observed.aborted, true);
  assert.equal(response.listenerCount("close"), 0);
});
