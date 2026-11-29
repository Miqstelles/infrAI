import { Injectable, Optional } from "@nestjs/common";
import { JobsService } from "../jobs/jobs.service.js";
import { errorFields, logEvent } from "../observability/logging.js";
import { SiteError } from "./site-assets.js";
import { InvalidLambdaArtifact } from "./lambda-artifacts.js";
import {
  RunnerInputError,
  runnerInputFailureSchema,
  runnerInputMessage,
} from "./deployment-runner-protocol.js";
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
      stdio: ["ignore", "inherit", "ignore", "ipc"],
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        INFRAI_INPUT_URL: url,
        TERRAFORM_PROVIDER_MIRROR:
          process.env.TERRAFORM_PROVIDER_MIRROR ?? "/opt/terraform-mirror",
        AWS_EC2_METADATA_DISABLED: "true",
      },
    });
    let inputFailure: RunnerInputError | undefined;
    child.on("message", (message) => {
      const parsed = runnerInputFailureSchema.safeParse(message);
      if (parsed.success)
        inputFailure = new RunnerInputError(
          parsed.data.code,
          parsed.data.field,
        );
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
      if (inputFailure) reject(inputFailure);
      else resolve(code ?? 1);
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
    @Optional() private readonly jobs?: JobsService,
  ) {}
  async process(id: string, queueJobId: string) {
    if (this.stopping) throw new Error("WORKER_STOPPING");
    logEvent("info", "deployment.claim_started", { runId: id, queueJobId });
    const execution = await this.repository.claimExecution(id, queueJobId);
    if (!execution?.executionId) return; // A replay never starts Terraform again.
    logEvent("info", "deployment.execution_started", {
      runId: id,
      stage: execution.phase,
    });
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
        execution.environment.project?.ownerId,
      );
      if (controller.signal.aborted) throw new Error("WORKER_STOPPING");
      spawned = true;
      const exitCode = await this.run(url, controller.signal);
      logEvent(exitCode === 0 ? "info" : "warn", "deployment.runner_exited", {
        runId: id,
        stage: execution.phase,
        status: exitCode,
      });
      await this.repository.stopped(id, execution.executionId);
      const result = await this.cloud.inspect(
        execution.environment.connection,
        execution,
      );
      const nextJob = await this.repository.finish(
        id,
        execution.phase,
        result.report,
        key,
      );
      if (nextJob) await this.jobs?.dispatchAfterCommit(nextJob);
      logEvent("info", "deployment.execution_finished", {
        runId: id,
        stage: execution.phase,
        valid: result.report?.success === true,
      });
    } catch (error) {
      logEvent("error", "deployment.execution_failed", {
        runId: id,
        ...errorFields(error),
      });
      if (
        spawned &&
        !(error instanceof RunnerInputError) &&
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
            error instanceof RunnerInputError
              ? runnerInputMessage(error)
              : error instanceof SiteError ||
                  error instanceof InvalidLambdaArtifact
                ? error.message
                : "Não foi possível preparar a execução. Confira a autorização AWS, o acesso GitHub e as opções de build antes de tentar novamente.",
          ],
          errorCode:
            error instanceof SiteError || error instanceof RunnerInputError
              ? error.code
              : error instanceof InvalidLambdaArtifact
                ? "LAMBDA_ARTIFACT_UNAVAILABLE"
                : "RUNNER_FAILED",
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
