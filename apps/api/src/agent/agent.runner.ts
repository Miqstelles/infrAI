import { HttpException, Injectable } from "@nestjs/common";
import { AgentConfig } from "./agent.config.js";
import { AgentTools, type Quote } from "./agent.tools.js";
import {
  redact,
  SYSTEM_PROMPT,
  toolDefinitions,
  type Plan,
  type UnpricedPlan,
} from "./agent.contracts.js";
import { GlmProvider, LlmError, type LlmMessage } from "./glm.provider.js";
import { errorFields, logEvent } from "../observability/logging.js";
import { ToolInputError, type ToolInputIssue } from "./tool-validation.js";

export type Trace = {
  sequence: number;
  name: string;
  arguments: object;
  result: object;
  durationMs: number;
};
export type RunResult = {
  answer: string;
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
  calls: Trace[];
  draft?: { plan: Plan; quote: Quote } | { plan: UnpricedPlan; quote: null };
};
@Injectable()
export class AgentRunner {
  constructor(
    private readonly provider: GlmProvider,
    private readonly tools: AgentTools,
    private readonly config: AgentConfig,
  ) {}

  async run(
    ownerId: string,
    projectId: string,
    history: LlmMessage[],
    message: string,
    signal: AbortSignal,
  ): Promise<RunResult> {
    const messages: LlmMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...history,
      { role: "user", content: message },
    ];
    const result: RunResult = {
      answer: "",
      stopReason: "failed",
      inputTokens: 0,
      outputTokens: 0,
      calls: [],
    };
    const seen = new Map<string, string>();
    const startedAt = Date.now();
    let modelCalls = 0;
    let catalogCalls = 0;
    let validationFailures = 0;
    let projectConsulted = false;
    const pendingValidation = new Map<string, ToolInputIssue[]>();
    const pendingIssues = () =>
      [...pendingValidation.values()].flat().slice(0, 12);
    let finalize = false;
    const finalInstruction: LlmMessage = {
      role: "system",
      content:
        "Finalize agora, sem ferramentas, com os resultados disponíveis. Se há proposta validada, apresente-a para revisão; caso contrário, explique as lacunas e faça até três perguntas úteis. Não invente preços nem afirme ter salvo ou confirmado algo.",
    };
    try {
      while (true) {
        signal.throwIfAborted();
        finalize ||=
          modelCalls >= this.config.maxModelCalls - 1 ||
          result.calls.length >= this.config.maxTools ||
          Date.now() - startedAt >= this.config.timeoutMs - 30000;
        let availableTools = finalize
          ? []
          : toolDefinitions.filter((tool) => {
              if (tool.function.name === "buscar_catalogo")
                return catalogCalls < this.config.maxCatalogCalls;
              if (tool.function.name === "consultar_projeto")
                return !projectConsulted;
              return true;
            });
        let requestMessages = finalize
          ? [...messages, finalInstruction]
          : messages;
        // Completed requests use provider-reported usage. Only the NEXT request
        // is reserved conservatively; accumulating byte estimates as spent tokens
        // prematurely exhausts turns that retrieve source code.
        const spentTokens = result.inputTokens + result.outputTokens;
        const estimate = () =>
          Buffer.byteLength(
            JSON.stringify({
              messages: requestMessages,
              tools: availableTools,
            }),
            "utf8",
          ) + 1024;
        let inputBound = estimate();
        if (
          !finalize &&
          spentTokens + inputBound + this.config.maxOutput >
            this.config.turnBudget
        ) {
          finalize = true;
          availableTools = [];
          requestMessages = [...messages, finalInstruction];
          inputBound = estimate();
        }
        if (
          spentTokens + inputBound + this.config.maxOutput >
          this.config.turnBudget
        ) {
          // Tool validation already succeeded. A final prose-only model call
          // is optional; do not discard a reviewable draft to generate prose.
          if (result.draft) {
            result.stopReason = "final_answer";
            result.answer = result.draft.quote
              ? "A proposta foi validada e está disponível no painel de revisão. Confira o perfil, os custos e as premissas antes de confirmar. Nenhuma infraestrutura foi criada."
              : "A arquitetura AWS está disponível no painel de revisão, com custo não estimado. Confira os recursos e as premissas antes de aprovar. Nenhuma infraestrutura foi criada.";
            return result;
          }
          result.stopReason = "budget_exhausted";
          break;
        }
        modelCalls++;
        const response = await this.provider.complete(
          requestMessages,
          signal,
          availableTools,
        );
        signal.throwIfAborted();
        result.inputTokens += response.usage.prompt_tokens;
        result.outputTokens += response.usage.completion_tokens;
        if (result.inputTokens + result.outputTokens > this.config.turnBudget) {
          result.stopReason = "budget_exhausted";
          break;
        }
        const calls = response.message.tool_calls ?? [];
        if (calls.length === 0) {
          if (!response.message.content?.trim())
            throw new LlmError("INVALID_RESPONSE");
          if (pendingValidation.size && !result.draft) {
            result.stopReason = "TOOL_INPUT_INVALID";
            return this.stopped(result, pendingIssues());
          }
          result.answer = redact(response.message.content).slice(0, 12000);
          result.stopReason = "final_answer";
          return result;
        }
        // A provider ignoring finalization must never execute another tool.
        if (finalize) {
          result.stopReason = "step_limit";
          break;
        }
        messages.push(response.message); // Reasoning is transient only, required by the provider for tool continuation.
        for (const call of calls) {
          signal.throwIfAborted();
          const started = Date.now();
          let args: unknown;
          let argumentError: ToolInputError | undefined;
          try {
            args = JSON.parse(call.function.arguments);
          } catch {
            argumentError = ToolInputError.invalidJson();
          }
          const signature = `${call.function.name}:${JSON.stringify(canonical(args))}`;
          const cached = seen.get(signature);
          const exhausted =
            result.calls.length >= this.config.maxTools ||
            (call.function.name === "buscar_catalogo" &&
              catalogCalls >= this.config.maxCatalogCalls) ||
            (call.function.name === "consultar_projeto" && projectConsulted);
          if (cached !== undefined || exhausted || result.draft) {
            // Answer every call in a batch to preserve the provider's tool protocol.
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content:
                cached ??
                JSON.stringify({
                  error: "TOOL_LIMIT",
                  message:
                    "Use os resultados anteriores e finalize sem novas consultas.",
                }),
            });
            finalize = true;
            continue;
          }
          let value: unknown;
          const tool = toolDefinitions.some(
            (item) => item.function.name === call.function.name,
          )
            ? call.function.name
            : "unknown_tool";
          logEvent("info", "agent.tool_started", { tool });
          try {
            if (argumentError) throw argumentError;
            value = await this.tools.execute(
              call.function.name,
              args,
              ownerId,
              projectId,
              signal,
            );
          } catch (error) {
            signal.throwIfAborted();
            logEvent("warn", "agent.tool_failed", {
              tool,
              ...errorFields(error),
              durationMs: Date.now() - started,
            });
            if (error instanceof ToolInputError && tool !== "unknown_tool") {
              validationFailures++;
              pendingValidation.set(tool, error.issues);
              const retryable = validationFailures <= 2;
              const feedback = {
                error: error.code,
                retryable,
                issues: error.issues,
                message:
                  "A ferramenta não aceitou a entrada. Corrija os campos indicados e reenvie o objeto completo; não há proposta validada nem confirmação.",
              };
              result.calls.push({
                sequence: result.calls.length + 1,
                name: tool,
                arguments: { rejected: true },
                result: feedback,
                durationMs: Date.now() - started,
              });
              for (const issue of error.issues)
                logEvent("warn", "agent.tool_input_invalid", {
                  tool,
                  code: error.code,
                  field: issue.field,
                  validationRule: issue.rule,
                  attempt: validationFailures,
                  retryable,
                });
              if (!retryable) throw new LlmError(error.code);
              messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: JSON.stringify(feedback),
              });
              // Rejected input is never cached or promoted to a draft. All retries
              // still consume the existing per-turn tool/model/time/token limits.
              continue;
            }
            const code =
              tool === "unknown_tool" ||
              (error instanceof HttpException && error.getStatus() < 500)
                ? "TOOL_REJECTED"
                : "TOOL_UNAVAILABLE";
            result.calls.push({
              sequence: result.calls.length + 1,
              name: call.function.name,
              arguments: { rejected: true },
              result: { error: code },
              durationMs: Date.now() - started,
            });
            throw new LlmError(code);
          }
          logEvent("info", "agent.tool_completed", {
            tool,
            durationMs: Date.now() - started,
          });
          pendingValidation.delete(tool);
          if (tool === "consultar_projeto") projectConsulted = true;
          result.calls.push({
            sequence: result.calls.length + 1,
            name: call.function.name,
            // Persist no raw arguments: successful validation is a prerequisite, then sanitize at the service boundary.
            arguments: args as object,
            result: value as object,
            durationMs: Date.now() - started,
          });
          if (call.function.name === "buscar_catalogo") catalogCalls++;
          if (
            ["propor_plano", "propor_arquitetura_sem_custo"].includes(
              call.function.name,
            )
          )
            result.draft = value as NonNullable<RunResult["draft"]>;
          if (call.function.name === "encerrar_consulta") {
            result.stopReason = "escalated";
            return this.stopped(result);
          }
          const content = JSON.stringify(value);
          if (Buffer.byteLength(content) > 18000)
            throw new LlmError("TOOL_OUTPUT_LIMIT");
          seen.set(signature, content);
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
        finalize ||= !!result.draft;
      }
    } catch (error) {
      logEvent("warn", "agent.run_stopped", {
        ...errorFields(error),
        code: signal.aborted
          ? "timeout"
          : error instanceof LlmError
            ? error.code
            : "PROVIDER_UNAVAILABLE",
      });
      result.stopReason = signal.aborted
        ? "timeout"
        : error instanceof LlmError
          ? error.code
          : "PROVIDER_UNAVAILABLE";
    }
    return this.stopped(result, pendingIssues());
  }
  private stopped(result: RunResult, issues: ToolInputIssue[] = []): RunResult {
    delete result.draft;
    if (result.stopReason === "TOOL_INPUT_INVALID") {
      result.answer =
        "A IA enviou uma proposta com campos inválidos e não conseguiu corrigi-la neste turno. " +
        issues
          .slice(0, 3)
          .map((issue) => `${issue.field}: ${issue.message}`)
          .join(" ") +
        " Peça ao consultor para revisar a proposta com as mesmas premissas. Nenhuma proposta foi confirmada e nenhum PR foi criado.";
      return result;
    }
    if (["TOOL_REJECTED", "TOOL_UNAVAILABLE"].includes(result.stopReason)) {
      result.answer =
        result.stopReason === "TOOL_UNAVAILABLE"
          ? "Uma operação interna falhou ao preparar a proposta. Tente novamente; se persistir, informe o código TOOL_UNAVAILABLE ao suporte. Nenhuma proposta foi confirmada."
          : "Uma ferramenta foi bloqueada pelas regras de acesso ou validação. Nenhuma proposta foi confirmada. Peça ao consultor para revisar a proposta; se persistir, informe o código TOOL_REJECTED ao suporte.";
      return result;
    }
    result.answer =
      result.stopReason === "escalated"
        ? "Continue pelo formulário guiado. Nenhuma alteração de infraestrutura foi executada."
        : result.stopReason === "timeout"
          ? "A análise atingiu o limite de tempo. Nenhuma proposta foi confirmada. Continue com uma pergunta específica sobre o projeto; você não precisa reconectar seu repositório."
          : result.stopReason === "step_limit"
            ? "A IA tentou continuar consultando após o limite deste turno. Nenhuma proposta foi confirmada. Informe qual parte da arquitetura deseja definir primeiro para continuarmos."
            : result.stopReason === "budget_exhausted"
              ? "O contexto e o uso acumulado atingiram o orçamento interno deste turno. A API interrompeu novas chamadas à IA; não há processamento em background. Nenhuma proposta foi confirmada. A indexação do repositório continua disponível."
              : "Não foi possível concluir este turno dentro dos limites ou houve uma falha na integração. Nenhuma proposta foi confirmada. Você pode tentar uma pergunta menor ou usar o formulário guiado.";
    return result;
  }
}

// Equivalent JSON objects must not bypass per-turn deduplication.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
