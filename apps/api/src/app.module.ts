import { RuntimeModule } from "./runtime.module.js";
import { Module } from "@nestjs/common";
import { AgentModule } from "./agent/agent.module.js";
import { CodebaseModule } from "./codebase/codebase.module.js";
import { TerraformModule } from "./terraform/terraform.module.js";
import { GitHubModule } from "./github/github.module.js";
import { HealthModule } from "./health/health.module.js";
import { DeploymentsModule } from "./deployments/deployments.module.js";

@Module({
  imports: [
    RuntimeModule,
    HealthModule,
    GitHubModule,
    AgentModule,
    TerraformModule,
    CodebaseModule,
    DeploymentsModule,
  ],
})
export class AppModule {}
