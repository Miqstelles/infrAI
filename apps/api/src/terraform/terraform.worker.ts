import { UnrecoverableError } from "bullmq";
import { type JobAttempt, retryableGeneration } from "../jobs/job-contracts.js";
import { Injectable, Optional } from "@nestjs/common";
import { InfracostService } from "./infracost.service.js";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { TerraformRepository } from "./terraform.repository.js";
import { SourceRepository } from "../source/source.repository.js";
import { GitHubRepository } from "../github/github.repository.js";
import { AgentConfig } from "../agent/agent.config.js";
import { LlmError } from "../agent/glm.provider.js";
import { TerraformGenerator } from "./terraform.generator.js";
import { dynamicArchitectureSchema } from "./architecture.contracts.js";
import { GenerationError } from "./dynamic-files.js";
import {
  errorFields,
  logEvent,
  withLogContext,
} from "../observability/logging.js";

export const generationInputSchema = z.object({
  ownerId: z.uuid(),
  projectId: z.uuid(),
  connectionId: z.uuid(),
  branch: z.string(),
  commitSha: z.string().regex(/^[a-f0-9]{40}$/),
  repository: z.string(),
  architecture: dynamicArchitectureSchema,
  summary: z.string().max(2000),
  assumptions: z.unknown(),
});

@Injectable()
export class TerraformWorker {
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: TerraformRepository,
    private readonly sources: SourceRepository,
    private readonly github: GitHubRepository,
    private readonly generator: TerraformGenerator,
    private readonly config: ConfigService,
    private readonly agentConfig: AgentConfig,
    @Optional() private readonly costs?: InfracostService,
  ) {}
  async process(id: string, attempt: JobAttempt) {
    const job = await this.repository.claimGeneration(id, attempt.queueJobId);
    if (!job) return;
    return withLogContext({ worker: "terraform", jobId: job.id }, async () => {
      const started = performance.now();
      logEvent("info", "job.started");
      let generationSignal: AbortSignal | undefined;
      try {
        const input = generationInputSchema.parse(job.jobInput);
        const project =
          job.infrastructurePlan.alternative.recommendation.demandProfile
            .project;
        if (
          project.id !== input.projectId ||
          project.ownerId !== input.ownerId ||
          project.archivedAt
        )
          throw new GenerationError("PROJECT_UNAVAILABLE");
        const checkConnection = async () => {
          const connection = await this.github.connectedProject(
            input.ownerId,
            input.projectId,
          );
          if (
            !connection ||
            connection.id !== input.connectionId ||
            connection.fullName !== input.repository ||
            connection.defaultBranch !== input.branch
          )
            throw new GenerationError("CONNECTION_CHANGED");
        };
        await checkConnection();
        if (
          !job.sourceSnapshotId ||
          job.sourceSnapshot?.commitSha !== input.commitSha
        )
          throw new GenerationError("SOURCE_CHANGED");
        const context = await this.sources.generationContext(
          input.ownerId,
          input.projectId,
          job.sourceSnapshotId,
        );
        const signal = AbortSignal.any([
          this.stopping.signal,
          AbortSignal.timeout(10 * 60000),
        ]);
        generationSignal = signal;
        const generated = await this.generator.generate(
          {
            ...input,
            files: context.files,
            report: context.snapshot.inspectionReport,
          },
          signal,
          (stage) => {
            logEvent("info", "terraform.stage", {
              stage,
              projectId: input.projectId,
            });
            return this.repository.generationStage(job.id, job.leaseId!, stage);
          },
          (draft) =>
            this.repository.checkpointRepair(job.id, job.leaseId!, draft),
        );
        signal.throwIfAborted();
        await checkConnection();
        const latest = await this.sources.latest(
          input.ownerId,
          input.projectId,
        );
        if (latest?.id !== job.sourceSnapshotId)
          throw new GenerationError("SOURCE_CHANGED");
        if (this.costs)
          await this.repository.generationStage(
            job.id,
            job.leaseId!,
            "ESTIMATING_COST",
          );
        const costEstimate = await this.costs?.estimate(
          generated.files,
          signal,
        );
        await this.repository.finishGeneration(job.id, job.leaseId!, {
          ...input,
          ...generated,
          validation: {
            ...generated.validation,
            ...(costEstimate ? { costEstimate } : {}),
          },
        });
        logEvent("info", "job.completed", {
          projectId: input.projectId,
          filesCount: generated.files.length,
          durationMs: Math.round(performance.now() - started),
        });
      } catch (error) {
        const code =
          generationSignal?.aborted &&
          generationSignal.reason instanceof DOMException &&
          generationSignal.reason.name === "TimeoutError"
            ? "GENERATION_EXPIRED"
            : error instanceof z.ZodError
              ? "INVALID_GENERATION_INPUT"
              : error instanceof GenerationError || error instanceof LlmError
                ? error.code.split(":")[0]!
                : "GENERATION_INTERRUPTED";
        const retry = !attempt.lastAttempt && retryableGeneration(code);
        const failed = await this.repository.failGeneration(
          job.id,
          job.leaseId!,
          code,
          retry,
        );
        // A user may have finalized the reviewed draft while the model was busy.
        if (failed?.count === 0) return;
        logEvent("error", "job.failed", {
          ...errorFields(error),
          code,
          durationMs: Math.round(performance.now() - started),
        });
        if (retry) throw new Error(code);
        throw new UnrecoverableError(code);
      }
    });
  }
  stop() {
    this.stopping.abort();
  }
}
