import { RepositoriesModule } from "../database/repositories.module.js";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { GitHubApiService } from "./github-api.service.js";
import { GitHubConfig } from "./github.config.js";
import { GitHubController } from "./github.controller.js";
import { GitHubIntegrationService } from "./github-integration.service.js";
import { GitHubOAuthStateService } from "./github-oauth-state.service.js";
import { GitHubWebhookController } from "./github-webhook.controller.js";
import { GitHubWebhookService } from "./github-webhook.service.js";
import { CodebasePublisher } from "../codebase/codebase-publisher.js";
import { GitHubPublisher } from "../terraform/github-publisher.js";

@Module({
  imports: [AuthModule, RepositoriesModule],
  controllers: [GitHubController, GitHubWebhookController],
  providers: [
    GitHubConfig,
    GitHubApiService,
    GitHubOAuthStateService,
    GitHubIntegrationService,
    GitHubWebhookService,
    CodebasePublisher,
    GitHubPublisher,
  ],
  exports: [
    GitHubApiService,
    GitHubConfig,
    GitHubOAuthStateService,
    GitHubPublisher,
  ],
})
export class GitHubModule {}
