import { RepositoriesModule } from "../database/repositories.module.js";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { AgentConfig } from "./agent.config.js";
import { AgentController } from "./agent.controller.js";
import { AgentService } from "./agent.service.js";
import { AgentTools } from "./agent.tools.js";
import { AgentRunner } from "./agent.runner.js";
import { GlmProvider } from "./glm.provider.js";
import { ProjectsController } from "./projects.controller.js";

@Module({
  imports: [AuthModule, RepositoriesModule],
  controllers: [AgentController, ProjectsController],
  providers: [AgentConfig, GlmProvider, AgentTools, AgentRunner, AgentService],
})
export class AgentModule {}
