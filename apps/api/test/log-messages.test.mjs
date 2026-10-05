import assert from "node:assert/strict";
import { test } from "node:test";
import { humanLogMessage } from "../dist/observability/log-messages.js";

for (const [worker, label] of [
  ["source", "Indexação do código"],
  ["terraform", "Geração do Terraform"],
  ["codebase", "Geração da codebase"],
]) {
  test(`should distinguish queued started completed and failed work for ${worker}`, () => {
    // Arrange
    const target = humanLogMessage;

    // Act / Assert
    assert.equal(target("job.enqueued", { worker }), `${label} enfileirada.`);
    assert.equal(
      target("job.started", { worker, attempt: 2 }),
      `${label} iniciada (tentativa 2).`,
    );
    assert.equal(
      target("job.completed", { worker, durationMs: 600911 }),
      `${label} concluída em 10 min 1 s.`,
    );
    assert.equal(
      target("job.failed", {
        worker,
        code: "GENERATION_EXPIRED",
        retryable: false,
      }),
      `${label} falhou: prazo da geração esgotado. Sem nova tentativa automática.`,
    );
  });
}

test("should explain file progress and persisted batch duration", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("source.progress", {
    processedFiles: 160,
    totalFiles: 168,
    batchFiles: 20,
    durationMs: 1876,
  });

  // Assert
  assert.equal(
    result,
    "Indexação: 160 de 168 arquivos processados; lote de 20 arquivos em 1,9 s.",
  );
  assert.equal(
    target("source.progress", { processedFiles: 0, totalFiles: 0 }),
    "Indexação: 0 de 0 arquivos processados.",
  );
});

test("should describe model requests and usage without claiming tools are included in input character counts", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const started = target("glm.request_started", {
    model: "glm-5.3-flash",
    inputChars: 80480,
  });
  const completed = target("glm.request_completed", {
    inputTokens: 21688,
    outputTokens: 4296,
    durationMs: 48212,
  });

  // Assert
  assert.equal(
    started,
    "Solicitação à IA iniciada (glm-5.3-flash; 80.480 caracteres nas mensagens).",
  );
  assert.equal(
    completed,
    "IA respondeu em 48,2 s (21.688 tokens de entrada, 4.296 tokens de saída).",
  );
  assert.equal(
    target("glm.request_rejected", { upstreamStatus: 429 }),
    "Solicitação à IA rejeitada (HTTP 429).",
  );
});

test("should summarize output events without including generated text or reasoning", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("glm.output", {
    output: "PRIVATE_RESPONSE",
    reasoning: "PRIVATE_REASONING",
    body: "PRIVATE_BODY",
    prompt: "PRIVATE_PROMPT",
  });

  // Assert
  assert.equal(result, "Saída da IA registrada com proteção de segredos.");
  assert.doesNotMatch(
    result,
    /PRIVATE_RESPONSE|PRIVATE_REASONING|PRIVATE_BODY|PRIVATE_PROMPT/,
  );
});

test("should describe consultant tools and actionable input validation without raw values", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("agent.tool_input_invalid", {
    tool: "propor_arquitetura_sem_custo",
    field: "resources.0.quantity",
    validationRule: "invalid_type",
    attempt: 3,
    retryable: true,
    arguments: { secret: "PRIVATE_VALUE" },
  });

  // Assert
  assert.equal(
    result,
    "Entrada da proposta de arquitetura sem estimativa de custos rejeitada (campo resources.0.quantity) (tentativa 3): tipo de valor inválido. Uma nova tentativa será feita.",
  );
  assert.equal(
    target("agent.tool_completed", { tool: "ler_arquivo", durationMs: 368 }),
    "Consultor concluiu leitura de arquivo em 368 ms.",
  );
  assert.doesNotMatch(result, /PRIVATE_VALUE|secret/);
});

test("should distinguish a successful answer from cancellation and a failed turn", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(
    target("agent.turn_completed", {
      code: "final_answer",
      durationMs: 125000,
    }),
    "Consultor concluiu a resposta em 2 min 5 s.",
  );
  assert.equal(
    target("agent.turn_completed", { code: "cancelled" }),
    "Consultor encerrou o turno: consulta cancelada.",
  );
  assert.equal(
    target("agent.turn_failed", { code: "TOOL_UNAVAILABLE" }),
    "Turno do consultor falhou: ferramenta indisponível.",
  );
});

test("should explain Terraform stages without claiming validation already completed", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(
    target("terraform.stage", { stage: "GENERATING" }),
    "Terraform: a IA está escrevendo os arquivos.",
  );
  assert.equal(
    target("terraform.stage", { stage: "VALIDATING" }),
    "Terraform: verificando os arquivos com Terraform.",
  );
  assert.equal(
    target("terraform.stage", { stage: "COMPLETED" }),
    "Terraform: arquivos concluídos e verificados.",
  );
});

test("should explain rejection of a dependency cycle with source positions", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("terraform.validation_rejected", {
    validationRule: "DEPENDENCY_CYCLE",
    fileIndex: 4,
    line: 16,
  });

  // Assert
  assert.equal(
    result,
    "Verificação Terraform rejeitou o código (files[4], linha 16): ciclo de dependências entre recursos, variáveis ou locals.",
  );
});

for (const [rule, description] of [
  [
    "RESOURCE_COUNT_NOT_APPROVED",
    "quantidade de recursos diferente da arquitetura aprovada",
  ],
  ["RESOURCE_NOT_APPROVED_OR_DUPLICATE", "recurso não aprovado ou duplicado"],
  ["APPROVED_RESOURCE_MISSING", "recurso aprovado ausente nos arquivos"],
  [
    "DEPENDENCIES_NOT_APPROVED",
    "dependências diferentes da arquitetura aprovada",
  ],
]) {
  test(`should translate the policy failure ${rule}`, () => {
    // Arrange
    const target = humanLogMessage;

    // Act
    const result = target("terraform.validation_rejected", {
      validationRule: rule,
    });

    // Assert
    assert.equal(
      result,
      `Verificação Terraform rejeitou o código: ${description}.`,
    );
  });
}

test("should explain semantic repetition and automatic retry decisions", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("terraform.attempt_failed", {
    attempt: 5,
    code: "VALIDATION_FAILED",
    repeatedOutput: true,
    retryable: false,
  });

  // Assert
  assert.equal(
    result,
    "Terraform: tentativa 5 falhou: erros na verificação do Terraform. A IA repetiu um resultado equivalente ao já rejeitado. Sem nova tentativa automática.",
  );
});

test("should report the focused repair and preserved file counts", () => {
  // Arrange
  const target = humanLogMessage;

  // Act
  const result = target("terraform.repair_prepared", {
    focused: true,
    repairFileCount: 3,
    preservedFileCount: 6,
    schemaTypeCount: 5,
    content: "PRIVATE_CODE",
  });

  // Assert
  assert.equal(
    result,
    "Reparo Terraform preparado para os arquivos diagnosticados: 3 arquivos para corrigir, 6 arquivos preservados, 5 tipos de recurso no contexto.",
  );
  assert.doesNotMatch(result, /PRIVATE_CODE/);
});

test("should describe approved dependency materialization and local function correction", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(
    target("terraform.dependencies_corrected", { fileIndex: 2, line: 8 }),
    "Dependências Terraform materializadas a partir da arquitetura aprovada (files[2], linha 8).",
  );
  assert.equal(
    target("terraform.function_corrected", {
      functionName: "encode",
      replacement: "jsonencode",
      fileIndex: 2,
      line: 8,
    }),
    "Função Terraform corrigida (files[2], linha 8): encode → jsonencode.",
  );
  assert.equal(
    target("terraform.function_rejected", {
      functionName: "file",
      retryable: true,
    }),
    "Função Terraform bloqueada: file. Uma nova tentativa será feita.",
  );
});

test("should summarize runtime stages and timeouts instead of arbitrary exception messages", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(
    target("terraform.runtime_step_completed", {
      stage: "PROVIDER_SCHEMA",
      durationMs: 1120,
    }),
    "Verificação Terraform concluiu leitura do schema do provider AWS em 1,1 s.",
  );
  assert.equal(
    target("operation.failed", {
      operation: "GlmProvider.complete",
      code: "UNEXPECTED_ERROR",
      errorType: "TimeoutError",
      durationMs: 600000,
      error: "PRIVATE_ERROR",
    }),
    "Operação GlmProvider.complete falhou em 10 min: tempo limite da operação excedido.",
  );
});

test("should omit unknown custom events and operations without an allowlisted operation name", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(target("test.failure", { code: "P1001" }), undefined);
  assert.equal(
    target("CUSTOM_PRIVATE_EVENT", { body: "PRIVATE_BODY" }),
    undefined,
  );
  assert.equal(target("operation.completed", {}), undefined);
  assert.equal(
    target("operation.started", {
      operation: "https://user:secret@example.com",
    }),
    undefined,
  );
});

test("should ignore unsafe identifiers, arbitrary prose and malformed numbers", () => {
  // Arrange
  const target = humanLogMessage;
  const cyclic = {};
  cyclic.self = cyclic;
  const fields = {
    worker: "PRIVATE_WORKER",
    model: "Bearer SECRET",
    operation: "PRIVATE_OPERATION",
    tool: "PRIVATE_TOOL",
    stage: "PRIVATE_STAGE",
    validationRule: "PRIVATE_RULE",
    field: "password_value",
    code: "PRIVATE_SENTINEL",
    durationMs: Infinity,
    inputChars: -1,
    inputTokens: "PRIVATE_VALUE",
    body: cyclic,
    message: "PRIVATE_MESSAGE",
    prompt: "PRIVATE_PROMPT",
    error: "PRIVATE_ERROR",
    response: "PRIVATE_RESPONSE",
  };

  // Act
  const messages = [
    "job.failed",
    "glm.request_started",
    "glm.request_completed",
    "agent.tool_input_invalid",
    "terraform.stage",
    "terraform.validation_rejected",
  ].map((event) => target(event, fields));

  // Assert
  assert.ok(messages.every((message) => typeof message === "string"));
  assert.doesNotMatch(
    messages.join("\n"),
    /PRIVATE|SECRET|password_value|Infinity|-1/,
  );
});

test("should format zero milliseconds one second one minute and minute carry consistently", () => {
  // Arrange
  const target = humanLogMessage;

  // Act / Assert
  assert.equal(
    target("glm.request_completed", { durationMs: 0 }),
    "IA respondeu em 0 ms.",
  );
  assert.equal(
    target("glm.request_completed", { durationMs: 1000 }),
    "IA respondeu em 1 s.",
  );
  assert.equal(
    target("glm.request_completed", { durationMs: 60000 }),
    "IA respondeu em 1 min.",
  );
  assert.equal(
    target("glm.request_completed", { durationMs: 119900 }),
    "IA respondeu em 2 min.",
  );
});
