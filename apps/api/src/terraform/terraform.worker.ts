import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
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
export class TerraformWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TerraformWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: TerraformRepository,
    private readonly sources: SourceRepository,
    private readonly github: GitHubRepository,
    private readonly generator: TerraformGenerator,
    private readonly config: ConfigService,
    private readonly agentConfig: AgentConfig,
  ) {}
  onModuleInit() {
    if (
      this.config.get("TERRAFORM_WORKER_ENABLED") === "false" ||
      !this.agentConfig.enabled
    )
      return;
    this.schedule(0);
  }
  private schedule(delay: number) {
    if (this.stopping.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch(() =>
          this.logger.error(
            "Falha na fila Terraform; nova consulta em 5 segundos.",
          ),
        )
        .finally(() => this.schedule(5000));
    }, delay);
    this.timer.unref();
  }
  async tick() {
    const job = await this.repository.claimGeneration();
    if (!job) return;
    try {
      const input = generationInputSchema.parse(job.jobInput);
      const project =
        job.infrastructurePlan.alternative.recommendation.demandProfile.project;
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
      const generated = await this.generator.generate(
        {
          ...input,
          files: context.files,
          report: context.snapshot.inspectionReport,
        },
        signal,
        (stage) => this.repository.generationStage(job.id, job.leaseId!, stage),
      );
      signal.throwIfAborted();
      await checkConnection();
      const latest = await this.sources.latest(input.ownerId, input.projectId);
      if (latest?.id !== job.sourceSnapshotId)
        throw new GenerationError("SOURCE_CHANGED");
      await this.repository.finishGeneration(job.id, job.leaseId!, {
        ...input,
        ...generated,
      });
    } catch (error) {
      const code =
        error instanceof GenerationError || error instanceof LlmError
          ? error.code.split(":")[0]!
          : "GENERATION_INTERRUPTED";
      await this.repository.failGeneration(job.id, job.leaseId!, code);
    }
  }
  async onModuleDestroy() {
    this.stopping.abort();
    clearTimeout(this.timer);
    await this.active;
  }
}
