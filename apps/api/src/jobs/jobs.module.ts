import { OutboxRepository } from "./outbox.repository.js";
import { Global, Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module.js";
import { JobsService } from "./jobs.service.js";
import { LlmLimiter } from "./llm-limiter.js";

@Global()
@Module({
  imports: [DatabaseModule],
  providers: [OutboxRepository, JobsService, LlmLimiter],
  exports: [JobsService, LlmLimiter],
})
export class JobsModule {}
