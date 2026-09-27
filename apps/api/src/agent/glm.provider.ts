import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AgentConfig } from "./agent.config.js";
import { toolDefinitions } from "./agent.contracts.js";
import { logEvent } from "../observability/logging.js";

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
          content: z.string().max(30000).nullable().optional(),
          reasoning_content: z.string().max(150000).optional(),
          tool_calls: z
            .array(
              z.object({
                id: z.string().min(1).max(128),
                type: z.literal("function"),
                function: z.object({
                  name: z.string().max(80),
                  arguments: z.string().max(16000),
                }),
              }),
            )
            .max(8)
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
  constructor(private readonly config: AgentConfig) {}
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
    signal.throwIfAborted();
    const started = performance.now();
    logEvent("info", "glm.request_started", {
      model: this.config.model,
      jsonOutput: options.jsonOutput ?? false,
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
          max_tokens: Math.min(
            options.maxOutput ?? this.config.maxOutput,
            16000,
          ),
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
                    reasoning_content: z.string().max(150000).optional(),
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
      if (!["stop", "tool_calls"].includes(choice.finish_reason))
        throw new LlmError("INCOMPLETE_RESPONSE");
      const { content, ...rest } = choice.message;
      logEvent("info", "glm.request_completed", {
        inputTokens: result.data.usage.prompt_tokens,
        outputTokens: result.data.usage.completion_tokens,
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
