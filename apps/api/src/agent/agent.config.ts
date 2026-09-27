import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

@Injectable()
export class AgentConfig {
  readonly model: string;
  readonly reasoningEffort: "low" | "high" | "max";

  constructor(private readonly config: ConfigService) {
    const effort = config.get<string>("GLM_REASONING_EFFORT") ?? "low";
    if (!["low", "high", "max"].includes(effort))
      throw new Error("GLM_REASONING_EFFORT must be low, high or max");
    this.reasoningEffort = effort as "low" | "high" | "max";
    this.model = config.get<string>("GLM_MODEL")?.trim() || "glm-5.3-flash";
    if (!/^glm-[a-z0-9.-]{1,100}$/.test(this.model))
      throw new Error("Invalid GLM_MODEL");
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
}
