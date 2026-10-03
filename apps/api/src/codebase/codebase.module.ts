import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { GitHubModule } from "../github/github.module.js";
import { CodebaseController } from "./codebase.controller.js";
import { CodebaseService } from "./codebase.service.js";
import { ScaffoldGenerator } from "./scaffold-generator.js";
@Module({
  imports: [AuthModule, RepositoriesModule, GitHubModule],
  controllers: [CodebaseController],
  providers: [CodebaseService, ScaffoldGenerator],
})
export class CodebaseModule {}
