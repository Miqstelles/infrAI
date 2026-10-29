import { Injectable } from "@nestjs/common";
import { Worker, UnrecoverableError } from "bullmq";
import { z } from "zod";
import { JobsService } from "../jobs/jobs.service.js";
import type { DeliveryJob } from "../jobs/job-contracts.js";
import { DeploymentWorker } from "./deployment.worker.js";
import { DeploymentCloud } from "./deployment-cloud.js";
import { logEvent, withLogContext } from "../observability/logging.js";

@Injectable()
export class DeploymentRuntime {
  private worker?: Worker<DeliveryJob>;
  private relay?: ReturnType<typeof setInterval>;
  private relayBusy = false;
  private readonly finalizers = new Set<Promise<void>>();
  constructor(
    private readonly jobs: JobsService,
    private readonly processor: DeploymentWorker,
    private readonly cloud: DeploymentCloud,
  ) {}
  async start() {
    this.cloud.settings();
    const schema = z.strictObject({ entityId: z.uuid() });
    this.worker = new Worker<DeliveryJob>(
      "deployment",
      async (job) => {
        if (!job.id) throw new UnrecoverableError("INVALID_QUEUE_JOB");
        const input = schema.safeParse(job.data);
        if (job.name === "finalize-failure") {
          const failure = z
            .object({
              entityId: z.uuid(),
              failure: z.object({
                queue: z.literal("deployment"),
                queueJobId: z.uuid(),
              }),
            })
            .parse(job.data);
          await this.jobs.terminalFailure(
            "deployment",
            failure.entityId,
            failure.failure.queueJobId,
          );
          return;
        }
        if (!input.success) throw new UnrecoverableError("INVALID_QUEUE_JOB");
        await withLogContext(
          {
            worker: "deployment",
            jobId: input.data.entityId,
            queueJobId: job.id,
          },
          () => this.processor.process(input.data.entityId, job.id!),
        );
      },
      {
        prefix: this.jobs.prefix,
        connection: this.jobs.connection(true),
        concurrency: 1,
        lockDuration: 60000,
        maxStalledCount: 2,
      },
    );
    this.worker.on("error", () =>
      logEvent("warn", "deployment.queue_unavailable", {}),
    );
    this.worker.on("failed", (job, error) => {
      if (
        !job?.id ||
        job.name === "finalize-failure" ||
        !schema.safeParse(job.data).success
      )
        return;
      if (
        error instanceof UnrecoverableError ||
        job.attemptsMade >= (job.opts.attempts ?? 1) ||
        error.message.includes("stalled more")
      ) {
        const id = job.id;
        const pending = this.jobs
          .terminalFailure("deployment", job.data.entityId, id)
          .catch(() =>
            this.jobs.queue("deployment").add(
              "finalize-failure",
              {
                entityId: job.data.entityId,
                failure: { queue: "deployment", queueJobId: id },
              },
              {
                jobId: `failure-${id}`,
                attempts: 2880,
                backoff: { type: "fixed", delay: 30000 },
              },
            ),
          )
          .catch(() => {
            logEvent("warn", "deployment.finalization_deferred", {
              jobId: job.data.entityId,
            });
          })
          .then(() => {})
          .finally(() => {
            this.finalizers.delete(pending);
          });
        this.finalizers.add(pending);
      }
    });
    await this.worker.waitUntilReady();
    const dispatch = async () => {
      if (this.relayBusy) return;
      this.relayBusy = true;
      try {
        await this.jobs.dispatch();
      } catch {
        logEvent("warn", "deployment.handoff_deferred", {});
      } finally {
        this.relayBusy = false;
      }
    };
    this.relay = setInterval(() => {
      void dispatch();
    }, 15000);
    await dispatch();
    logEvent("info", "deployment.worker_ready", { concurrency: 1 });
  }
  async stop() {
    if (this.relay) clearInterval(this.relay);
    this.processor.stop();
    await this.worker?.close();
    await Promise.allSettled([...this.finalizers]);
  }
}
