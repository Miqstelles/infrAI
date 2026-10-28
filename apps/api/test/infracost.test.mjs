import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, access } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ConfigService } from "@nestjs/config";
import {
  InfracostService,
  InfracostRunner,
  parseInfracostScan,
} from "../dist/terraform/infracost.service.js";
import { costEstimateInput } from "../dist/terraform/cost-estimate.contracts.js";
import { TerraformRepository } from "../dist/terraform/terraform.repository.js";
import { CodebaseRepository } from "../dist/codebase/codebase.repository.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { TerraformController } from "../dist/terraform/terraform.controller.js";
import { CodebaseController } from "../dist/codebase/codebase.controller.js";
import { awsTemplate, digest } from "../dist/terraform/aws-template.js";

const files = [
  {
    path: "infra/terraform/main.tf",
    content: 'resource "aws_instance" "web" { instance_type = "t3.micro" }',
  },
];
const base = {
  source: "INFRACOST",
  cliVersion: "0.10.47",
  status: "UNAVAILABLE",
  currency: "USD",
  terraformHash: digest(files),
  estimatedAt: "2026-10-27T12:00:00.000Z",
  awsRegion: "us-east-1",
  totalMonthlyCost: null,
  resources: [],
  coverage: { estimated: 0, free: 0, unestimated: 0 },
  warnings: [],
  errorCode: null,
};
const resource = (name, cost, overrides = {}) => ({
  name,
  type: name.split(".")[0],
  is_supported: true,
  is_free: false,
  cost_components: [{ name: "Instance usage", total_monthly_cost: cost }],
  ...overrides,
});
const scan = (resources, overrides = {}) => ({
  currency: "USD",
  projects: [{ resources }],
  ...overrides,
});

test("should sum exact resource and nested costs without double counting the vendor summary", () => {
  // Arrange
  const input = scan(
    [
      resource("aws_instance.web", "0.1", {
        subresources: [resource("aws_ebs_volume.root", "0.2")],
      }),
    ],
    { summary: { total_monthly_cost: "99999" } },
  );
  // Act
  const target = parseInfracostScan(input, base);
  // Assert
  assert.equal(target.status, "ESTIMATED");
  assert.equal(target.totalMonthlyCost, "0.300000");
  assert.equal(target.resources[0].monthlyCost, "0.300000");
  assert.deepEqual(target.coverage, { estimated: 1, free: 0, unestimated: 0 });
});

test("should normalize the classic API-v1 JSON including subresources and grouped skipped resources", () => {
  // Arrange: shape verified against the official v0.10.47 output.
  const raw = {
    version: "0.2",
    currency: "USD",
    projects: [
      {
        breakdown: {
          resources: [
            {
              name: "aws_instance.web",
              resourceType: "aws_instance",
              monthlyCost: "16.064",
              costComponents: [
                {
                  name: "Instance usage",
                  monthlyCost: "12.264",
                  monthlyQuantity: "730",
                },
              ],
              subresources: [
                {
                  name: "Root disk storage (gp2)",
                  costComponents: [
                    {
                      name: "Storage",
                      monthlyCost: "3.8",
                      monthlyQuantity: "20",
                    },
                  ],
                },
              ],
            },
          ],
        },
        summary: {
          totalUsageBasedResources: 1,
          unsupportedResourceCounts: { aws_new_service: 2 },
          noPriceResourceCounts: { aws_iam_role: 3 },
        },
      },
    ],
  };
  // Act
  const target = parseInfracostScan(raw, base);
  // Assert
  assert.equal(target.totalMonthlyCost, "16.064000");
  assert.equal(target.status, "PARTIAL");
  assert.deepEqual(target.coverage, { estimated: 1, free: 3, unestimated: 2 });
  assert.deepEqual(
    target.resources.map((r) => [r.address, r.count, r.status]),
    [
      ["aws_instance.web", 1, "ESTIMATED"],
      ["aws_new_service", 2, "UNSUPPORTED"],
      ["aws_iam_role", 3, "FREE"],
    ],
  );
  assert.deepEqual(target.warnings, [
    "USAGE_ASSUMPTIONS",
    "UNSUPPORTED_RESOURCES",
  ]);
});

test("should not interpret a classic resource with a missing usage quantity as free", () => {
  // Arrange
  const raw = {
    version: "0.2",
    currency: "USD",
    projects: [
      {
        breakdown: {
          resources: [
            {
              name: "aws_s3_bucket.data",
              resourceType: "aws_s3_bucket",
              costComponents: [
                {
                  name: "Storage",
                  monthlyCost: null,
                  monthlyQuantity: null,
                  usageBased: true,
                },
              ],
            },
          ],
        },
      },
    ],
  };
  // Act
  const target = parseInfracostScan(raw, base);
  // Assert
  assert.equal(target.totalMonthlyCost, null);
  assert.equal(target.resources[0].status, "UNKNOWN");
  assert.deepEqual(target.warnings, [
    "USAGE_ASSUMPTIONS",
    "UNKNOWN_USAGE",
    "NO_PRICED_RESOURCES",
  ]);
});

test("should distinguish zero usage, unknown usage, unsupported and explicitly free resources", () => {
  // Arrange
  const input = scan([
    resource("aws_instance.web", "10.000000000000004"),
    resource("aws_s3_bucket.data", "0", {
      cost_components: [
        {
          name: "Storage",
          total_monthly_cost: "0",
          usage_based: true,
          usage_unknown: true,
        },
      ],
    }),
    resource("aws_new_service.app", null, { is_supported: false }),
    resource("aws_iam_role.app", "0", { is_free: true }),
  ]);
  // Act
  const target = parseInfracostScan(input, base);
  // Assert
  assert.equal(target.status, "PARTIAL");
  assert.equal(target.totalMonthlyCost, "10.000000");
  assert.deepEqual(
    target.resources.map((r) => [r.status, r.monthlyCost]),
    [
      ["ESTIMATED", "10.000000"],
      ["UNKNOWN", null],
      ["UNSUPPORTED", null],
      ["FREE", "0.000000"],
    ],
  );
  assert.deepEqual(target.coverage, { estimated: 1, free: 1, unestimated: 2 });
  assert.deepEqual(target.warnings, [
    "USAGE_ASSUMPTIONS",
    "UNKNOWN_USAGE",
    "UNSUPPORTED_RESOURCES",
  ]);
});

test("should not report missing prices or empty scans as a free architecture", () => {
  // Arrange / Act
  const target = parseInfracostScan(
    scan([resource("aws_instance.web", null)]),
    base,
  );
  const empty = parseInfracostScan(scan([]), base);
  // Assert
  assert.equal(target.totalMonthlyCost, null);
  assert.equal(target.status, "UNAVAILABLE");
  assert.equal(empty.totalMonthlyCost, null);
  assert.equal(empty.status, "UNAVAILABLE");
  assert.deepEqual(target.warnings, ["NO_PRICED_RESOURCES"]);
});

test("should keep known cost components as a partial subtotal when usage is unknown", () => {
  // Arrange
  const input = scan([
    resource("aws_lambda_function.app", null, {
      cost_components: [
        { name: "Provisioned capacity", total_monthly_cost: "2" },
        {
          name: "Invocations",
          total_monthly_cost: "0",
          usage_unknown: true,
          usage_based: true,
        },
      ],
    }),
  ]);
  // Act
  const target = parseInfracostScan(input, base);
  // Assert
  assert.equal(target.status, "PARTIAL");
  assert.equal(target.totalMonthlyCost, "2.000000");
  assert.equal(target.resources[0].status, "PARTIAL");
});

test("should drop paths, tags and raw diagnostic messages from the persisted report", () => {
  // Arrange
  const input = scan([
    resource("aws_instance.web", "10", {
      tags: { token: "never-store-this-value" },
      metadata: { filename: "/tmp/private/path.tf" },
    }),
  ]);
  input.projects[0].diagnostics = [
    { message: "never-store-this-value", severity: "critical" },
  ];
  // Act
  const target = parseInfracostScan(input, base, true);
  // Assert
  assert.equal(target.status, "PARTIAL");
  assert.deepEqual(target.warnings, ["SCAN_DIAGNOSTICS"]);
  assert.doesNotMatch(
    JSON.stringify(target),
    /never-store-this-value|private\/path|metadata|tags/,
  );
});

for (const [label, settings, valid, status] of [
  ["no token", {}, true, "NOT_CONFIGURED"],
  [
    "disabled",
    {
      INFRACOST_ENABLED: "false",
      INFRACOST_API_KEY: "test-token",
    },
    true,
    "NOT_CONFIGURED",
  ],
  [
    "invalid Terraform",
    { INFRACOST_API_KEY: "test-token" },
    false,
    "INVALID_TERRAFORM",
  ],
]) {
  test(`should skip external execution for ${label}`, async (t) => {
    // Arrange
    const mockRunner = { scan: t.mock.fn() };
    const target = new InfracostService(
      new ConfigService(settings),
      mockRunner,
    );
    // Act
    const result = await target.estimate(files, undefined, "sa-east-1", valid);
    // Assert
    assert.equal(result.status, status);
    assert.equal(result.totalMonthlyCost, null);
    assert.equal(result.awsRegion, "sa-east-1");
    assert.equal(mockRunner.scan.mock.callCount(), 0);
  });
}

for (const [label, runner, code] of [
  [
    "missing CLI",
    async () => {
      throw new Error("CLI_UNAVAILABLE");
    },
    "CLI_UNAVAILABLE",
  ],
  [
    "bad response",
    async () => ({ output: { token: "never-store-this-value" } }),
    "INVALID_RESPONSE",
  ],
  [
    "API failure",
    async () => {
      throw new Error("private diagnostic never-store-this-value");
    },
    "ESTIMATION_FAILED",
  ],
]) {
  test(`should preserve delivery on ${label} and return a sanitized unavailable estimate`, async () => {
    // Arrange
    const target = new InfracostService(
      new ConfigService({ INFRACOST_API_KEY: "test-token" }),
      { scan: runner },
    );
    // Act
    const result = await target.estimate(files);
    // Assert
    assert.equal(result.errorCode, code);
    assert.equal(result.totalMonthlyCost, null);
    assert.equal(result.terraformHash, digest(files));
    assert.doesNotMatch(
      JSON.stringify(result),
      /test-token|never-store-this-value/,
    );
  });
}

test("should preserve caller cancellation instead of claiming a completed estimate", async () => {
  // Arrange
  const controller = new AbortController();
  controller.abort();
  const target = new InfracostService(
    new ConfigService({ INFRACOST_API_KEY: "test-token" }),
    {},
  );
  // Act / Assert
  await assert.rejects(target.estimate(files, controller.signal), {
    name: "AbortError",
  });
});

test("should execute isolated CLI arguments, strip process credentials and remove staged files", async (t) => {
  // Arrange
  const dir = await mkdtemp(join(tmpdir(), "infrai-cost-runner-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = join(dir, "stub.mjs");
  await writeFile(
    bin,
    `#!/usr/bin/env node\nimport fs from 'node:fs';console.log(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),files:fs.readdirSync('.'),region:JSON.parse(fs.readFileSync('estimate.auto.tfvars.json')).aws_region,hasAws:!!process.env.AWS_ACCESS_KEY_ID,hasGlm:!!process.env.GLM_API_KEY,hasToken:!!process.env.INFRACOST_API_KEY}));`,
    { mode: 0o700 },
  );
  const previous = {
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
    GLM_API_KEY: process.env.GLM_API_KEY,
  };
  Object.assign(process.env, {
    AWS_ACCESS_KEY_ID: "test-secret",
    GLM_API_KEY: "test-secret",
  });
  t.after(() => {
    for (const [key, value] of Object.entries(previous))
      value === undefined
        ? delete process.env[key]
        : (process.env[key] = value);
  });
  const target = new InfracostRunner(
    new ConfigService({ INFRACOST_BINARY: bin }),
  );
  // Act
  const result = await target.scan(
    [
      ...files,
      {
        path: "infra/terraform/README.md",
        content: "not input to the scanner",
      },
    ],
    "test-token",
    "sa-east-1",
    new AbortController().signal,
  );
  // Assert
  assert.deepEqual(result.output.args, [
    "breakdown",
    "--path",
    ".",
    "--format",
    "json",
    "--no-color",
  ]);
  assert.deepEqual(result.output.files.sort(), [
    "estimate.auto.tfvars.json",
    "main.tf",
  ]);
  assert.equal(result.output.region, "sa-east-1");
  assert.equal(result.output.hasAws, false);
  assert.equal(result.output.hasGlm, false);
  assert.equal(result.output.hasToken, true);
  await assert.rejects(access(result.output.cwd), { code: "ENOENT" });
});

test("should reject path traversal before invoking the scanner", async () => {
  // Arrange
  const target = new InfracostRunner(new ConfigService());
  // Act / Assert
  await assert.rejects(
    target.scan(
      [{ path: "../outside.tf", content: "resource {}" }],
      "token",
      "us-east-1",
      new AbortController().signal,
    ),
    /INVALID_FILES/,
  );
});

test("should validate the exact reviewed hash and region in both API routes", async () => {
  // Arrange
  const target = costEstimateInput;
  // Act / Assert
  assert.equal(
    target.safeParse({ contentHash: digest(files), awsRegion: "sa-east-1" })
      .success,
    true,
  );
  assert.equal(
    target.safeParse({
      contentHash: digest(files),
      awsRegion: "https://example.com",
    }).success,
    false,
  );
  const controller = new TerraformController({}, {}, {});
  assert.throws(
    () =>
      controller.estimateCost({ id: "owner" }, "project", "artifact", {
        awsRegion: "us-east-1",
      }),
    { status: 400 },
  );
  assert.throws(
    () =>
      new CodebaseController({}).estimateCost(
        { id: "owner" },
        "project",
        "artifact",
        { contentHash: "bad" },
      ),
    { status: 400 },
  );
});

test("should reject stale/invalid Terraform before any price lookup", async (t) => {
  // Arrange
  const mockCosts = { estimate: t.mock.fn() };
  const target = new TerraformService({}, {}, {}, {}, {}, {}, {}, mockCosts);
  t.mock.method(target, "get", async () => ({
    valid: true,
    contentHash: digest(files),
  }));
  // Act / Assert
  await assert.rejects(
    target.estimateCost("owner", "project", "id", "0".repeat(64)),
    { status: 409 },
  );
  assert.equal(mockCosts.estimate.mock.callCount(), 0);
});

test("should bind estimate metadata updates to owner, project and immutable file hash", async (t) => {
  // Arrange
  const mockUpdate = t.mock.fn(async () => ({ count: 1 }));
  const target = new TerraformRepository({
    artifactGeneration: { updateMany: mockUpdate },
  });
  t.mock.method(target, "get", async () => ({
    validationReport: { valid: true, contentHash: digest(files), files },
  }));
  // Act
  await target.updateCostEstimate(
    "owner",
    "project",
    "id",
    digest(files),
    base,
  );
  // Assert
  const input = mockUpdate.mock.calls[0].arguments[0];
  assert.deepEqual(input.where.validationReport, {
    path: ["contentHash"],
    equals: digest(files),
  });
  assert.equal(
    input.where.infrastructurePlan.alternative.recommendation.demandProfile
      .project.ownerId,
    "owner",
  );
  assert.deepEqual(input.data.validationReport.files, files);
  assert.equal(input.data.validationReport.contentHash, digest(files));
  assert.deepEqual(input.data.validationReport.costEstimate, base);
});

test("should refuse writing an estimate over a concurrently replaced codebase", async (t) => {
  // Arrange
  const mockUpdate = t.mock.fn(async () => ({ count: 0 }));
  const target = new CodebaseRepository({
    codebaseArtifact: { updateMany: mockUpdate },
  });
  t.mock.method(target, "get", async () => ({
    terraformValidation: { valid: true },
  }));
  // Act / Assert
  await assert.rejects(
    target.updateCostEstimate("owner", "project", "id", digest(files), base),
    { status: 409 },
  );
  assert.equal(
    mockUpdate.mock.calls[0].arguments[0].where.contentHash,
    digest(files),
  );
  assert.equal(
    mockUpdate.mock.calls[0].arguments[0].where.project.ownerId,
    "owner",
  );
});
