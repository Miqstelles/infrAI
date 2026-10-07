import { Module } from "@nestjs/common";
import { RuntimeModule } from "../runtime.module.js";
import { RepositoriesModule } from "../database/repositories.module.js";
import { GitHubModule } from "../github/github.module.js";
import { TerraformModule } from "../terraform/terraform.module.js";
import { CodebaseModule } from "../codebase/codebase.module.js";
import { SourceWorker } from "../source/source.worker.js";
import { TerraformWorker } from "../terraform/terraform.worker.js";
import { CodebaseWorker } from "../codebase/codebase.worker.js";
import { QueueRuntime } from "./queue-runtime.js";

@Module({
  imports: [
    RuntimeModule,
    RepositoriesModule,
    GitHubModule,
    TerraformModule,
    CodebaseModule,
  ],
  providers: [SourceWorker, TerraformWorker, CodebaseWorker, QueueRuntime],
})
export class WorkerModule {}
