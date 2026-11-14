import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { DeploymentsController } from "./deployments.controller.js";
import { DeploymentsRepository } from "./deployments.repository.js";
import { DeploymentsService } from "./deployments.service.js";
import { DeploymentCloud } from "./deployment-cloud.js";
import { DeploymentIdentity } from "./deployment-identity.js";
import { DeploymentIdentityController } from "./deployment-identity.controller.js";
import { SsoRepository } from "./sso.repository.js";
import { SsoService } from "./sso.service.js";
import { SsoController } from "./sso.controller.js";
import { ConsoleRepository } from "./console.repository.js";
import { ConsoleService } from "./console.service.js";
import { ConsoleController } from "./console.controller.js";
import { GitHubModule } from "../github/github.module.js";
import { SiteSourceService } from "./site-source.service.js";

@Module({
  imports: [AuthModule, RepositoriesModule, GitHubModule],
  controllers: [
    DeploymentsController,
    DeploymentIdentityController,
    SsoController,
    ConsoleController,
  ],
  providers: [
    DeploymentsRepository,
    DeploymentsService,
    DeploymentCloud,
    DeploymentIdentity,
    SsoRepository,
    SsoService,
    ConsoleRepository,
    ConsoleService,
    SiteSourceService,
  ],
  exports: [
    DeploymentsRepository,
    DeploymentsService,
    DeploymentCloud,
    DeploymentIdentity,
  ],
})
export class DeploymentsModule {}
