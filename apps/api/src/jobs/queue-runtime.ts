import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Worker, UnrecoverableError } from "bullmq";
import { z } from "zod";
import { JobsService } from "./jobs.service.js";
import {
  JOB_QUEUES,
  GENERATION_QUEUES,
  type DeliveryJob,
  type JobQueue,
} from "./job-contracts.js";
import { SourceWorker } from "../source/source.worker.js";
import { TerraformWorker } from "../terraform/terraform.worker.js";
import { CodebaseWorker } from "../codebase/codebase.worker.js";
import { AgentConfig } from "../agent/agent.config.js";
import {
  errorFields,
  logEvent,
  withLogContext,
} from "../observability/logging.js";

const payloadSchema = z.strictObject({ entityId: z.uuid() });

@Injectable()
export class QueueRuntime {
  private readonly workers: Worker<DeliveryJob>[] = [];
  private readonly finalizers = new Set<Promise<void>>();
  private closed = false;
  constructor(
    private readonly jobs: JobsService,
    private readonly config: ConfigService,
    private readonly source: SourceWorker,
    private readonly terraform: TerraformWorker,
    private readonly codebase: CodebaseWorker,
    private readonly agent: AgentConfig,
  ) {}

  async start() {
    const processors = {
      source: this.source,
      terraform: this.terraform,
      codebase: this.codebase,
    };
    for (const name of GENERATION_QUEUES) {
      const enabled =
        this.config.get(`${name.toUpperCase()}_WORKER_ENABLED`) !== "false" &&
        (name !== "terraform" || this.agent.enabled);
      const concurrency = Number(
        this.config.get(`${name.toUpperCase()}_WORKER_CONCURRENCY`) ??
          (name === "source" ? 2 : 1),
      );
      logEvent("info", "worker.configured", {
        worker: name,
        enabled,
        concurrency,
      });
      if (!enabled) continue;
      const worker = new Worker<DeliveryJob>(
        name,
        async (job) => {
          const parsed = payloadSchema.safeParse(job.data);
          if (!parsed.success || !job.id)
            throw new UnrecoverableError("INVALID_QUEUE_JOB");
          return withLogContext(
            { worker: name, jobId: parsed.data.entityId, queueJobId: job.id },
            async () => {
              logEvent("info", "queue.job_received", {
                queueWaitMs: Math.max(0, Date.now() - job.timestamp),
                attempt: job.attemptsMade + 1,
              });
              await processors[name].process(parsed.data.entityId, {
                queueJobId: job.id!,
                lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
              });
            },
          );
        },
        {
          prefix: this.jobs.prefix,
          connection: this.jobs.connection(true),
          concurrency,
          lockDuration: 60_000,
          maxStalledCount: 2,
        },
      );
      worker.on("error", (error) =>
        logEvent("error", "worker.queue_error", {
          worker: name,
          ...errorFields(error),
        }),
      );
      worker.on("failed", (job, error) => {
        if (!job?.id || !payloadSchema.safeParse(job.data).success) return;
        const exhausted =
          error instanceof UnrecoverableError ||
          job.attemptsMade >= (job.opts.attempts ?? 1) ||
          error.message.includes("stalled more");
        if (exhausted) this.finalize(name, job.data.entityId, job.id);
      });
      this.workers.push(worker);
    }
    // Only handoffs not yet acknowledged by Redis are scanned, every 30s.
    // Delivery workers never poll PostgreSQL for work.
    const relay = new Worker<DeliveryJob>(
      "outbox",
      async (job) => {
        if (job.name === "terminal-failure") {
          const failure = z
            .strictObject({
              entityId: z.uuid(),
              failure: z.strictObject({
                queue: z.enum(JOB_QUEUES),
                queueJobId: z.uuid(),
              }),
            })
            .parse(job.data);
          await this.jobs.terminalFailure(
            failure.failure.queue,
            failure.entityId,
            failure.failure.queueJobId,
          );
          return;
        }
        for (let batch = 0; batch < 10; batch++) {
          if ((await this.jobs.dispatch()) < 100) break;
        }
      },
      {
        prefix: this.jobs.prefix,
        connection: this.jobs.connection(true),
        concurrency: 1,
      },
    );
    relay.on("error", (error) =>
      logEvent("error", "queue.relay_error", errorFields(error)),
    );
    this.workers.push(relay);
    await Promise.all(this.workers.map((worker) => worker.waitUntilReady()));
    await this.jobs
      .queue("outbox")
      .upsertJobScheduler(
        "recover-handoffs",
        { every: 30_000 },
        { name: "dispatch", data: { entityId: "outbox" } },
      );
    await this.jobs.dispatch();
    logEvent("info", "workers.ready", { queues: this.workers.length });
  }

  private finalize(queue: JobQueue, entityId: string, id: string) {
    const pending = this.jobs
      .terminalFailure(queue, entityId, id)
      .catch(async (error) => {
        logEvent("error", "queue.terminal_failure_persistence_failed", {
          queue,
          jobId: entityId,
          ...errorFields(error),
        });
        await this.jobs.queue("outbox").add(
          "terminal-failure",
          { entityId, failure: { queue, queueJobId: id } },
          {
            jobId: `failure-${id}`,
            attempts: 2880,
            backoff: { type: "fixed", delay: 30_000 },
          },
        );
      })
      .catch((error) =>
        logEvent("error", "queue.terminal_failure_dispatch_failed", {
          queue,
          jobId: entityId,
          ...errorFields(error),
        }),
      )
      .finally(() => this.finalizers.delete(pending));
    this.finalizers.add(pending);
  }

  async stop() {
    if (this.closed) return;
    this.closed = true;
    this.source.stop();
    this.terraform.stop();
    this.codebase.stop();
    await Promise.all(this.workers.map((worker) => worker.close()));
    await Promise.all(this.finalizers);
  }
}
