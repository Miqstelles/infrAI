import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "./prisma.service.js";
import { IdentityRepository } from "../identity/identity.repository.js";
import { ProjectsRepository } from "../projects/projects.repository.js";
import { CatalogRepository } from "../catalog/catalog.repository.js";
import { RecommendationsRepository } from "../recommendations/recommendations.repository.js";
import { GitHubRepository } from "../github/github.repository.js";
import { AgentRepository } from "../agent/agent.repository.js";
import { SourceRepository } from "../source/source.repository.js";
import { TerraformRepository } from "../terraform/terraform.repository.js";
import { DeploymentsRepository } from "../deployments/deployments.repository.js";
import { OutboxRepository } from "../jobs/outbox.repository.js";
import { SsoRepository } from "../deployments/sso.repository.js";
import { ConsoleRepository } from "../deployments/console.repository.js";

// Explicit connection supplied by a guarded seed/test entrypoint; never loads .env.
export function createMaintenanceContext(connectionString: string) {
  const db = new PrismaService(
    new ConfigService({
      DATABASE_URL: connectionString,
      DATABASE_POOL_MAX: "3",
    }),
  );
  const projects = new ProjectsRepository(db);
  const catalog = new CatalogRepository(db);
  const recommendations = new RecommendationsRepository(db);
  return {
    repositories: {
      identity: new IdentityRepository(db),
      projects,
      catalog,
      recommendations,
      github: new GitHubRepository(db),
      agent: new AgentRepository(db, projects, catalog, recommendations),
      source: new SourceRepository(db),
      terraform: new TerraformRepository(db),
      deployments: new DeploymentsRepository(db),
      outbox: new OutboxRepository(db),
      sso: new SsoRepository(db),
      consoleLogin: new ConsoleRepository(db),
    },
    disconnect: () => db.$disconnect(),
  };
}
