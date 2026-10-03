import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  HttpException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CodebaseRepository } from "./codebase.repository.js";
import {
  generationInputSchema,
  BUNDLE_VERSION,
  checkedBundle,
  mergeBundle,
  planHash,
} from "./terraform-bundle.js";
import { scaffoldFilesSchema, scaffoldHash } from "./codebase.contracts.js";
import { TerraformRepository } from "../terraform/terraform.repository.js";
import { TerraformGenerator } from "../terraform/terraform.generator.js";
import { TerraformValidator } from "../terraform/terraform-validator.js";
import { awsTemplate } from "../terraform/aws-template.js";
import { GenerationError } from "../terraform/dynamic-files.js";
import { LlmError } from "../agent/glm.provider.js";
import { errorFields, logEvent } from "../observability/logging.js";

@Injectable()
export class CodebaseWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: CodebaseRepository,
    private readonly terraform: TerraformRepository,
    private readonly generator: TerraformGenerator,
    private readonly validator: TerraformValidator,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    const enabled = this.config.get("CODEBASE_WORKER_ENABLED") !== "false";
    logEvent("info", "worker.configured", { worker: "codebase", enabled });
    if (enabled) this.schedule(0);
  }
  private schedule(delay: number) {
    if (this.stopping.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch((error) =>
          logEvent("error", "worker.poll_failed", {
            worker: "codebase",
            ...errorFields(error),
          }),
        )
        .finally(() => this.schedule(5000));
    }, delay);
    this.timer.unref();
  }
  async tick() {
    const job = await this.repository.claimGeneration();
    if (!job) return;
    const started = performance.now();
    const fields = {
      worker: "codebase",
      jobId: job.id,
      projectId: job.projectId,
    };
    logEvent("info", "job.started", fields);
    try {
      const input = generationInputSchema.parse(job.generationInput);
      if (
        planHash(input.recommendationId, input.alternativeId, input.plan) !==
        input.planHash
      )
        throw new GenerationError("ARCHITECTURE_CHANGED");
      if (
        job.project.ownerId !== input.ownerId ||
        job.projectId !== input.projectId ||
        job.project.archivedAt ||
        job.installation.ownerId !== input.ownerId ||
        job.installation.status !== "ACTIVE"
      )
        throw new GenerationError("PROJECT_UNAVAILABLE");
      await this.terraform.alternative(
        input.ownerId,
        input.projectId,
        input.recommendationId,
        input.alternativeId,
      );
      const files = scaffoldFilesSchema.parse(job.files);
      if (scaffoldHash(files) !== input.scaffoldHash)
        throw new GenerationError("SOURCE_CHANGED");
      const signal = AbortSignal.any([
        this.stopping.signal,
        AbortSignal.timeout(10 * 60000),
      ]);
      const progress = (stage: string) =>
        this.repository.generationStage(job.id, job.leaseId!, stage);
      let generated;
      if (input.plan.kind === "dynamic") {
        generated = await this.generator.generate(
          {
            architecture: input.plan.architecture,
            summary: input.summary,
            assumptions: input.assumptions,
            scaffoldHash: input.scaffoldHash,
            files,
            report: { kind: "SCAFFOLD", stack: job.stack },
          },
          signal,
          progress,
        );
      } else {
        await progress("VALIDATING");
        const template = awsTemplate(
          input.plan.architecture.services,
          input.scaffoldHash,
          input.plan.unpriced,
        );
        const readme = template.find((file) =>
          file.path.endsWith("README.md"),
        )!;
        readme.content = readme.content
          .replace(
            `Código inspecionado no commit ${input.scaffoldHash}`,
            `Base inicial gerada com Better-T-Stack. Scaffold SHA-256 ${input.scaffoldHash}`,
          )
          .replaceAll("Este PR", "Esta entrega")
          .replaceAll("baixar o PR", "baixar o pacote");
        generated = await this.validator.validate(template);
      }
      signal.throwIfAborted();
      await this.terraform.alternative(
        input.ownerId,
        input.projectId,
        input.recommendationId,
        input.alternativeId,
      );
      const combined = mergeBundle(files, generated.files);
      const validation = {
        ...generated.validation,
        version: BUNDLE_VERSION,
        valid: true,
        recommendationId: input.recommendationId,
        alternativeId: input.alternativeId,
        planHash: input.planHash,
        scaffoldHash: input.scaffoldHash,
        terraformHash: scaffoldHash(generated.files),
        deliveryMode: input.deliveryMode,
      };
      checkedBundle(combined, validation);
      await this.repository.finishGeneration(
        job.id,
        job.leaseId!,
        combined,
        validation,
      );
      logEvent("info", "job.completed", {
        ...fields,
        filesCount: combined.length,
        durationMs: Math.round(performance.now() - started),
      });
    } catch (error) {
      const code =
        error instanceof GenerationError || error instanceof LlmError
          ? error.code.split(":")[0]!
          : error instanceof HttpException && error.getStatus() === 503
            ? "TERRAFORM_UNAVAILABLE"
            : "GENERATION_INTERRUPTED";
      await this.repository.failGeneration(job.id, job.leaseId!, code);
      logEvent("error", "job.failed", {
        ...fields,
        ...errorFields(error),
        code,
      });
    }
  }
  async onModuleDestroy() {
    this.stopping.abort();
    clearTimeout(this.timer);
    await this.active;
  }
}
