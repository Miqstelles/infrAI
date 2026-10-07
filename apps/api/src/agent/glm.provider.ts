import { LlmLimiter } from "../jobs/llm-limiter.js";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AgentConfig } from "./agent.config.js";
import { toolDefinitions } from "./agent.contracts.js";
import { logEvent, logAiOutput } from "../observability/logging.js";
import { sanitizeLlmText } from "../repository-analysis/source-sanitizer.js";

export type LlmMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  reasoning_content?: string | undefined;
  tool_call_id?: string;
  tool_calls?:
    | Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>
    | undefined;
};
export class LlmError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string(),
        message: z.object({
          role: z.literal("assistant"),
          content: z.string().nullable().optional(),
          reasoning_content: z.string().optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1).max(128),
                type: z.literal("function"),
                function: z.object({
                  name: z.string().max(80),
                  arguments: z.string(),
                }),
              }),
            )
            .optional(),
        }),
      }),
    )
    .length(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
  }),
});

@Injectable()
export class GlmProvider {
  constructor(
    private readonly config: AgentConfig,
    private readonly limiter: LlmLimiter,
  ) {}
  async complete(
    messages: LlmMessage[],
    signal: AbortSignal,
    availableTools = toolDefinitions,
    options: {
      maxOutput?: number;
      maxContent?: number;
      jsonOutput?: boolean;
    } = {},
  ) {
    if (this.limiter)
      return this.limiter.run(signal, (limitedSignal) =>
        this.request(messages, limitedSignal, availableTools, options),
      );
    return this.request(messages, signal, availableTools, options);
  }
  private async request(
    messages: LlmMessage[],
    signal: AbortSignal,
    availableTools: typeof toolDefinitions,
    options: { maxOutput?: number; maxContent?: number; jsonOutput?: boolean },
  ) {
    signal.throwIfAborted();
    messages = messages.map((message) => ({
      ...message,
      content:
        message.content === null ? null : sanitizeLlmText(message.content),
      ...(message.reasoning_content
        ? { reasoning_content: sanitizeLlmText(message.reasoning_content) }
        : {}),
      ...(message.tool_calls
        ? {
            tool_calls: message.tool_calls.map((call) => ({
              ...call,
              function: {
                ...call.function,
                arguments: sanitizeLlmText(call.function.arguments),
              },
            })),
          }
        : {}),
    }));
    const started = performance.now();
    logEvent("info", "glm.request_started", {
      model: this.config.model,
      jsonOutput: options.jsonOutput ?? false,
      inputChars: messages.reduce(
        (total, message) =>
          total +
          (message.content?.length ?? 0) +
          (message.reasoning_content?.length ?? 0),
        0,
      ),
    });
    const response = await fetch(
      "https://api.z.ai/api/paas/v4/chat/completions",
      {
        method: "POST",
        signal,
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.config.requireKey()}`,
        },
        body: JSON.stringify({
          model: this.config.model,
          messages,
          ...(availableTools.length
            ? { tools: availableTools, tool_choice: "auto" }
            : {}),
          stream: false,
          ...(options.jsonOutput
            ? { response_format: { type: "json_object" } }
            : {}),
          // Chat uses the provider's output limit, not an internal quota.
          // Artifact generation can still request a specific response size.
          ...(options.maxOutput ? { max_tokens: options.maxOutput } : {}),
          thinking: { type: "enabled", clear_thinking: false },
          ...(/^glm-5\.[23](?:-|$)/.test(this.config.model)
            ? { reasoning_effort: this.config.reasoningEffort }
            : {}),
        }),
      },
    );
    if (!response.ok) {
      logEvent("warn", "glm.request_rejected", {
        upstreamStatus: response.status,
        durationMs: Math.round(performance.now() - started),
      });
      await response.body?.cancel();
      throw new LlmError(
        response.status === 429
          ? "PROVIDER_RATE_LIMIT"
          : response.status === 401 || response.status === 403
            ? "PROVIDER_AUTH"
            : "PROVIDER_UNAVAILABLE",
      );
    }
    const reader = response.body?.getReader();
    if (!reader) throw new LlmError("INVALID_RESPONSE");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_000_000) {
          await reader.cancel();
          throw new LlmError("INVALID_RESPONSE");
        }
        chunks.push(value);
      }
      const schema = options.maxContent
        ? responseSchema.extend({
            choices: z
              .array(
                z.object({
                  finish_reason: z.string(),
                  message: z.object({
                    role: z.literal("assistant"),
                    content: z
                      .string()
                      .max(Math.min(options.maxContent, 220000))
                      .nullable(),
                    reasoning_content: z.string().optional(),
                  }),
                }),
              )
              .length(1),
          })
        : responseSchema;
      const result = schema.safeParse(
        JSON.parse(Buffer.concat(chunks).toString("utf8")),
      );
      if (!result.success) throw new LlmError("INVALID_RESPONSE");
      const choice = result.data.choices[0]!;
      logAiOutput(choice.message.content);
      for (const call of (choice.message as LlmMessage).tool_calls ?? []) {
        logEvent("info", "glm.tool_requested", { tool: call.function.name });
        if (
          ["propor_plano", "propor_arquitetura_sem_custo"].includes(
            call.function.name,
          )
        )
          logAiOutput(call.function.arguments);
      }
      if (!["stop", "tool_calls"].includes(choice.finish_reason))
        throw new LlmError("INCOMPLETE_RESPONSE");
      const { content, ...rest } = choice.message;
      logEvent("info", "glm.request_completed", {
        inputTokens: result.data.usage.prompt_tokens,
        outputTokens: result.data.usage.completion_tokens,
        outputChars: content?.length ?? 0,
        durationMs: Math.round(performance.now() - started),
      });
      return {
        message: { ...rest, content: content ?? null } as LlmMessage,
        usage: result.data.usage,
      };
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof LlmError) throw error;
      throw new LlmError("INVALID_RESPONSE");
    } finally {
      reader.releaseLock();
    }
  }
}
