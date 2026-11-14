import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";
import { JobsService } from "../dist/jobs/jobs.service.js";
import { DeploymentRuntime } from "../dist/deployments/deployment-runtime.js";
import { DeploymentWorker } from "../dist/deployments/deployment.worker.js";
import {
  sealSnapshot,
  snapshotHash,
} from "../dist/deployments/deployment.contracts.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
);
assert.equal(process.env.QUEUE_TEST_REDIS_URL, "redis://127.0.0.1:56379");
async function until(predicate) {
  const deadline = Date.now() + 15000;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error("DEPLOYMENT_TEST_TIMEOUT");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

for (const automatic of [false, true])
  test(
    automatic
      ? "should publish after one authorized click through real PostgreSQL and Redis and still require destroy approval"
      : "should deliver plan, apply and destroy through real Redis with durable PostgreSQL fencing",
    async () => {
      // GIVEN: A disposable database/Redis and a cloud boundary with no real AWS calls.
      const { repositories: r, disconnect } = createMaintenanceContext(url);
      const jobs = new JobsService(
        new ConfigService({
          REDIS_URL: process.env.QUEUE_TEST_REDIS_URL,
          QUEUE_PREFIX: `deployment-test-${randomUUID()}`,
        }),
        r.outbox,
      );
      const key = Buffer.alloc(32, 11);
      const cloud = {
        settings: () => ({ key }),
        prepare: async () => "https://example.test/manifest",
        inspect: async (_connection, run) => ({
          report: {
            runId: run.id,
            phase: run.phase,
            success: true,
            contentHash: run.contentHash,
            planHash: "a".repeat(64),
            changes:
              run.phase === "plan"
                ? [
                    {
                      address: "aws_s3_bucket.app",
                      actions: [
                        run.operation === "DESTROY" ? "delete" : "create",
                      ],
                    },
                  ]
                : [],
            logs: ["Simulated AWS boundary"],
            siteBuildHash: "b".repeat(64),
            ...(automatic && run.phase === "apply" && run.operation === "DEPLOY"
              ? { siteUrl: "https://dexample.cloudfront.net/" }
              : {}),
          },
          progress: null,
        }),
      };
      const processor = new DeploymentWorker(r.deployments, cloud, jobs);
      const counts = new Map();
      processor.run = async (inputUrl) => {
        assert.equal(inputUrl, "https://example.test/manifest");
        return 0;
      };
      const prepare = cloud.prepare;
      cloud.prepare = async (connection, run, snapshot) => {
        const name = `${run.id}:${run.phase}`;
        counts.set(name, (counts.get(name) ?? 0) + 1);
        return prepare(connection, run, snapshot);
      };
      const runtime = new DeploymentRuntime(jobs, processor, cloud);
      try {
        const ownerId = randomUUID();
        await r.identity.upsertUser({
          id: ownerId,
          email: `${ownerId}@example.test`,
          name: "Deployment queue test",
        });
        const project = await r.projects.create(ownerId, {
          name: "Deployment queue test",
          description: "Disposable",
          origin: "GREENFIELD",
        });
        const id = randomUUID(),
          issuer = "https://infrai.example.test/v1/deployments/oidc";
        await r.deployments.createConnection(ownerId, project.id, {
          id,
          accountId: "123456789012",
          region: "sa-east-1",
          roleArn: `arn:aws:iam::123456789012:role/infrai-${id}`,
          externalId: randomUUID(),
          oidcIssuer: issuer,
          bucket: `infrai-state-123456789012-${id}`,
          executionPolicyArn: "arn:aws:iam::123456789012:policy/test",
        });
        await r.deployments.verifyConnection(id, issuer);
        const env = await r.deployments.createEnvironment(ownerId, project.id, {
          id: randomUUID(),
          name: "teste",
          connectionId: id,
        });
        const snapshot = {
          files: [
            { path: "infra/terraform/main.tf", content: "reviewed" },
            { path: "infra/terraform/.terraform.lock.hcl", content: "lock" },
          ],
          variables: { aws_region: "sa-east-1" },
          artifactId: randomUUID(),
          sourceKind: "terraform",
        };
        const input = {
          snapshot: sealSnapshot(snapshot, key, env.id),
          contentHash: snapshotHash(snapshot),
        };
        // WHEN: The separate worker receives the normal lifecycle through Redis.
        await runtime.start();
        const deployment = await r.deployments.createRun(
          ownerId,
          project.id,
          env.id,
          {
            ...input,
            id: randomUUID(),
            operation: "DEPLOY",
            ...(automatic ? { autoDeployBy: ownerId } : {}),
          },
        );
        await jobs.dispatchAfterCommit(deployment.queueJobId);
        let approved;
        if (!automatic) {
          await until(
            async () =>
              (await r.deployments.run(ownerId, project.id, deployment.id))
                .status === "AWAITING_APPROVAL",
          );
          approved = await r.deployments.approve(
            ownerId,
            project.id,
            deployment.id,
            "a".repeat(64),
          );
          await jobs.dispatchAfterCommit(approved.queueJobId);
        }
        await until(
          async () =>
            (await r.deployments.run(ownerId, project.id, deployment.id))
              .status === "SUCCEEDED",
        );
        if (automatic) {
          approved = await r.deployments.run(
            ownerId,
            project.id,
            deployment.id,
          );
          assert.equal(approved.siteUrl, "https://dexample.cloudfront.net/");
          assert.equal(approved.approvedBy, ownerId);
        }
        await processor.process(deployment.id, deployment.queueJobId); // Stale plan delivery.
        await processor.process(deployment.id, approved.queueJobId); // Replayed apply delivery.
        const destruction = await r.deployments.createRun(
          ownerId,
          project.id,
          env.id,
          { ...input, id: randomUUID(), operation: "DESTROY" },
        );
        await jobs.dispatchAfterCommit(destruction.queueJobId);
        await until(
          async () =>
            (await r.deployments.run(ownerId, project.id, destruction.id))
              .status === "AWAITING_APPROVAL",
        );
        const destroyed = await r.deployments.approve(
          ownerId,
          project.id,
          destruction.id,
          "a".repeat(64),
        );
        await jobs.dispatchAfterCommit(destroyed.queueJobId);
        await until(
          async () =>
            (await r.deployments.run(ownerId, project.id, destruction.id))
              .status === "SUCCEEDED",
        );
        // THEN: Every phase ran exactly once and the environment keeps its history.
        assert.deepEqual(
          [
            counts.get(`${deployment.id}:plan`),
            counts.get(`${deployment.id}:apply`),
            counts.get(`${destruction.id}:plan`),
            counts.get(`${destruction.id}:apply`),
          ],
          [1, 1, 1, 1],
        );
        const saved = await r.deployments.environment(
          ownerId,
          project.id,
          env.id,
        );
        assert.equal(saved.hasResources, false);
        assert.equal(saved.needsReview, false);
        assert.equal(saved.lastSnapshot, input.snapshot);
      } finally {
        await runtime.stop();
        await jobs.onModuleDestroy();
        await disconnect();
      }
    },
  );
