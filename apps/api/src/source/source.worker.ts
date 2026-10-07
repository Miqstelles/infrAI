import { UnrecoverableError } from "bullmq";
import { type JobAttempt, retryableGeneration } from "../jobs/job-contracts.js";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SourceRepository } from "./source.repository.js";
import { InspectionError, SourceService } from "./source.service.js";
import { GitHubRequestError } from "../github/github-api.service.js";
import {
  errorFields,
  logEvent,
  withLogContext,
} from "../observability/logging.js";

@Injectable()
export class SourceWorker {
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: SourceRepository,
    private readonly source: SourceService,
    private readonly config: ConfigService,
  ) {}
  async process(id: string, attempt: JobAttempt) {
    const job = await this.repository.claim(id, attempt.queueJobId);
    if (!job) return;
    return withLogContext(
      { worker: "source", jobId: job.id, projectId: job.projectId },
      async () => {
        logEvent("info", "job.started", { attempt: job.attempts });
        const started = performance.now();
        try {
          await this.source.process(
            job,
            AbortSignal.any([
              this.stopping.signal,
              AbortSignal.timeout(15 * 60000),
            ]),
          );
          logEvent("info", "job.completed", {
            durationMs: Math.round(performance.now() - started),
          });
        } catch (error) {
          const code =
            error instanceof InspectionError
              ? error.code
              : error instanceof GitHubRequestError
                ? `GITHUB_${error.upstreamStatus}`
                : "INSPECTION_INTERRUPTED";
          const retry =
            !(error instanceof InspectionError) &&
            !(
              error instanceof GitHubRequestError &&
              [401, 404, 422].includes(error.upstreamStatus)
            ) &&
            !attempt.lastAttempt;
          logEvent("error", "job.failed", {
            ...errorFields(error),
            code,
            retryable: retry,
            durationMs: Math.round(performance.now() - started),
          });
          await this.repository.fail(job.id, job.leaseId!, code, retry);
          if (retry) throw new Error(code);
          throw new UnrecoverableError(code);
        }
      },
    );
  }
  stop() {
    this.stopping.abort();
  }
}
