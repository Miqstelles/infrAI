import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SourceRepository } from "./source.repository.js";
import { InspectionError, SourceService } from "./source.service.js";
import { GitHubRequestError } from "../github/github-api.service.js";

@Injectable()
export class SourceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SourceWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private active?: Promise<void>;
  private readonly stopping = new AbortController();
  constructor(
    private readonly repository: SourceRepository,
    private readonly source: SourceService,
    private readonly config: ConfigService,
  ) {}
  onModuleInit() {
    if (this.config.get("SOURCE_WORKER_ENABLED") === "false") return;
    this.schedule(0);
  }
  private schedule(delay: number) {
    if (this.stopping.signal.aborted) return;
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch(() =>
          this.logger.error(
            "Falha na fila de inspeção; nova tentativa em 5 segundos.",
          ),
        )
        .finally(() => this.schedule(5000));
    }, delay);
    this.timer.unref();
  }
  async tick() {
    const job = await this.repository.claim();
    if (!job) return;
    try {
      await this.source.process(
        job,
        AbortSignal.any([
          this.stopping.signal,
          AbortSignal.timeout(15 * 60000),
        ]),
      );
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
      await this.repository.fail(job.id, job.leaseId!, code, retry);
    }
  }
  async onModuleDestroy() {
    this.stopping.abort();
    clearTimeout(this.timer);
    await this.active;
  }
}
