import { Module } from "@nestjs/common";
import { DatabaseModule } from "./database.module.js";
import { AgentRepository } from "../agent/agent.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { CatalogRepository } from "../catalog/catalog.repository.js";
import { RecommendationsRepository } from "../recommendations/recommendations.repository.js";
import { GitHubRepository } from "../github/github.repository.js";
import { IdentityRepository } from "../identity/identity.repository.js";
import { SourceRepository } from "../source/source.repository.js";
import { TerraformRepository } from "../terraform/terraform.repository.js";
import { CodebaseRepository } from "../codebase/codebase.repository.js";

const repositories = [
  AgentRepository,
  ProjectsRepository,
  CatalogRepository,
  RecommendationsRepository,
  GitHubRepository,
  IdentityRepository,
  SourceRepository,
  TerraformRepository,
  CodebaseRepository,
];
@Module({
  imports: [DatabaseModule],
  providers: repositories,
  exports: repositories,
})
export class RepositoriesModule {}
