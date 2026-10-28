import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { GitHubModule } from "../github/github.module.js";
import { SourceService } from "../source/source.service.js";
import { TerraformController } from "./terraform.controller.js";
import { TerraformService } from "./terraform.service.js";
import { TerraformValidator } from "./terraform-validator.js";
import { GitHubPublisher } from "./github-publisher.js";
import { TerraformGenerator } from "./terraform.generator.js";
import { DynamicValidator } from "./dynamic-validator.js";
import { AgentConfig } from "../agent/agent.config.js";
import { GlmProvider } from "../agent/glm.provider.js";
import { SemanticArchitectureAnalyzer } from "../repository-analysis/semantic-analysis/llm-analyzer.js";
import { InfracostRunner, InfracostService } from "./infracost.service.js";

@Module({
  imports: [AuthModule, RepositoriesModule, GitHubModule],
  controllers: [TerraformController],
  providers: [
    SourceService,
    TerraformService,
    TerraformValidator,
    TerraformGenerator,
    DynamicValidator,
    AgentConfig,
    GlmProvider,
    SemanticArchitectureAnalyzer,
    InfracostRunner,
    InfracostService,
  ],
  exports: [
    TerraformGenerator,
    TerraformValidator,
    AgentConfig,
    SourceService,
    InfracostService,
  ],
})
export class TerraformModule {}
