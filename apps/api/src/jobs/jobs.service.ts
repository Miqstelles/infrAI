import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Queue } from "bullmq";
import { OutboxRepository } from "./outbox.repository.js";
import { errorFields, logEvent } from "../observability/logging.js";
import {
  JOB_QUEUES,
  type DeliveryJob,
  type JobQueue,
} from "./job-contracts.js";

@Injectable()
export class JobsService implements OnModuleDestroy {
  private readonly queues = new Map<JobQueue | "outbox", Queue<DeliveryJob>>();
  constructor(
    private readonly config: ConfigService,
    private readonly repository: OutboxRepository,
  ) {}

  get prefix() {
    return this.config.get<string>("QUEUE_PREFIX") ?? "infrai";
  }

  connection(worker = false) {
    const url = new URL(
      this.config.get<string>("REDIS_URL") ?? "redis://127.0.0.1:6379",
    );
    return {
      host: url.hostname,
      // Railway private DNS can resolve to IPv6 or IPv4.
      family: 0,
      port: Number(url.port || 6379),
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: Number(url.pathname.slice(1) || 0),
      ...(url.protocol === "rediss:" ? { tls: {} } : {}),
      maxRetriesPerRequest: worker ? null : 1,
      enableOfflineQueue: worker,
      connectTimeout: 2000,
      commandTimeout: worker ? undefined : 2000,
      retryStrategy: worker
        ? (attempt: number) => Math.min(attempt * 250, 5000)
        : (attempt: number) => (attempt <= 1 ? 250 : null),
    };
  }

  queue(name: JobQueue | "outbox") {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue<DeliveryJob>(name, {
        connection: this.connection(),
        prefix: this.prefix,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          // Keep IDs long enough for an ambiguous outbox dispatch to deduplicate.
          removeOnComplete: { age: 7 * 86400 },
          removeOnFail: { age: 14 * 86400 },
        },
      });
      queue.on("error", (error) =>
        logEvent("error", "queue.error", {
          queue: name,
          ...errorFields(error),
        }),
      );
      this.queues.set(name, queue);
    }
    return queue;
  }

  async dispatch(id?: string) {
    const rows = await this.repository.pending(id);
    for (const row of rows) {
      if (!JOB_QUEUES.includes(row.queue as JobQueue))
        throw new Error("INVALID_JOB_QUEUE");
      const name = row.queue as JobQueue;
      const queue = this.queue(name);
      try {
        await queue.add(
          "deliver",
          { entityId: row.entityId },
          { jobId: row.id },
        );
      } catch (error) {
        // A producer whose initial connection ended must be recreated for recovery.
        if (this.queues.get(name) === queue) {
          this.queues.delete(name);
          await queue.close().catch(() => {});
        }
        throw error;
      }
      // If this write fails, replay uses the same BullMQ job ID.
      await this.repository.acknowledge(row.id);
    }
    return rows.length;
  }

  async dispatchAfterCommit(id: string | null) {
    if (!id) return;
    try {
      await this.dispatch(id);
    } catch (error) {
      // The durable outbox remains pending; the Redis-scheduled relay will retry.
      logEvent("warn", "queue.dispatch_deferred", {
        jobId: id,
        ...errorFields(error),
      });
    }
  }

  async terminalFailure(queue: JobQueue, entityId: string, queueJobId: string) {
    await this.repository.terminalFailure(queue, entityId, queueJobId);
  }

  async onModuleDestroy() {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }
}
