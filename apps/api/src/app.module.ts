import { Module } from "@nestjs/common";
import { AgentModule } from "./agent/agent.module.js";
import { CodebaseModule } from "./codebase/codebase.module.js";
import { TerraformModule } from "./terraform/terraform.module.js";
import { ConfigModule } from "@nestjs/config";
import { validateEnvironment } from "./config/environment.js";
import { DatabaseModule } from "./database/database.module.js";
import { GitHubModule } from "./github/github.module.js";
import { HealthModule } from "./health/health.module.js";
import { ObservabilityModule } from "./observability/observability.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ["../../.env", ".env"],
      validate: validateEnvironment,
    }),
    DatabaseModule,
    HealthModule,
    GitHubModule,
    AgentModule,
    TerraformModule,
    CodebaseModule,
    ObservabilityModule,
  ],
})
export class AppModule {}
