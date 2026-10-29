import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { DeploymentsController } from "./deployments.controller.js";
import { DeploymentsRepository } from "./deployments.repository.js";
import { DeploymentsService } from "./deployments.service.js";
import { DeploymentCloud } from "./deployment-cloud.js";

@Module({
  imports: [AuthModule, RepositoriesModule],
  controllers: [DeploymentsController],
  providers: [DeploymentsRepository, DeploymentsService, DeploymentCloud],
})
export class DeploymentsModule {}
