import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dynamicArchitectureSchema } from "../dist/terraform/architecture.contracts.js";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { checkHclPolicy } from "../dist/terraform/hcl-policy.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import {
  GenerationError,
  generatedFilesSchema,
} from "../dist/terraform/dynamic-files.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_lb",
      name: "app",
      quantity: 1,
      purpose: "Balanceador HTTP",
      dependsOn: [],
    },
  ],
};
const files = [
  {
    path: "infra/terraform/variables.tf",
    content: 'variable "aws_region" { type = string }\n',
  },
  {
    path: "infra/terraform/alb.tf",
    content: 'resource "aws_lb" "app" { internal = true }\n',
  },
];

test("should accept ALB and ECS without adding templates", () => {
  const target = dynamicArchitectureSchema;
  const input = {
    ...architecture,
    resources: [
      ...architecture.resources,
      {
        type: "aws_ecs_service",
        name: "web",
        quantity: 1,
        purpose: "Aplicação",
        dependsOn: ["aws_lb.app"],
      },
    ],
  };
  assert.deepEqual(target.parse(input), input);
});
for (const [name, resources] of [
  ["duplicate", [...architecture.resources, ...architecture.resources]],
  [
    "unknown dependency",
    [{ ...architecture.resources[0], dependsOn: ["aws_vpc.missing"] }],
  ],
  ["cycle", [{ ...architecture.resources[0], dependsOn: ["aws_lb.app"] }]],
  [
    "foreign provider",
    [{ ...architecture.resources[0], type: "google_compute_instance" }],
  ],
])
  test(`should reject ${name} in approved resource graph`, () => {
    assert.equal(
      dynamicArchitectureSchema.safeParse({ ...architecture, resources })
        .success,
      false,
    );
  });
for (const path of [
  "../../main.tf",
  "infra/terraform/main.tf",
  "infra/terraform/override.tf",
  "infra/terraform/alb_override.tf",
  "infra/terraform/.env",
  "infra/terraform/sub/alb.tf",
]) {
  test(`should reject reserved or unsafe file path ${path}`, () => {
    assert.equal(
      generatedFilesSchema.safeParse({
        files: [files[0], { path, content: "x" }],
      }).success,
      false,
    );
  });
}
test("should validate approved ALB HCL through the AST gate", async () => {
  const target = new DynamicValidator();
  await target.policy(files, architecture, new AbortController().signal);
});
test("should accept collection type constructors in variables", async () => {
  const target = new DynamicValidator();
  await target.policy(
    [
      {
        ...files[0],
        content:
          'variable "subnets" { type = list(string) }\nvariable "settings" { type = object({ name = string, port = optional(number) }) }\n',
      },
      files[1],
    ],
    architecture,
    new AbortController().signal,
  );
});
test("should preserve approved counts and dependencies across files", async () => {
  // Arrange
  const target = checkHclPolicy;
  const input = {
    ...architecture,
    resources: [
      architecture.resources[0],
      {
        type: "aws_ecs_cluster",
        name: "app",
        quantity: 2,
        purpose: "Cluster",
        dependsOn: ["aws_lb.app"],
      },
    ],
  };
  // Act
  const result = await target(
    [
      ...files,
      {
        path: "infra/terraform/ecs.tf",
        content:
          'resource "aws_ecs_cluster" "app" {\n count = 2\n depends_on = [aws_lb /* comment */ . app]\n}\n',
      },
    ],
    input,
  );
  // Assert
  assert.deepEqual(result, {
    valid: true,
    resources: { "aws_lb.app": 1, "aws_ecs_cluster.app": 2 },
  });
});
test("should parse IAM-style quoted keys, templates, loops and harmless text without evaluating", async () => {
  // Arrange
  const target = new DynamicValidator();
  const content = `
# file("not executed")
/* provisioner "local-exec" {} */
locals {
  policy = jsonencode({ "Version" = "2012-10-17", "Statement" = [] })
  names = [for name in var.names : upper(name) if length(name) > 0]
  text = "file is documentation, not a call"
  escaped = "$${"${var.example}"}"
  description = "prefix-${"${upper(var.name)}"}"
  heredoc = <<-EOT
hello ${"${upper(var.name)}"}
EOT
}
resource "aws_lb" "app" { internal = true }
output "name" { value = aws_lb.app.name }
`;
  // Act & Assert
  assert.equal(
    await target.policy(
      [files[0], { ...files[1], content }],
      architecture,
      new AbortController().signal,
    ),
    undefined,
  );
});
test("should reject invalid file contracts without invoking the parser", async () => {
  const target = new DynamicValidator();
  await assert.rejects(
    target.policy([], architecture, new AbortController().signal),
    { code: "INVALID_FILES" },
  );
});
test("should honor cancellation before parsing", async () => {
  const target = new DynamicValidator();
  await assert.rejects(
    target.policy(files, architecture, AbortSignal.abort()),
    { code: "GENERATION_INTERRUPTED" },
  );
});
test("should accept sixty long resource addresses without overflowing parser output", async () => {
  // Arrange
  const target = new DynamicValidator();
  const resources = Array.from({ length: 60 }, (_, index) => ({
    type: "aws_lb",
    name: `app_${String(index).padStart(2, "0")}_${"x".repeat(57)}`,
    quantity: 1,
    purpose: "Boundary test",
    dependsOn: [],
  }));
  const content = resources
    .map((resource) => `resource "${resource.type}" "${resource.name}" {}\n`)
    .join("");
  // Act & Assert
  assert.equal(
    await target.policy(
      [files[0], { ...files[1], content }],
      { provider: "aws", resources },
      new AbortController().signal,
    ),
    undefined,
  );
});
test("should honor cancellation while the parser process is starting", async () => {
  const target = new DynamicValidator();
  const controller = new AbortController();
  const result = target.policy(files, architecture, controller.signal);
  controller.abort();
  await assert.rejects(result, { code: "GENERATION_INTERRUPTED" });
});
for (const [name, content, code] of [
  ["top-level attribute", "foo = true", "TOP_LEVEL_ATTRIBUTE_NOT_ALLOWED"],
  [
    "quoted interpolation",
    'resource "aws_lb" "app" { name = "${file("/etc/passwd")}" }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "heredoc interpolation",
    'resource "aws_lb" "app" {\n name = <<EOT\n${file("/etc/passwd")}\nEOT\n}\n',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "template directive",
    'resource "aws_lb" "app" { name = "%{ if file("x") != "" }x%{ endif }" }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "for expression",
    'resource "aws_lb" "app" { tags = { for k, v in var.tags : k => file(v) } }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "object key expression",
    'resource "aws_lb" "app" { tags = { (file("x")) = "y" } }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "connection",
    'resource "aws_lb" "app" { connection { type = "ssh" } }',
    "EXECUTION_BLOCK_NOT_ALLOWED",
  ],
  [
    "dynamic block",
    'resource "aws_lb" "app" { dynamic "setting" { for_each = [] } }',
    "EXECUTION_BLOCK_NOT_ALLOWED",
  ],
  [
    "duplicate resource",
    'resource "aws_lb" "app" {}\nresource "aws_lb" "app" {}',
    "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
  ],
  [
    "duplicate count",
    'resource "aws_lb" "app" {\n count = 2\n count = 1\n}',
    "DUPLICATE_ATTRIBUTE",
  ],
  [
    "arithmetic count",
    'resource "aws_lb" "app" { count = 0 + 1 }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "fractional count",
    'resource "aws_lb" "app" { count = 1.5 }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "computed dependencies",
    'resource "aws_lb" "app" { depends_on = var.dependencies }',
    "DEPENDENCIES_NOT_APPROVED",
  ],
  [
    "string dependencies",
    'resource "aws_lb" "app" { depends_on = ["aws_lb.app"] }',
    "DEPENDENCIES_NOT_APPROVED",
  ],
  [
    "known secret",
    'resource "aws_lb" "app" { name = "-----BEGIN RSA PRIVATE KEY-----" }',
    "KNOWN_SECRET_NOT_ALLOWED",
  ],
  ["malformed label count", 'resource "aws_lb" {}', "HCL_PARSE_ERROR"],
  [
    "trailing unparsed text",
    'resource "aws_lb" "app" {}\n unexpected',
    "HCL_PARSE_ERROR",
  ],
  [
    "unterminated template",
    'resource "aws_lb" "app" { name = "${upper(var.name)}',
    "HCL_PARSE_ERROR",
  ],
  [
    "file access",
    'resource "aws_lb" "app" { name = file("/etc/passwd") }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "nested file access",
    'resource "aws_lb" "app" { name = upper(file("/etc/passwd")) }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "provider function",
    'resource "aws_lb" "app" { name = provider::aws::arn_parse("x") }',
    "PROVIDER_FUNCTION_NOT_ALLOWED",
  ],
  [
    "provider override",
    'provider "aws" { region = "x" }',
    "TOP_LEVEL_BLOCK_NOT_ALLOWED",
  ],
  [
    "remote module",
    'module "app" { source = "https://example.test" }',
    "TOP_LEVEL_BLOCK_NOT_ALLOWED",
  ],
  [
    "external data",
    'data "external" "app" { program = ["sh"] }',
    "TOP_LEVEL_BLOCK_NOT_ALLOWED",
  ],
  [
    "provisioner",
    'resource "aws_lb" "app" { provisioner "local-exec" { command = "id" } }',
    "EXECUTION_BLOCK_NOT_ALLOWED",
  ],
  [
    "extra resource",
    'resource "aws_instance" "app" {}',
    "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
  ],
  [
    "wrong count",
    'resource "aws_lb" "app" { count = 2 }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "dynamic count",
    'resource "aws_lb" "app" { count = var.count }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "for_each",
    'resource "aws_lb" "app" { for_each = {} }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "unapproved dependency",
    'resource "aws_lb" "app" { depends_on = [aws_s3_bucket.files] }',
    "DEPENDENCIES_NOT_APPROVED",
  ],
  [
    "user data",
    'resource "aws_lb" "app" { user_data = "shell" }',
    "SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED",
  ],
  [
    "secret default",
    'variable "db_password" { default = "secret" }',
    "SECRET_DEFAULT_NOT_ALLOWED",
  ],
  ["missing resource", 'locals { app = "test" }', "APPROVED_RESOURCE_MISSING"],
  ["invalid HCL", 'resource "', "HCL_PARSE_ERROR"],
])
  test(`should reject ${name} before Terraform init or validation`, async () => {
    const target = new DynamicValidator();
    await assert.rejects(
      target.policy(
        [files[0], { ...files[1], content }],
        architecture,
        new AbortController().signal,
      ),
      { code },
    );
  });

test("should repair rejected model output with bounded calls and preserve approved scope", async (t) => {
  // Arrange
  const stages = [];
  let calls = 0;
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      usage: { prompt_tokens: 10, completion_tokens: 10 },
      message: { role: "assistant", content: JSON.stringify({ files }) },
    })),
  };
  const mockValidate = t.mock.fn(async () => {
    if (++calls === 1) throw new GenerationError("RESOURCE_COUNT_NOT_APPROVED");
    return { files, validation: { valid: true, applied: false } };
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });
  // Act
  const result = await target.generate(
    {
      architecture,
      summary: "Aplicação",
      assumptions: [],
      commitSha: "a".repeat(40),
      report: {},
      files: [],
    },
    new AbortController().signal,
    async (stage) => {
      stages.push(stage);
    },
  );
  // Assert
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.deepEqual(mockValidate.mock.calls[1].arguments[1], architecture);
  assert.deepEqual(stages, [
    "SCHEMA",
    "GENERATING",
    "VALIDATING",
    "REPAIRING",
    "VALIDATING",
  ]);
  assert.equal(result.validation.attempts, 2);
  assert.match(
    result.files.find((f) => f.path.endsWith("README.md")).content,
    /Custo não estimado/,
  );
});
test("should stop after three rejected generations and never publish", async (t) => {
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      usage: { prompt_tokens: 1, completion_tokens: 1 },
      message: { role: "assistant", content: "invalid json" },
    })),
  };
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) => work({ schemas: async () => ({}) }),
  });
  await assert.rejects(
    target.generate(
      {
        architecture,
        summary: "Test",
        assumptions: [],
        commitSha: "a".repeat(40),
        report: {},
        files: [],
      },
      new AbortController().signal,
      async () => {},
    ),
    { code: "INVALID_JSON_OR_FILES" },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 3);
});
test("should expose progress without leaking job inputs or unfinished files", async () => {
  const target = new TerraformService({
    get: async () => ({
      id: "job",
      status: "PROCESSANDO",
      stage: "GENERATING",
      jobInput: { secret: "hidden" },
      validationReport: { files },
    }),
  });
  const result = await target.get("owner", "project", "job");
  assert.equal(result.generationStatus, "PROCESSANDO");
  assert.equal(result.stage, "GENERATING");
  assert.deepEqual(result.files, []);
  assert.equal(result.valid, false);
  assert.equal(Object.hasOwn(result, "jobInput"), false);
  await assert.rejects(target.publish("owner", "project", "job", ""), {
    status: 409,
  });
});
