import { Injectable } from "@nestjs/common";
import { AgentConfig } from "./agent.config.js";
import { AgentTools, type Quote } from "./agent.tools.js";
import {
  redact,
  SYSTEM_PROMPT,
  toolDefinitions,
  type Plan,
} from "./agent.contracts.js";
import { GlmProvider, LlmError, type LlmMessage } from "./glm.provider.js";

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
  draft?: { plan: Plan; quote: Quote };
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
    let upperBoundSpent = 0;
    const seen = new Set<string>();
    try {
      while (true) {
        signal.throwIfAborted();
        // UTF-8 bytes are a conservative input-token upper bound; reserve the full output allowance.
        const inputBound =
          Buffer.byteLength(
            JSON.stringify({ messages, tools: toolDefinitions }),
            "utf8",
          ) + 1024;
        if (
          upperBoundSpent + inputBound + this.config.maxOutput >
          this.config.turnBudget
        ) {
          result.stopReason = "budget_exhausted";
          break;
        }
        upperBoundSpent += inputBound + this.config.maxOutput;
        const response = await this.provider.complete(messages, signal);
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
          result.answer = redact(response.message.content).slice(0, 12000);
          result.stopReason = "final_answer";
          return result;
        }
        if (result.calls.length + calls.length > this.config.maxTools) {
          result.stopReason = "step_limit";
          break;
        }
        messages.push(response.message); // Reasoning is transient only, required by the provider for tool continuation.
        for (const call of calls) {
          signal.throwIfAborted();
          const signature = `${call.function.name}:${call.function.arguments}`;
          if (seen.has(signature)) {
            result.stopReason = "repeated_call";
            return this.stopped(result);
          }
          seen.add(signature);
          const started = Date.now();
          let args: unknown;
          try {
            args = JSON.parse(call.function.arguments);
          } catch {
            throw new LlmError("INVALID_TOOL_ARGUMENTS");
          }
          let value: unknown;
          try {
            value = await this.tools.execute(
              call.function.name,
              args,
              ownerId,
              projectId,
              signal,
            );
          } catch {
            result.calls.push({
              sequence: result.calls.length + 1,
              name: call.function.name,
              arguments: { rejected: true },
              result: { error: "TOOL_REJECTED" },
              durationMs: Date.now() - started,
            });
            throw new LlmError("TOOL_REJECTED");
          }
          result.calls.push({
            sequence: result.calls.length + 1,
            name: call.function.name,
            // Persist no raw arguments: successful validation is a prerequisite, then sanitize at the service boundary.
            arguments: args as object,
            result: value as object,
            durationMs: Date.now() - started,
          });
          if (call.function.name === "propor_plano")
            result.draft = value as { plan: Plan; quote: Quote };
          if (call.function.name === "encerrar_consulta") {
            result.stopReason = "escalated";
            return this.stopped(result);
          }
          const content = JSON.stringify(value);
          if (Buffer.byteLength(content) > 18000)
            throw new LlmError("TOOL_OUTPUT_LIMIT");
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
      }
    } catch (error) {
      result.stopReason = signal.aborted
        ? "timeout"
        : error instanceof LlmError
          ? error.code
          : "PROVIDER_UNAVAILABLE";
    }
    return this.stopped(result);
  }
  private stopped(result: RunResult): RunResult {
    delete result.draft;
    result.answer =
      result.stopReason === "escalated"
        ? "Continue pelo formulário guiado. Nenhuma alteração de infraestrutura foi executada."
        : "Não foi possível concluir este turno dentro dos limites ou houve uma falha na integração. Nenhuma proposta foi confirmada. Você pode tentar uma pergunta menor ou usar o formulário guiado.";
    return result;
  }
}
