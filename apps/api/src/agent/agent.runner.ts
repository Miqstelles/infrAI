import { HttpException, Injectable } from "@nestjs/common";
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
import {
  normalizeProposalInput,
  modelIssueField,
} from "./proposal-input-normalization.js";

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
    let validationFailures = 0;
    let connectionRepair:
      { tool: string; input: Record<string, unknown> } | undefined;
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
        const availableTools = finalize
          ? []
          : connectionRepair
            ? toolDefinitions
                .filter(
                  (definition) =>
                    definition.function.name === connectionRepair!.tool,
                )
                .map((definition) => ({
                  ...definition,
                  function: {
                    ...definition.function,
                    description:
                      "Corrigir apenas connections da proposta rejeitada. Os demais campos já estão retidos no servidor; a proposta completa ainda será validada e precisa de confirmação humana.",
                    parameters: {
                      ...definition.function.parameters,
                      type: "object" as const,
                      properties: {
                        connections:
                          definition.function.parameters.properties!
                            .connections!,
                      },
                      required: ["connections"],
                      additionalProperties: false,
                    },
                  },
                }))
            : toolDefinitions;
        const requestMessages = finalize
          ? [...messages, finalInstruction]
          : connectionRepair
            ? [
                ...messages,
                {
                  role: "system" as const,
                  content:
                    "Reparo focado: envie somente {connections:[...]} na mesma ferramenta de proposta. Cada conexão usa from/target/kind/label. O servidor preservou os demais campos e revalidará o objeto completo; não há proposta aceita nem confirmação.",
                },
              ]
            : messages;
        const response = await this.provider.complete(
          requestMessages,
          signal,
          availableTools,
        );
        signal.throwIfAborted();
        result.inputTokens += response.usage.prompt_tokens;
        result.outputTokens += response.usage.completion_tokens;
        const calls = response.message.tool_calls ?? [];
        if (calls.length === 0) {
          if (!response.message.content?.trim())
            throw new LlmError("INVALID_RESPONSE");
          if (pendingValidation.size && !result.draft) {
            result.stopReason = "TOOL_INPUT_INVALID";
            return this.stopped(result, pendingIssues());
          }
          result.answer = redact(response.message.content);
          result.stopReason = "final_answer";
          return result;
        }
        // A provider ignoring finalization must never execute another tool.
        if (finalize) {
          // The task is already complete, not budget-limited. Do not replace a
          // validated proposal if the provider ignores the prose-only request.
          result.stopReason = "final_answer";
          result.answer =
            "A proposta está disponível no painel de revisão. Confira os recursos e as premissas antes de confirmar. Nenhuma infraestrutura foi criada.";
          return result;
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
          if (
            !argumentError &&
            connectionRepair?.tool === call.function.name &&
            args &&
            typeof args === "object" &&
            !Array.isArray(args) &&
            Object.keys(args).length === 1 &&
            Object.hasOwn(args, "connections")
          ) {
            args = {
              ...connectionRepair.input,
              connections: (args as { connections: unknown }).connections,
            };
          }
          if (!argumentError) {
            const normalized = normalizeProposalInput(call.function.name, args);
            args = normalized.input;
            const {
              providerCase,
              pricingCase,
              dependencyAddresses,
              singletonEndpoints,
              duplicateConnections,
            } = normalized.corrections;
            if (
              providerCase ||
              pricingCase ||
              dependencyAddresses ||
              singletonEndpoints ||
              duplicateConnections
            )
              logEvent("info", "agent.tool_input_normalized", {
                tool: call.function.name,
                providerCase,
                pricingCase,
                dependencyAddresses,
                singletonEndpoints,
                duplicateConnections,
              });
          }
          const signature = `${call.function.name}:${JSON.stringify(canonical(args))}`;
          const cached = seen.get(signature);
          if (cached !== undefined || result.draft) {
            // Answer every call in a batch to preserve the provider's tool protocol.
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content:
                cached ??
                JSON.stringify({
                  status: "PROPOSAL_READY",
                  message:
                    "Use os resultados anteriores e finalize sem novas consultas.",
                }),
            });
            finalize ||= !!result.draft;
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
              if (
                ["propor_plano", "propor_arquitetura_sem_custo"].includes(
                  tool,
                ) &&
                args &&
                typeof args === "object" &&
                !Array.isArray(args) &&
                error.issues.length &&
                error.issues.every(
                  (issue) =>
                    issue.field === "connections" ||
                    issue.field.startsWith("connections."),
                )
              ) {
                connectionRepair = {
                  tool,
                  input: args as Record<string, unknown>,
                };
              } else if (connectionRepair?.tool === tool)
                connectionRepair = undefined;
              const issues = error.issues.map((issue) => ({
                ...issue,
                field: modelIssueField(tool, issue.field),
              }));
              pendingValidation.set(tool, issues);
              const retryable = true;
              const feedback = {
                error: error.code,
                retryable,
                issues,
                ...(connectionRepair?.tool === tool
                  ? { repairFields: ["connections"] }
                  : {}),
                message:
                  connectionRepair?.tool === tool
                    ? "Corrija e envie apenas connections. O servidor manteve os outros campos, revalidará toda a proposta e ainda exige confirmação do usuário."
                    : "A ferramenta não aceitou a entrada. Corrija os campos indicados e reenvie o objeto completo; não há proposta validada nem confirmação.",
              };
              result.calls.push({
                sequence: result.calls.length + 1,
                name: tool,
                arguments: { rejected: true },
                result: feedback,
                durationMs: Date.now() - started,
              });
              for (const issue of issues)
                logEvent("warn", "agent.tool_input_invalid", {
                  tool,
                  code: error.code,
                  field: issue.field,
                  validationRule: issue.rule,
                  attempt: validationFailures,
                  retryable,
                });
              messages.push({
                role: "tool",
                tool_call_id: call.id,
                content: JSON.stringify(feedback),
              });
              // Rejected input is never cached or promoted to a draft. The
              // prototype allows correction until success or cancellation.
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
          if (connectionRepair?.tool === tool) connectionRepair = undefined;
          result.calls.push({
            sequence: result.calls.length + 1,
            name: call.function.name,
            // Persist no raw arguments: successful validation is a prerequisite, then sanitize at the service boundary.
            arguments: args as object,
            result: value as object,
            durationMs: Date.now() - started,
          });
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
          seen.set(signature, content);
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
        finalize ||= !!result.draft;
      }
    } catch (error) {
      logEvent("warn", "agent.run_stopped", {
        ...errorFields(error),
        code: signal.aborted
          ? signal.reason instanceof LlmError
            ? signal.reason.code
            : "cancelled"
          : error instanceof LlmError
            ? error.code
            : "PROVIDER_UNAVAILABLE",
      });
      result.stopReason = signal.aborted
        ? signal.reason instanceof LlmError
          ? signal.reason.code
          : "cancelled"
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
        : result.stopReason === "cancelled"
          ? "A consulta foi interrompida. Nenhuma proposta foi confirmada. Você pode enviar uma nova mensagem para continuar."
          : "Não foi possível concluir a consulta por uma falha na integração. Nenhuma proposta foi confirmada. Tente novamente e, se persistir, consulte o código do erro nos logs.";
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
