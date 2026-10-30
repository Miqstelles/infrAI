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

@Module({
  imports: [AuthModule, RepositoriesModule],
  controllers: [
    DeploymentsController,
    DeploymentIdentityController,
    SsoController,
  ],
  providers: [
    DeploymentsRepository,
    DeploymentsService,
    DeploymentCloud,
    DeploymentIdentity,
    SsoRepository,
    SsoService,
  ],
  exports: [
    DeploymentsRepository,
    DeploymentsService,
    DeploymentCloud,
    DeploymentIdentity,
  ],
})
export class DeploymentsModule {}
