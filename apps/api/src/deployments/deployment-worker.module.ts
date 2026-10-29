import { Module } from "@nestjs/common";
import { RuntimeModule } from "../runtime.module.js";
import { DeploymentsModule } from "./deployments.module.js";
import { DeploymentWorker } from "./deployment.worker.js";
import { DeploymentRuntime } from "./deployment-runtime.js";

@Module({
  imports: [RuntimeModule, DeploymentsModule],
  providers: [DeploymentWorker, DeploymentRuntime],
})
export class DeploymentWorkerModule {}
