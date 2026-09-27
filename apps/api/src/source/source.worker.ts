import { Injectable, OnModuleInit, OnModuleDestroy } from "@nestjs/common";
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
export class SourceWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: SourceRepository,
    private readonly source: SourceService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    logEvent("info", "worker.configured", {
      worker: "source",
      enabled: this.config.get("SOURCE_WORKER_ENABLED") !== "false",
    });
    if (this.config.get("SOURCE_WORKER_ENABLED") === "false") return;
    this.schedule(0);
  }
  private schedule(delay: number) {
    if (this.stopping.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch((error) =>
          logEvent("error", "worker.poll_failed", {
            worker: "source",
            ...errorFields(error),
          }),
        )
        .finally(() => this.schedule(5000));
    }, delay);
    this.timer.unref();
  }
  async tick() {
    const job = await this.repository.claim();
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
            job.attempts < 3;
          logEvent("error", "job.failed", {
            ...errorFields(error),
            code,
            retryable: retry,
            durationMs: Math.round(performance.now() - started),
          });
          await this.repository.fail(job.id, job.leaseId!, code, retry);
        }
      },
    );
  }
  async onModuleDestroy() {
    logEvent("info", "worker.stopping", { worker: "source" });
    this.stopping.abort();
    clearTimeout(this.timer);
    await this.active;
  }
}
