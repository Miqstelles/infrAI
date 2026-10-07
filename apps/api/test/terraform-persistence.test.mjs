import "reflect-metadata";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { createMaintenanceContext } from "../dist/database/maintenance-context.js";
import { AgentConfig } from "../dist/agent/agent.config.js";
import { AgentService } from "../dist/agent/agent.service.js";
import { AgentTools } from "../dist/agent/agent.tools.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { TerraformWorker } from "../dist/terraform/terraform.worker.js";
import { PROVIDER_HCL } from "../dist/terraform/dynamic-files.js";
import { LlmError } from "../dist/agent/glm.provider.js";

const url = process.env.AGENT_TEST_DATABASE_URL;
assert.equal(
  url,
  "postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test",
  "Only the disposable test database is allowed.",
);
const { repositories: r, disconnect } = createMaintenanceContext(url);
after(disconnect);
const sha = "a".repeat(40);
async function fixture(unpriced = false, dynamic = false) {
  const ownerId = randomUUID();
  await r.identity.upsertUser({
    id: ownerId,
    email: `${ownerId}@example.test`,
    name: "Terraform test",
  });
  const project = await r.projects.create(ownerId, {
    name: "Test",
    description: "Aplicação de teste",
    origin: "EXISTING_CODEBASE",
  });
  const provider = await r.catalog.seedUpsertCloudProvider({
    where: { slug: "aws" },
    update: {},
    create: { slug: "aws", name: "AWS" },
  });
  const service = await r.catalog.seedUpsertCloudService({
    where: { providerId_slug: { providerId: provider.id, slug: "amazon-ec2" } },
    update: {},
    create: {
      providerId: provider.id,
      name: "Amazon EC2",
      slug: "amazon-ec2",
      category: "COMPUTACAO",
      description: "Compute",
      useCases: [],
      limitations: [],
    },
  });
  const price = await r.catalog.seedCreateServicePrice({
    data: {
      cloudServiceId: service.id,
      region: ownerId,
      currency: "USD",
      billingUnit: "instancia-mes",
      unitPrice: "10",
      validFrom: new Date("2020-01-01"),
      collectedAt: new Date(),
      sourceUrl: "https://example.test/prices",
    },
  });
  const tools = new AgentTools(r.agent, r.projects);
  const pricedPlan = {
    productType: "Web",
    stack: ["Next.js"],
    estimatedUsers: 100,
    monthlyBudget: 100,
    requirements: [],
    summary: "Arquitetura de teste com EC2.",
    assumptions: ["Carga estimada"],
    items: [{ priceId: price.id, quantity: 1, justification: "Uma instância" }],
  };
  const { items: _items, ...profile } = pricedPlan;
  const plan = unpriced
    ? {
        ...profile,
        pricingStatus: "UNESTIMATED",
        provider: "aws",
        services: [
          { slug: "amazon-ec2", quantity: 1, justification: "Uma instância" },
        ],
        ...(dynamic
          ? {
              resources: [
                {
                  type: "aws_lb",
                  name: "app",
                  quantity: 1,
                  purpose: "Balanceador",
                  dependsOn: [],
                },
              ],
            }
          : {}),
      }
    : pricedPlan;
  const config = new AgentConfig(
    new ConfigService({ AGENT_ENABLED: "true", GLM_API_KEY: "test" }),
  );
  const agent = new AgentService(r.agent, config, tools, {
    run: async () => ({
      answer: "Revise",
      stopReason: "final_answer",
      inputTokens: 10,
      outputTokens: 10,
      calls: [],
      // Historical service-only drafts remain readable/confirmable. New tool
      // submissions must enumerate resources, so seed the old draft explicitly.
      draft:
        unpriced && !dynamic
          ? { plan, quote: null, requiresConfirmation: true }
          : await tools.execute(
              unpriced ? "propor_arquitetura_sem_custo" : "propor_plano",
              plan,
              ownerId,
              project.id,
              new AbortController().signal,
            ),
    }),
  });
  const session = await agent.createSession(ownerId, project.id);
  const turn = await agent.message(ownerId, session.id, {
    message: "Proponha",
    requestId: randomUUID(),
  });
  const recommendation = await agent.confirm(ownerId, session.id, turn.draftId);
  const externalId = BigInt(Math.floor(Math.random() * 1e12) + 1);
  const installation = await r.github.seedCreateGitHubInstallation({
    data: {
      ownerId,
      githubInstallationId: externalId,
      accountId: externalId,
      accountLogin: "test",
      accountType: "USER",
      repositorySelection: "SELECTED",
      permissions: { contents: "write", pull_requests: "write" },
      installedAt: new Date(),
    },
  });
  const connection = await r.github.seedCreateRepositoryConnection({
    data: {
      projectId: project.id,
      installationId: installation.id,
      githubRepositoryId: externalId,
      ownerLogin: "test",
      name: "repo",
      fullName: "test/repo",
      defaultBranch: "main",
      private: true,
    },
  });
  const snapshot = await r.source.save({
    projectId: project.id,
    repositoryConnectionId: connection.id,
    kind: "GITHUB_REPOSITORY",
    originalFileName: "repo",
    storageKey: `test/${randomUUID()}`,
    contentSha256: "b".repeat(64),
    sizeBytes: 10,
    inspectionStatus: "CONCLUIDA",
    inspectedAt: new Date(),
    inspectionReport: {
      repository: "test/repo",
      files: [{ path: "package.json", content: "{}" }],
      hasExistingTerraform: false,
    },
    gitRef: "main",
    commitSha: sha,
    expiresAt: new Date(Date.now() + 86400000),
  });
  let published = 0;
  const publisher = {
    publish: async () => {
      published++;
      return {
        number: 1,
        url: "https://github.com/test/repo/pull/1",
        headSha: "c".repeat(40),
      };
    },
  };
  const target = new TerraformService(
    r.terraform,
    r.source,
    r.github,
    {
      validate: async (files) => ({
        files: [
          ...files,
          {
            path: "infra/terraform/.terraform.lock.hcl",
            content: "# test lock",
          },
        ],
        validation: { valid: true, applied: false },
      }),
    },
    publisher,
    config,
  );
  const confirmed = await agent.getSession(ownerId, session.id);
  return {
    ownerId,
    projectId: project.id,
    recommendationId: confirmed.confirmedRecommendationId,
    target,
    snapshot,
    published: () => published,
    agent,
    sessionId: session.id,
    draftId: turn.draftId,
  };
}

async function claimGeneration(f) {
  const delivery = await r.terraform.latest(f.ownerId, f.projectId);
  return r.terraform.claimGeneration(delivery.id, delivery.queueJobId);
}
async function processGeneration(target, f) {
  const delivery = await r.terraform.latest(f.ownerId, f.projectId);
  return target.process(delivery.id, {
    queueJobId: delivery.queueJobId,
    lastAttempt: true,
  });
}

test("should queue one durable dynamic generation for concurrent clicks", async () => {
  // GIVEN: A confirmed resource graph and a pinned snapshot in real PostgreSQL.
  const f = await fixture(true, true);
  // WHEN: Two requests race.
  const results = await Promise.all([
    f.target.prepare(f.ownerId, f.projectId, f.recommendationId),
    f.target.prepare(f.ownerId, f.projectId, f.recommendationId),
  ]);
  // THEN: Both observe one pending job; no generation or publication in the request.
  assert.equal(results[0].id, results[1].id);
  assert.equal(results[0].generationStatus, "PENDENTE");
  assert.deepEqual(results[0].files, []);
  assert.equal(f.published(), 0);
  await assert.rejects(f.target.get(randomUUID(), f.projectId, results[0].id), {
    status: 404,
  });
  await assert.rejects(
    f.target.publish(f.ownerId, f.projectId, results[0].id, ""),
    { status: 409 },
  );
  const job = await claimGeneration(f);
  assert.equal(job.id, results[0].id);
  await r.terraform.failGeneration(job.id, job.leaseId, "TEST_FINISHED");
});

test("should finish a queued job through the worker without opening a PR", async () => {
  // GIVEN: A pending approved ALB generation and a fake LLM artifact, real repositories.
  const f = await fixture(true, true);
  const queued = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  const generated = {
    files: [
      { path: "infra/terraform/main.tf", content: PROVIDER_HCL },
      {
        path: "infra/terraform/variables.tf",
        content: 'variable "aws_region" { type = string }\n',
      },
      {
        path: "infra/terraform/alb.tf",
        content: 'resource "aws_lb" "app" { internal = true }\n',
      },
      { path: "infra/terraform/README.md", content: "Review" },
      { path: "infra/terraform/.gitignore", content: "*.tfstate" },
      { path: "infra/terraform/.terraform.lock.hcl", content: "# test lock" },
    ],
    validation: { valid: true, applied: false },
  };
  const target = new TerraformWorker(
    r.terraform,
    r.source,
    r.github,
    {
      generate: async (input, _signal, stage) => {
        assert.equal(input.architecture.resources[0].type, "aws_lb");
        await stage("GENERATING");
        return generated;
      },
    },
    new ConfigService(),
    { enabled: true },
  );
  // WHEN: One worker claims and processes the job.
  await processGeneration(target, f);
  // THEN: Exact reviewed files are persisted, no PR yet, and retry reuses the same artifact.
  const actual = await f.target.get(f.ownerId, f.projectId, queued.id);
  assert.equal(actual.generationStatus, "CONCLUIDA");
  assert.deepEqual(actual.files, generated.files);
  assert.equal(actual.valid, true);
  assert.equal(f.published(), 0);
  assert.equal(
    (await f.target.prepare(f.ownerId, f.projectId, f.recommendationId)).id,
    queued.id,
  );
});

test("should fence a stale worker after its lease is reclaimed", async () => {
  // GIVEN: A claimed job with an expired lease.
  const f = await fixture(true, true);
  const queued = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  const first = await claimGeneration(f);
  await r.terraform.updateGenerationForMaintenance({
    where: { id: queued.id },
    data: { lockedUntil: new Date(Date.now() - 1000) },
  });
  // WHEN: A new worker reclaims it.
  const second = await claimGeneration(f);
  // THEN: Only the second lease can make progress; the first cannot mark it failed.
  assert.equal(second.id, first.id);
  assert.notEqual(second.leaseId, first.leaseId);
  assert.equal(second.attempts, 2);
  await assert.rejects(
    r.terraform.generationStage(first.id, first.leaseId, "VALIDATING"),
    { status: 409 },
  );
  assert.equal(
    (await r.terraform.failGeneration(first.id, first.leaseId, "STALE")).count,
    0,
  );
  await r.terraform.failGeneration(second.id, second.leaseId, "TEST_FINISHED");
});

test("should persist a provider failure without exposing unfinished artifacts", async () => {
  // GIVEN: A pending job whose provider rate-limits the worker.
  const f = await fixture(true, true);
  const queued = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  const target = new TerraformWorker(
    r.terraform,
    r.source,
    r.github,
    {
      generate: async () => {
        throw new LlmError("PROVIDER_RATE_LIMIT");
      },
    },
    new ConfigService(),
    { enabled: true },
  );
  // WHEN: Processing fails.
  await assert.rejects(processGeneration(target, f));
  // THEN: The user sees a terminal reason, no files and no publication.
  const actual = await f.target.get(f.ownerId, f.projectId, queued.id);
  assert.equal(actual.generationStatus, "FALHOU");
  assert.equal(actual.errorCode, "PROVIDER_RATE_LIMIT");
  assert.deepEqual(actual.files, []);
  assert.equal(f.published(), 0);
});

test("should allow dynamic generations beyond the former daily quota", async () => {
  // GIVEN: Five failed jobs for the same owner, each with a distinct generation ID.
  const f = await fixture(true, true);
  const ids = new Set();
  for (let i = 0; i < 5; i++) {
    const queued = await f.target.prepare(
      f.ownerId,
      f.projectId,
      f.recommendationId,
    );
    ids.add(queued.id);
    const job = await claimGeneration(f);
    await r.terraform.failGeneration(job.id, job.leaseId, "TEST_FINISHED");
  }
  // WHEN: A sixth job is requested after five failures.
  const next = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // THEN: no daily quota blocks testing, and no PR was opened.
  assert.equal(ids.size, 5);
  assert.equal(ids.has(next.id), false);
  assert.equal(next.generationStatus, "PENDENTE");
  const job = await claimGeneration(f);
  await r.terraform.failGeneration(job.id, job.leaseId, "TEST_FINISHED");
  assert.equal(f.published(), 0);
});

test("should confirm and generate an unpriced architecture with null cost and no priced items", async () => {
  // GIVEN: A separately confirmed unpriced draft in PostgreSQL
  const f = await fixture(true);
  // WHEN: Generating Terraform using the persisted specification
  const actual = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // THEN: No made-up price, valid artifact contract and no external publication
  const saved = await r.recommendations.findWithItems({
    where: { id: f.recommendationId },
  });
  assert.equal(saved.status, "CONCLUIDA");
  assert.equal(saved.alternatives[0].estimatedMonthlyCost, null);
  assert.deepEqual(saved.alternatives[0].items, []);
  assert.deepEqual(saved.alternatives[0].architectureSpec, {
    provider: "aws",
    services: [
      { slug: "amazon-ec2", quantity: 1, justification: "Uma instância" },
    ],
  });
  assert.equal(actual.files.length, 6);
  assert.match(
    actual.files.find((file) => file.path.endsWith("README.md")).content,
    /Custo não estimado/,
  );
  assert.equal(f.published(), 0);
});

test("should keep unpriced confirmation idempotent in PostgreSQL", async () => {
  // GIVEN
  const f = await fixture(true);
  // WHEN
  const actual = await f.agent.confirm(f.ownerId, f.sessionId, f.draftId);
  // THEN
  assert.equal(actual.recommendationId, f.recommendationId);
  const saved = await r.recommendations.findWithItems({
    where: { id: actual.recommendationId },
  });
  assert.equal(saved.alternatives.length, 1);
  assert.equal(saved.alternatives[0].estimatedMonthlyCost, null);
});

test("should deny unpriced generation through another owner's confirmation", async () => {
  // GIVEN
  const f = await fixture(true);
  // WHEN / THEN
  await assert.rejects(
    f.target.prepare(randomUUID(), f.projectId, f.recommendationId),
    { status: 404 },
  );
  assert.equal(f.published(), 0);
});

test("should persist a validated preview without publishing to GitHub", async () => {
  // GIVEN: A confirmed architecture and inspected repository in a real database
  const f = await fixture();
  // WHEN: Generating a preview with external validation isolated
  const actual = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // THEN: Artifact, delivery and integrity constraints are satisfied without publishing
  assert.equal(actual.status, "PENDENTE");
  assert.equal(actual.files.length, 6);
  assert.equal(actual.baseCommitSha, sha);
  assert.equal(actual.pullRequestUrl, null);
  assert.equal(f.published(), 0);
});
test("should reuse a completed generation for the same snapshot", async () => {
  // GIVEN
  const f = await fixture();
  const first = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // WHEN
  const second = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // THEN
  assert.equal(second.id, first.id);
  assert.equal(second.contentHash, first.contentHash);
});
test("should persist publication and avoid a second external PR", async () => {
  // GIVEN
  const f = await fixture();
  const preview = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  await f.target.publish(
    f.ownerId,
    f.projectId,
    preview.id,
    preview.contentHash,
  );
  // WHEN
  const actual = await f.target.publish(
    f.ownerId,
    f.projectId,
    preview.id,
    preview.contentHash,
  );
  // THEN
  assert.equal(actual.status, "PULL_REQUEST_ABERTO");
  assert.equal(actual.pullRequestUrl, "https://github.com/test/repo/pull/1");
  assert.equal(f.published(), 1);
});
test("should deny another owner access to generated files", async () => {
  // GIVEN
  const f = await fixture();
  const preview = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  // WHEN / THEN
  await assert.rejects(f.target.get(randomUUID(), f.projectId, preview.id), {
    status: 404,
  });
  assert.equal(f.published(), 0);
});
test("should allow only one claimant to publish an artifact", async () => {
  // GIVEN
  const f = await fixture();
  const preview = await f.target.prepare(
    f.ownerId,
    f.projectId,
    f.recommendationId,
  );
  const generation = await r.terraform.get(f.ownerId, f.projectId, preview.id);
  // WHEN
  const results = await Promise.allSettled([
    r.terraform.claim(generation.repositoryDelivery.id, new Date()),
    r.terraform.claim(generation.repositoryDelivery.id, new Date()),
  ]);
  // THEN
  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );
});
