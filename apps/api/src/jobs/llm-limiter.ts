import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { JobsService } from "./jobs.service.js";
import { errorFields, logEvent } from "../observability/logging.js";

const ACQUIRE = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;
const RENEW = `
if not redis.call('ZSCORE', KEYS[1], ARGV[1]) then return 0 end
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZADD', KEYS[1], 'XX', now + tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

@Injectable()
export class LlmLimiter implements OnModuleDestroy {
  private redis?: Redis;
  private connecting: Promise<void> | undefined;
  constructor(
    private readonly jobs: JobsService,
    private readonly config: ConfigService,
  ) {}
  private async client() {
    if (!this.redis) {
      this.redis = new Redis({ ...this.jobs.connection(), lazyConnect: true });
      this.redis.on("error", (error) =>
        logEvent("warn", "llm.limiter_error", errorFields(error)),
      );
    }
    if (this.redis.status === "wait" || this.redis.status === "end") {
      this.connecting = this.redis.connect().finally(() => {
        this.connecting = undefined;
      });
    }
    await this.connecting;
    return this.redis;
  }

  async run<T>(
    signal: AbortSignal,
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const redis = await this.client();
    const key = `${this.jobs.prefix}:llm:permits`;
    const token = randomUUID();
    const ttl = 120_000;
    const started = performance.now();
    const max = Number(this.config.get("GLM_GLOBAL_CONCURRENCY") ?? 4);
    for (;;) {
      signal.throwIfAborted();
      if ((await redis.eval(ACQUIRE, 1, key, token, max, ttl)) === 1) break;
      await delay(200, undefined, { signal });
    }
    logEvent("info", "glm.permit_acquired", {
      queueWaitMs: Math.round(performance.now() - started),
    });
    const lost = new AbortController();
    const signalWithLease = AbortSignal.any([signal, lost.signal]);
    let renewing: Promise<void> | undefined;
    const timer = setInterval(() => {
      if (renewing) return;
      renewing = (async () => {
        if ((await redis.eval(RENEW, 1, key, token, ttl)) !== 1)
          throw new Error("LLM_PERMIT_LOST");
      })()
        .catch((error) => lost.abort(error))
        .finally(() => {
          renewing = undefined;
        });
    }, 30_000);
    timer.unref();
    try {
      signalWithLease.throwIfAborted();
      return await operation(signalWithLease);
    } finally {
      clearInterval(timer);
      await renewing;
      await redis
        .zrem(key, token)
        .catch((error) =>
          logEvent("warn", "llm.permit_release_failed", errorFields(error)),
        );
    }
  }

  async onModuleDestroy() {
    this.redis?.disconnect();
  }
}
