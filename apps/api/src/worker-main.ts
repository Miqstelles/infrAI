import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { WorkerModule } from "./jobs/worker.module.js";
import { QueueRuntime } from "./jobs/queue-runtime.js";
import {
  SafeNestLogger,
  errorFields,
  logEvent,
} from "./observability/logging.js";

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new SafeNestLogger(),
    abortOnError: false,
  });
  const runtime = app.get(QueueRuntime);
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    logEvent("info", "workers.stopping");
    // Abort and drain consumers before disconnecting Prisma or Redis providers.
    await runtime.stop();
    await app.close();
  }
  process.once("SIGTERM", () => {
    void shutdown().catch(() => process.exit(1));
  });
  process.once("SIGINT", () => {
    void shutdown().catch(() => process.exit(1));
  });
  try {
    await runtime.start();
  } catch (error) {
    logEvent("error", "workers.startup_failed", errorFields(error));
    await shutdown();
    process.exitCode = 1;
  }
}

bootstrap().catch((error) => {
  logEvent("error", "workers.startup_failed", errorFields(error));
  process.exitCode = 1;
});
