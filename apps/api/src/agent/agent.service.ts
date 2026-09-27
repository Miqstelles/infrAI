import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AgentConfig } from "./agent.config.js";
import { AgentRunner } from "./agent.runner.js";
import { AgentTools } from "./agent.tools.js";
import { AgentRepository } from "./agent.repository.js";
import type { LlmMessage } from "./glm.provider.js";
import {
  errorFields,
  logEvent,
  withLogContext,
} from "../observability/logging.js";

@Injectable()
export class AgentService {
  constructor(
    private readonly repository: AgentRepository,
    private readonly config: AgentConfig,
    private readonly tools: AgentTools,
    private readonly runner: AgentRunner,
  ) {}

  async createSession(ownerId: string, projectId: string) {
    this.config.requireKey();
    await this.tools.project(ownerId, projectId);
    return this.repository.createSession(ownerId, projectId);
  }
  async listSessions(ownerId: string, projectId: string) {
    await this.tools.project(ownerId, projectId);
    return this.repository.listSessions(ownerId, projectId);
  }
  async getSession(ownerId: string, id: string) {
    return this.repository.getSession(ownerId, id);
  }
  async message(
    ownerId: string,
    id: string,
    input: { requestId: string; message: string },
  ) {
    this.config.requireKey();
    const leaseId = randomUUID();
    const claimed = await this.repository.claimTurn(
      ownerId,
      id,
      input,
      leaseId,
      this.config,
    );
    if (claimed.duplicate) return this.getSession(ownerId, id);

    return withLogContext(
      { runId: claimed.turn.id, projectId: claimed.session.projectId },
      async () => {
        logEvent("info", "agent.turn_started");
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          this.config.timeoutMs,
        );
        try {
          const history = await this.repository.history(id);
          const messages: LlmMessage[] = history.reverse().flatMap((turn) => [
            { role: "user" as const, content: turn.userMessage.slice(0, 1000) },
            {
              role: "assistant" as const,
              content: (turn.answer ?? "").slice(0, 1500),
            },
          ]);
          const result = await this.runner.run(
            ownerId,
            claimed.session.projectId,
            messages,
            claimed.turn.userMessage,
            controller.signal,
          );
          await this.repository.completeTurn(
            ownerId,
            id,
            leaseId,
            claimed.turn.id,
            result,
            this.config.model,
            Date.now() - started,
          );
          logEvent(
            result.stopReason === "final_answer" ? "info" : "warn",
            "agent.turn_completed",
            {
              code: result.stopReason,
              inputTokens: result.inputTokens,
              outputTokens: result.outputTokens,
              durationMs: Date.now() - started,
            },
          );
        } catch (error) {
          logEvent("error", "agent.turn_failed", errorFields(error));
          // Failure after reservation must not leave a live lease or a permanently processing turn.
          await this.repository.failTurn(ownerId, id, leaseId, claimed.turn.id);
          throw error;
        } finally {
          clearTimeout(timer);
        }
        return this.getSession(ownerId, id);
      },
    );
  }

  async confirm(ownerId: string, id: string, draftId: string) {
    this.config.requireKey();
    return this.repository.confirm(ownerId, id, draftId, this.config.model);
  }
}
