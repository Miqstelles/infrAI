import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { DeploymentWorkerModule } from "./deployments/deployment-worker.module.js";
import { DeploymentRuntime } from "./deployments/deployment-runtime.js";
import { SafeNestLogger, logEvent } from "./observability/logging.js";

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(
    DeploymentWorkerModule,
    { logger: new SafeNestLogger(), abortOnError: false },
  );
  const runtime = app.get(DeploymentRuntime);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await runtime.stop();
    await app.close();
  };
  process.once("SIGTERM", () => {
    void stop().catch(() => process.exit(1));
  });
  process.once("SIGINT", () => {
    void stop().catch(() => process.exit(1));
  });
  try {
    await runtime.start();
  } catch {
    logEvent("error", "deployment.worker_startup_failed", {});
    await stop();
    process.exitCode = 1;
  }
}
bootstrap().catch(() => {
  logEvent("error", "deployment.worker_startup_failed", {});
  process.exitCode = 1;
});
