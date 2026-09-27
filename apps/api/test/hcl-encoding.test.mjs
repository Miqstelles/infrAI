import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkHclPolicy,
  normalizeHclJsonEncoding,
} from "../dist/terraform/hcl-policy.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";

function fixture(content, type = "aws_iam_role", name = "app") {
  return {
    files: [{ path: "infra/terraform/iam.tf", content }],
    architecture: {
      provider: "aws",
      resources: [{ type, name, quantity: 1, purpose: "Test", dependsOn: [] }],
    },
  };
}

for (const [type, attribute, literal] of [
  [
    "aws_iam_role",
    "assume_role_policy",
    '{ Version = "2012-10-17", Statement = [] }',
  ],
  ["aws_iam_policy", "policy", "{}"],
  ["aws_iam_role_policy", "policy", "{}"],
  ["aws_iam_group_policy", "policy", "{}"],
  ["aws_iam_user_policy", "policy", "{}"],
  [
    "aws_ecs_task_definition",
    "container_definitions",
    '[{ name = "app", image = var.image }]',
  ],
  ["aws_s3_bucket_policy", "policy", "{}"],
]) {
  test(`should normalize encode only in approved ${type}.${attribute}`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `resource "${type}" "app" {\n  ${attribute} = encode(${literal})\n}\n`,
      type,
    );
    const original = structuredClone(input);

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.deepEqual(result, {
      files: [
        {
          ...input.files[0],
          content: input.files[0].content.replace("= encode(", "= jsonencode("),
        },
      ],
      corrections: [
        {
          fileIndex: 0,
          line: 2,
          functionName: "encode",
          replacement: "jsonencode",
        },
      ],
    });
    assert.deepEqual(input, original);
    assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
      valid: true,
      resources: { [`${type}.app`]: 1 },
    });
  });
}

test("should preserve comments and Unicode while applying multiple edits in reverse offset order", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    `// ação 🧪 encode({})\nresource "aws_iam_role" "app" {\n  assume_role_policy = encode( /* keep */ { Statement = [], note = "ação 🧪 encode({})" },)\n}\nresource "aws_iam_policy" "more" {\n  policy = core::encode({ Statement = [] })\n}\n`,
  );
  input.architecture.resources.push({
    type: "aws_iam_policy",
    name: "more",
    quantity: 1,
    purpose: "Test",
    dependsOn: [],
  });
  input.files.push({
    path: "infra/terraform/ecs.tf",
    content:
      'resource "aws_ecs_task_definition" "task" {\n  container_definitions = encode([])\n}\n',
  });
  input.architecture.resources.push({
    type: "aws_ecs_task_definition",
    name: "task",
    quantity: 1,
    purpose: "Test",
    dependsOn: [],
  });

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.files, [
    {
      ...input.files[0],
      content: input.files[0].content
        .replace("= encode(", "= jsonencode(")
        .replace("= core::encode(", "= jsonencode("),
    },
    {
      ...input.files[1],
      content: input.files[1].content.replace("= encode(", "= jsonencode("),
    },
  ]);
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 3,
      functionName: "encode",
      replacement: "jsonencode",
    },
    {
      fileIndex: 0,
      line: 6,
      functionName: "core::encode",
      replacement: "jsonencode",
    },
    {
      fileIndex: 1,
      line: 2,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: {
      "aws_iam_role.app": 1,
      "aws_iam_policy.more": 1,
      "aws_ecs_task_definition.task": 1,
    },
  });
});

for (const [name, expression] of [
  ["variable argument", "encode(var.policy)"],
  ["local argument", "encode(local.policy)"],
  ["string argument", 'encode("policy")'],
  ["tuple instead of object", "encode([])"],
  ["multiple arguments", "encode({}, {})"],
  ["expanded arguments", "encode([{}]...)"],
  ["nested encode", "jsonencode(encode({}))"],
  ["conditional expression", "true ? encode({}) : encode({})"],
  ["parenthesized expression", "(encode({}))"],
  [
    "for expression argument",
    "encode({ for key, value in var.items : key => value })",
  ],
  ["provider namespace", "provider::aws::encode({})"],
  ["different namespace", "custom::encode({})"],
  ["different function", "base64encode({})"],
  ["existing JSON encoder", "jsonencode({})"],
]) {
  test(`should leave ${name} unchanged instead of guessing an encoding`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `resource "aws_iam_role" "app" {\n assume_role_policy = ${expression}\n}\n`,
    );

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.deepEqual(result, { files: input.files, corrections: [] });
  });
}

for (const [name, content, type] of [
  [
    "unapproved resource name",
    'resource "aws_iam_role" "other" { assume_role_policy = encode({}) }',
    "aws_iam_role",
  ],
  [
    "unapproved resource type",
    'resource "aws_iam_policy" "app" { policy = encode({}) }',
    "aws_iam_role",
  ],
  [
    "unknown policy attribute",
    'resource "aws_lb" "app" { policy = encode({}) }',
    "aws_lb",
  ],
  [
    "wrong attribute",
    'resource "aws_iam_role" "app" { name = encode({}) }',
    "aws_iam_role",
  ],
  [
    "nested block",
    'resource "aws_iam_role" "app" {\n inline_policy { policy = encode({}) }\n}',
    "aws_iam_role",
  ],
  ["locals", "locals { policy = encode({}) }", "aws_iam_role"],
  ["output", 'output "policy" { value = encode({}) }', "aws_iam_role"],
  [
    "data source",
    'data "aws_iam_role" "app" { assume_role_policy = encode({}) }',
    "aws_iam_role",
  ],
  [
    "object instead of ECS tuple",
    'resource "aws_ecs_task_definition" "app" { container_definitions = encode({}) }',
    "aws_ecs_task_definition",
  ],
]) {
  test(`should not normalize ${name}`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(content, type);

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.deepEqual(result, { files: input.files, corrections: [] });
  });
}

test("should not change encoder-like text in comments, strings or literal heredocs", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    `// encode({})\nresource "aws_iam_role" "app" {\n  assume_role_policy = "encode({})"\n  description = <<EOT\nencode({}) core::encode([])\nEOT\n}\n`,
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result, { files: input.files, corrections: [] });
});

test("should preserve the strict gate for an invalid encoder outside normalization", async () => {
  // Arrange
  const target = checkHclPolicy;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = encode({}) }',
  );

  // Act / Assert
  await assert.rejects(target(input.files, input.architecture), {
    code: "FUNCTION_NOT_ALLOWED",
  });
});

test("should still reject filesystem access inside a normalized JSON document", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" {\n assume_role_policy = encode({ value = file("do-not-read") })\n}\n',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.equal(result.corrections.length, 1);
  await assert.rejects(
    checkHclPolicy(result.files, input.architecture),
    (error) => {
      assert.equal(error.code, "FUNCTION_NOT_ALLOWED");
      assert.match(error.repairHint, /Função bloqueada: file\./);
      assert.doesNotMatch(error.repairHint, /do-not-read/);
      return true;
    },
  );
});

test("should still reject unapproved counts after normalization", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" {\n count = 2\n assume_role_policy = encode({})\n}\n',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.equal(result.corrections.length, 1);
  await assert.rejects(checkHclPolicy(result.files, input.architecture), {
    code: "RESOURCE_COUNT_NOT_APPROVED",
  });
});

test("should reject parser recovery without returning partially normalized files", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = encode({}) }',
  );
  input.files.push({
    path: "infra/terraform/broken.tf",
    content: 'resource "',
  });
  const original = structuredClone(input.files);

  // Act / Assert
  await assert.rejects(target(input.files, input.architecture), (error) => {
    assert.ok(error instanceof GenerationError);
    assert.equal(error.code, "HCL_PARSE_ERROR");
    return true;
  });
  assert.deepEqual(input.files, original);
});

test("should return an empty correction set for an empty artifact", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;

  // Act
  const result = await target([], { provider: "aws", resources: [] });

  // Assert
  assert.deepEqual(result, { files: [], corrections: [] });
});

test("should be idempotent after a successful normalization", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = encode({}) }',
  );
  const first = await target(input.files, input.architecture);

  // Act
  const result = await target(first.files, input.architecture);

  // Assert
  assert.deepEqual(result, { files: first.files, corrections: [] });
});
