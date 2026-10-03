import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { GitHubModule } from "../github/github.module.js";
import { SourceService } from "../source/source.service.js";
import { SourceWorker } from "../source/source.worker.js";
import { TerraformController } from "./terraform.controller.js";
import { TerraformService } from "./terraform.service.js";
import { TerraformValidator } from "./terraform-validator.js";
import { GitHubPublisher } from "./github-publisher.js";
import { TerraformWorker } from "./terraform.worker.js";
import { TerraformGenerator } from "./terraform.generator.js";
import { DynamicValidator } from "./dynamic-validator.js";
import { AgentConfig } from "../agent/agent.config.js";
import { GlmProvider } from "../agent/glm.provider.js";

@Module({
  imports: [AuthModule, RepositoriesModule, GitHubModule],
  controllers: [TerraformController],
  providers: [
    SourceService,
    SourceWorker,
    TerraformService,
    TerraformValidator,
    TerraformWorker,
    TerraformGenerator,
    DynamicValidator,
    AgentConfig,
    GlmProvider,
  ],
  exports: [TerraformGenerator, TerraformValidator, AgentConfig],
})
export class TerraformModule {}
