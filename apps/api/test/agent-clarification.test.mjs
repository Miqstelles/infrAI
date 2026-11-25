import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigService } from "@nestjs/config";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { AgentRunner } from "../dist/agent/agent.runner.js";
import { AgentService } from "../dist/agent/agent.service.js";

const question = {
  question: "Quantas pessoas usarão a aplicação ao mesmo tempo?",
  summary:
    "Aplicação de agendamentos para barbearias. Ainda falta esclarecer a carga.",
};
const plan = {
  productType: "Aplicação de agendamentos",
  stack: ["Next.js"],
  estimatedUsers: 100,
  requirements: [],
  summary: "Arquitetura AWS para a aplicação de agendamentos.",
  assumptions: ["O usuário informou 100 acessos simultâneos."],
  services: [
    { slug: "amazon-ec2", quantity: 1, justification: "Executar a aplicação." },
  ],
  resources: [
    {
      type: "aws_instance",
      name: "web",
      quantity: 1,
      purpose: "Executar a aplicação.",
    },
  ],
  connections: [],
};
const call = (name, args) => ({
  id: name,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const response = (calls, content = null) => ({
  message: {
    role: "assistant",
    content,
    ...(calls ? { tool_calls: calls } : {}),
  },
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
function fixture(t, responses) {
  const projects = { assertOwned: t.mock.fn(async () => ({ id: "project" })) };
  const repository = {
    readContext: t.mock.fn(async () => {
      throw new Error("No catalog or transaction should be needed");
    }),
  };
  const tools = new AgentTools(repository, projects, {});
  const execute = t.mock.method(tools, "execute");
  const provider = {
    complete: t.mock.fn(async () => {
      assert.ok(
        responses.length,
        "Unexpected model call after asking the question",
      );
      return responses.shift();
    }),
  };
  return {
    target: new AgentRunner(provider, tools),
    provider,
    execute,
    repository,
  };
}
const run = (target, allowProposal = false) =>
  target.run(
    "owner",
    "project",
    [],
    "Quero um app de agendamentos",
    new AbortController().signal,
    { allowProposal, interactive: true },
  );

test("should end a turn after one question without proposing resources", async (t) => {
  // Arrange
  const { target, provider, repository } = fixture(t, [
    response([call("perguntar_ao_usuario", question)]),
  ]);

  // Act
  const result = await run(target);

  // Assert
  assert.equal(result.answer, question.question);
  assert.equal(result.draft, undefined);
  assert.equal(result.stopReason, "final_answer");
  assert.equal(provider.complete.mock.callCount(), 1);
  assert.equal(repository.readContext.mock.callCount(), 0);
  assert.deepEqual(result.calls[0].result, question);
  const offered = provider.complete.mock.calls[0].arguments[2];
  assert.equal(
    offered.some((tool) =>
      /^(propor_|buscar_catalogo|simular_custo)/.test(tool.function.name),
    ),
    false,
  );
});

for (const malformed of [
  "Quantas pessoas usarão a aplicação ao mesmo tempo",
  "Quantas pessoas usarão a aplicação ao mesmo tempo??",
  "Quantas pessoas usarão a aplicação ao mesmo tempo? Você já possui um domínio?",
  "Quantas pessoas usarão a aplicação ao mesmo tempo? Responda com uma estimativa.",
])
  test(`should recover a clarification at the first call from ${malformed}`, async (t) => {
    // Arrange
    const { target, provider } = fixture(t, [
      response([
        call("perguntar_ao_usuario", { ...question, question: malformed }),
      ]),
    ]);

    // Act
    const result = await run(target, true);

    // Assert
    assert.equal(result.stopReason, "final_answer");
    assert.equal(result.answer, question.question);
    assert.equal(result.draft, undefined);
    assert.deepEqual(result.calls[0].result, question);
    assert.equal(provider.complete.mock.callCount(), 1);
  });

test("should recover an explicit question in prose after invalid clarification arguments", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("perguntar_ao_usuario", { question: null })]),
    response(undefined, question.question),
  ]);

  // Act
  const result = await run(target, true);

  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.answer, question.question);
  assert.equal(result.draft, undefined);
  assert.equal(result.calls[0].result.issues[0].field, "question");
  assert.deepEqual(result.calls[1].result, {
    question: question.question,
    summary: "",
  });
});

test("should identify an unrecoverable clarification without claiming a proposal was rejected", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("perguntar_ao_usuario", { question: "---" })]),
    response(undefined, "Preciso de mais informações."),
  ]);

  // Act
  const result = await run(target, true);

  // Assert
  assert.equal(result.stopReason, "TOOL_INPUT_INVALID");
  assert.equal(
    result.answer,
    "Não consegui preparar a próxima pergunta. Conte mais sobre o que a infraestrutura precisa atender para continuarmos.",
  );
  assert.equal(result.draft, undefined);
  assert.equal(result.calls.length, 1);
});

for (const reverse of [false, true])
  test(`should discard a proposal batched with a pending question (${reverse ? "question last" : "question first"})`, async (t) => {
    // Arrange
    const calls = [
      call("perguntar_ao_usuario", question),
      call("propor_arquitetura_sem_custo", plan),
    ];
    if (reverse) calls.reverse();
    const { target, execute } = fixture(t, [response(calls)]);

    // Act
    const result = await run(target, true);

    // Assert
    assert.equal(result.draft, undefined);
    assert.equal(result.answer, question.question);
    assert.deepEqual(
      execute.mock.calls.map((entry) => entry.arguments[0]),
      ["perguntar_ao_usuario"],
    );
  });

test("should refuse premature proposals even when the provider ignores available tools", async (t) => {
  // Arrange
  const { target, execute } = fixture(t, [
    response([call("propor_arquitetura_sem_custo", plan)]),
    response([call("propor_arquitetura_sem_custo", plan)]),
  ]);

  // Act
  const result = await run(target);

  // Assert
  assert.equal(result.draft, undefined);
  assert.equal(execute.mock.callCount(), 0);
  assert.equal(result.calls.at(-1).name, "perguntar_ao_usuario");
  assert.equal((result.answer.match(/\?/g) ?? []).length, 1);
});

test("should release a technical proposal after the clarification stage without requiring a budget", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("propor_arquitetura_sem_custo", plan)]),
    response(undefined, "Revise a arquitetura e os recursos propostos."),
  ]);

  // Act
  const result = await run(target, true);

  // Assert
  assert.equal(result.draft.plan.monthlyBudget, 0);
  assert.equal(result.draft.quote, null);
  assert.equal(result.answer, "Revise a arquitetura e os recursos propostos.");
});

test("should withdraw a draft when the final answer still asks an unanswered question", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response([call("propor_arquitetura_sem_custo", plan)]),
    response(undefined, "A arquitetura usa EC2. Você já possui um domínio?"),
  ]);

  // Act
  const result = await run(target, true);

  // Assert
  assert.equal(result.draft, undefined);
  assert.equal(result.answer, "Você já possui um domínio?");
  assert.equal(result.calls.at(-1).name, "perguntar_ao_usuario");
});

test("should keep the draft when the final answer includes a link with a query string", async (t) => {
  // Arrange
  const answer =
    "Revise a proposta. A documentação está em https://example.com/docs?service=ec2.";
  const { target } = fixture(t, [
    response([call("propor_arquitetura_sem_custo", plan)]),
    response(undefined, answer),
  ]);

  // Act
  const result = await run(target, true);

  // Assert
  assert.equal(result.stopReason, "final_answer");
  assert.equal(result.answer, answer);
  assert.deepEqual(result.draft.plan.resources, [
    { ...plan.resources[0], dependsOn: [] },
  ]);
});

test("should show only the first question when the model replies with a list", async (t) => {
  // Arrange
  const { target } = fixture(t, [
    response(
      undefined,
      "1. Quem usará o sistema?\n2. Qual é o volume de acessos?",
    ),
  ]);

  // Act
  const result = await run(target);

  // Assert
  assert.equal(result.answer, "Quem usará o sistema?");
  assert.equal(result.draft, undefined);
});

for (const hasQuestion of [false, true])
  test(`should ${hasQuestion ? "resume" : "start"} clarification from persisted session history`, async (t) => {
    // Arrange
    const config = new AgentConfig(
      new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test-only" }),
    );
    const history = hasQuestion
      ? [
          {
            userMessage: "Quero um app",
            answer: question.question,
            calls: [
              {
                name: "perguntar_ao_usuario",
                result: {
                  ...question,
                  summary:
                    "Já respondeu: 100 usuários, integração externa mantida e backups diários.",
                },
              },
            ],
          },
        ]
      : [];
    const repository = {
      claimTurn: async () => ({
        duplicate: false,
        session: {
          projectId: "project",
          draft: null,
          confirmedRecommendationId: null,
        },
        turn: { id: "turn", userMessage: "100 pessoas ao mesmo tempo" },
      }),
      history: async () => history,
      completeTurn: async () => {},
      getSession: async () => ({ id: "session" }),
      failTurn: async () => {},
    };
    const runner = {
      run: t.mock.fn(async () => ({
        answer: question.question,
        stopReason: "final_answer",
        calls: [],
        inputTokens: 0,
        outputTokens: 0,
      })),
    };
    const target = new AgentService(repository, config, {}, runner);

    // Act
    await target.message("owner", "session", {
      requestId: "request",
      message: "100 pessoas ao mesmo tempo",
    });

    // Assert
    const args = runner.run.mock.calls[0].arguments;
    assert.deepEqual(args[5], {
      allowProposal: hasQuestion,
      interactive: true,
    });
    assert.equal(
      args[2].some((message) =>
        message.content.includes(
          "100 usuários, integração externa mantida e backups diários",
        ),
      ),
      hasQuestion,
    );
  });
