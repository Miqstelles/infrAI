import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { GitHubModule } from "../github/github.module.js";
import { CodebaseController } from "./codebase.controller.js";
import { CodebaseService } from "./codebase.service.js";
import { ScaffoldGenerator } from "./scaffold-generator.js";
import { TerraformModule } from "../terraform/terraform.module.js";
import { CodebaseWorker } from "./codebase.worker.js";
import { TerraformValidator } from "../terraform/terraform-validator.js";
import { GlmProvider } from "../agent/glm.provider.js";
import { CodebaseStackResolver } from "./codebase-stack-resolver.js";
@Module({
  imports: [AuthModule, RepositoriesModule, GitHubModule, TerraformModule],
  controllers: [CodebaseController],
  providers: [
    CodebaseService,
    ScaffoldGenerator,
    CodebaseWorker,
    TerraformValidator,
    GlmProvider,
    CodebaseStackResolver,
  ],
})
export class CodebaseModule {}
