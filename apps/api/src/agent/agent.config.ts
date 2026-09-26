import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

@Injectable()
export class AgentConfig {
  readonly model: string;
  readonly maxOutput: number;
  readonly turnBudget: number;
  readonly sessionBudget: number;
  readonly dailyBudget: number;
  readonly timeoutMs: number;
  readonly reasoningEffort: "low" | "high" | "max";
  readonly maxTools = 8;
  readonly maxModelCalls = 5;
  readonly maxCatalogCalls = 2;

  constructor(private readonly config: ConfigService) {
    this.timeoutMs = this.integer("AGENT_TIMEOUT_MS", 120000, 60000, 120000);
    const effort = config.get<string>("GLM_REASONING_EFFORT") ?? "low";
    if (!["low", "high", "max"].includes(effort))
      throw new Error("GLM_REASONING_EFFORT must be low, high or max");
    this.reasoningEffort = effort as "low" | "high" | "max";
    this.model = config.get<string>("GLM_MODEL")?.trim() || "glm-5.3-flash";
    if (!/^glm-[a-z0-9.-]{1,100}$/.test(this.model))
      throw new Error("Invalid GLM_MODEL");
    this.maxOutput = this.integer("AGENT_MAX_OUTPUT_TOKENS", 2048, 256, 8192);
    this.turnBudget = this.integer(
      "AGENT_TURN_TOKEN_BUDGET",
      60000,
      10000,
      200000,
    );
    this.sessionBudget = this.integer(
      "AGENT_SESSION_TOKEN_BUDGET",
      240000,
      this.turnBudget,
      2000000,
    );
    this.dailyBudget = this.integer(
      "AGENT_DAILY_TOKEN_BUDGET",
      600000,
      this.turnBudget,
      10000000,
    );
    const enabled = config.get<string>("AGENT_ENABLED");
    if (enabled && !["true", "false"].includes(enabled))
      throw new Error("AGENT_ENABLED must be true or false");
  }

  get enabled() {
    return (
      this.config.get<string>("AGENT_ENABLED") === "true" &&
      !!this.config.get<string>("GLM_API_KEY")?.trim()
    );
  }
  requireKey() {
    if (!this.enabled)
      throw new ServiceUnavailableException(
        "Consultor indisponível. Configure AGENT_ENABLED e GLM_API_KEY na API.",
      );
    return this.config.get<string>("GLM_API_KEY")!.trim();
  }
  private integer(name: string, fallback: number, min: number, max: number) {
    const n = Number(this.config.get(name) ?? fallback);
    if (!Number.isInteger(n) || n < min || n > max)
      throw new Error(`${name} must be between ${min} and ${max}`);
    return n;
  }
}
