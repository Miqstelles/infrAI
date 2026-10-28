import { z } from "zod";
import { ScaffoldGenerator } from "./scaffold-generator.js";
import { UnrecoverableError } from "bullmq";
import { type JobAttempt, retryableGeneration } from "../jobs/job-contracts.js";
import { Injectable, HttpException, Optional } from "@nestjs/common";
import { InfracostService } from "../terraform/infracost.service.js";
import { ConfigService } from "@nestjs/config";
import { CodebaseRepository } from "./codebase.repository.js";
import {
  generationInputSchema,
  BUNDLE_VERSION,
  checkedBundle,
  mergeBundle,
  planHash,
} from "./terraform-bundle.js";
import {
  scaffoldFilesSchema,
  scaffoldHash,
  scaffoldStackSchema,
} from "./codebase.contracts.js";
import { TerraformRepository } from "../terraform/terraform.repository.js";
import { TerraformGenerator } from "../terraform/terraform.generator.js";
import { TerraformValidator } from "../terraform/terraform-validator.js";
import { awsTemplate } from "../terraform/aws-template.js";
import { GenerationError } from "../terraform/dynamic-files.js";
import { LlmError } from "../agent/glm.provider.js";
import { errorFields, logEvent } from "../observability/logging.js";

@Injectable()
export class CodebaseWorker {
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: CodebaseRepository,
    private readonly terraform: TerraformRepository,
    private readonly generator: TerraformGenerator,
    private readonly validator: TerraformValidator,
    private readonly config: ConfigService,
    private readonly scaffold: ScaffoldGenerator,
    @Optional() private readonly costs?: InfracostService,
  ) {}
  async process(id: string, attempt: JobAttempt) {
    const job = await this.repository.claimGeneration(id, attempt.queueJobId);
    if (!job) return;
    const started = performance.now();
    const fields = {
      worker: "codebase",
      jobId: job.id,
      projectId: job.projectId,
    };
    logEvent("info", "job.started", fields);
    const signal = AbortSignal.any([
      this.stopping.signal,
      AbortSignal.timeout(10 * 60000),
    ]);
    try {
      signal.throwIfAborted();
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
      let files;
      if (input.scaffoldHash === null) {
        await this.repository.generationStage(job.id, job.leaseId!, "SCAFFOLD");
        const generatedScaffold = await this.scaffold.generate(
          job.repositoryName,
          scaffoldStackSchema.parse(job.stack),
        );
        signal.throwIfAborted();
        files = generatedScaffold.files;
        input.scaffoldHash = generatedScaffold.contentHash;
        await this.repository.storeScaffold(job.id, job.leaseId!, files, input);
      } else {
        files = scaffoldFilesSchema.parse(job.files);
      }
      if (scaffoldHash(files) !== input.scaffoldHash)
        throw new GenerationError("SOURCE_CHANGED");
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
          (draft) =>
            this.repository.checkpointRepair(job.id, job.leaseId!, draft),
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
      if (this.costs) await progress("ESTIMATING_COST");
      const costEstimate = await this.costs?.estimate(generated.files, signal);
      const validation = {
        ...generated.validation,
        ...(costEstimate ? { costEstimate } : {}),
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
        signal.aborted &&
        signal.reason instanceof DOMException &&
        signal.reason.name === "TimeoutError"
          ? "GENERATION_EXPIRED"
          : error instanceof z.ZodError
            ? "INVALID_GENERATION_INPUT"
            : error instanceof GenerationError || error instanceof LlmError
              ? error.code.split(":")[0]!
              : error instanceof HttpException && error.getStatus() === 503
                ? "TERRAFORM_UNAVAILABLE"
                : error instanceof HttpException && error.getStatus() < 500
                  ? "CODEBASE_INPUT_INVALID"
                  : "GENERATION_INTERRUPTED";
      const retry = !attempt.lastAttempt && retryableGeneration(code);
      const failed = await this.repository.failGeneration(
        job.id,
        job.leaseId!,
        code,
        retry,
      );
      if (failed?.count === 0) return;
      logEvent("error", "job.failed", {
        ...fields,
        ...errorFields(error),
        code,
      });
      if (retry) throw new Error(code);
      throw new UnrecoverableError(code);
    }
  }
  stop() {
    this.stopping.abort();
  }
}
