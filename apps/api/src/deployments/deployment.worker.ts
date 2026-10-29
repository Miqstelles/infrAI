import { Injectable } from "@nestjs/common";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DeploymentsRepository } from "./deployments.repository.js";
import { DeploymentCloud } from "./deployment-cloud.js";
import {
  openSnapshot,
  snapshotHash,
  type DeploymentSnapshot,
} from "./deployment.contracts.js";

export function spawnDeploymentRunner(
  url: string,
  signal: AbortSignal,
  entry = fileURLToPath(
    new URL("../deployment-runner-main.js", import.meta.url),
  ),
) {
  return new Promise<number>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("RUNNER_STOPPED"));
      return;
    }
    const child = spawn(process.execPath, [entry], {
      detached: process.platform !== "win32",
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        INFRAI_INPUT_URL: url,
        TERRAFORM_PROVIDER_MIRROR:
          process.env.TERRAFORM_PROVIDER_MIRROR ?? "/opt/terraform-mirror",
        AWS_EC2_METADATA_DISABLED: "true",
      },
    });
    const kill = () => {
      try {
        if (child.pid && process.platform !== "win32")
          process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        /* Already stopped. */
      }
    };
    const timer = setTimeout(kill, 50 * 60000);
    signal.addEventListener("abort", kill, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
    };
    child.once("error", () => {
      cleanup();
      reject(new Error("RUNNER_START_FAILED"));
    });
    child.once("close", (code) => {
      cleanup();
      resolve(code ?? 1);
    });
  });
}

@Injectable()
export class DeploymentWorker {
  private stopping = false;
  private readonly active = new Set<AbortController>();
  run = spawnDeploymentRunner;
  constructor(
    private readonly repository: DeploymentsRepository,
    private readonly cloud: DeploymentCloud,
  ) {}
  async process(id: string, queueJobId: string) {
    if (this.stopping) throw new Error("WORKER_STOPPING");
    const execution = await this.repository.claimExecution(id, queueJobId);
    if (!execution?.executionId) return; // A replay never starts Terraform again.
    const controller = new AbortController();
    this.active.add(controller);
    let heartbeatAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - heartbeatAt > 30000) controller.abort();
      void this.repository
        .heartbeat(id, execution.executionId!)
        .then((result) => {
          if (result.count === 1) heartbeatAt = Date.now();
          else controller.abort();
        })
        .catch(() => {});
    }, 10000);
    let spawned = false;
    try {
      const { key } = this.cloud.settings();
      const snapshot: DeploymentSnapshot = openSnapshot(
        execution.snapshot,
        key,
        execution.environmentId,
      );
      if (snapshotHash(snapshot) !== execution.contentHash)
        throw new Error("SNAPSHOT_MISMATCH");
      const url = await this.cloud.prepare(
        execution.environment.connection,
        execution,
        snapshot,
      );
      if (controller.signal.aborted) throw new Error("WORKER_STOPPING");
      spawned = true;
      await this.run(url, controller.signal);
      await this.repository.stopped(id, execution.executionId);
      const result = await this.cloud.inspect(
        execution.environment.connection,
        execution,
      );
      await this.repository.finish(id, execution.phase, result.report);
    } catch (error) {
      if (
        spawned &&
        !(error instanceof Error && error.message === "RUNNER_START_FAILED")
      ) {
        // Once a child may have run, missing reports are recovered by observing
        // S3/heartbeats, never by replaying an apply.
        await this.repository.markRecovery(id, execution.phase);
      } else {
        await this.repository.stopped(id, execution.executionId);
        await this.repository.finish(id, execution.phase, {
          runId: id,
          phase: execution.phase as "plan" | "apply",
          success: false,
          contentHash: execution.contentHash,
          ...(execution.planHash ? { planHash: execution.planHash } : {}),
          changes: [],
          logs: [
            "Não foi possível preparar a execução. Confira a autorização AWS e as variáveis antes de gerar outro plano.",
          ],
          errorCode: "RUNNER_FAILED",
        });
      }
    } finally {
      clearInterval(timer);
      this.active.delete(controller);
    }
  }
  stop() {
    this.stopping = true;
    for (const controller of this.active) controller.abort();
  }
}
