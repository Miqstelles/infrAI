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
  [
    "for expression argument",
    "encode({ for key, value in var.items : key => value })",
  ],
]) {
  test(`should normalize ${name} locally without a model retry`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `resource "aws_iam_role" "app" {\n assume_role_policy = ${expression}\n}\n`,
    );

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.equal(
      result.files[0].content,
      input.files[0].content.replace(/(?<![a-z])encode\(/, "jsonencode("),
    );
    assert.deepEqual(result.corrections, [
      {
        fileIndex: 0,
        line: 2,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ]);
  });
}

for (const [name, expression] of [
  ["provider namespace", "provider::aws::encode({})"],
  ["different namespace", "custom::encode({})"],
  ["different function", "base64encode({})"],
  ["existing JSON encoder", "jsonencode({})"],
]) {
  test(`should leave ${name} unchanged`, async () => {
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

test("should normalize a typed object variable in a JSON policy sink", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'variable "trust" { type = object({ Version = string, Statement = list(object({ Effect = string })) }) }\nresource "aws_iam_role" "app" { assume_role_policy = encode(var.trust) }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 2,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace(
      "encode(var.trust)",
      "jsonencode(var.trust)",
    ),
  );
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: { "aws_iam_role.app": 1 },
  });
});

for (const declaration of [
  'variable "containers" { type = list(object({ name = string, image = string })) }',
  'variable "containers" { type = tuple([object({ name = string }), object({ image = string })]) }',
]) {
  test(`should normalize a structurally typed ECS variable: ${declaration}`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `${declaration}\nresource "aws_ecs_task_definition" "app" { container_definitions = encode(var.containers) }`,
      "aws_ecs_task_definition",
    );

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.deepEqual(result.corrections, [
      {
        fileIndex: 0,
        line: 2,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ]);
    assert.equal(
      result.files[0].content,
      input.files[0].content.replace(
        "encode(var.containers)",
        "jsonencode(var.containers)",
      ),
    );
    assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
      valid: true,
      resources: { "aws_ecs_task_definition.app": 1 },
    });
  });
}

test("should normalize encode(local.x) when the local is a compatible literal in another file", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_ecs_task_definition" "app" { container_definitions = encode(local.containers) }',
    "aws_ecs_task_definition",
  );
  input.files.push({
    path: "infra/terraform/locals.tf",
    content: 'locals { containers = [{ name = "app", image = var.image }] }',
  });

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace(
      "encode(local.containers)",
      "jsonencode(local.containers)",
    ),
  );
  assert.equal(result.files[1].content, input.files[1].content);
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: { "aws_ecs_task_definition.app": 1 },
  });
});

test("should normalize parenthesized direct calls and arguments", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = (encode(({}))) }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    'resource "aws_iam_role" "app" { assume_role_policy = (jsonencode(({}))) }',
  );
});

test("should normalize both safe conditional branches in a known JSON sink", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = (var.flag ? encode({ Version = "A" }) : core::encode({ Version = "B" })) }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
    {
      fileIndex: 0,
      line: 1,
      functionName: "core::encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    'resource "aws_iam_role" "app" { assume_role_policy = (var.flag ? jsonencode({ Version = "A" }) : jsonencode({ Version = "B" })) }',
  );
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: { "aws_iam_role.app": 1 },
  });
});

test("should normalize one safe conditional branch when the other already uses jsonencode", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = var.flag ? encode({}) : jsonencode({}) }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace("? encode({})", "? jsonencode({})"),
  );
});

test("should normalize an encoded local used only by an approved JSON sink", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'locals { trust = encode({ Version = "2012-10-17" }) }\nresource "aws_iam_role" "app" { assume_role_policy = local.trust }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace("trust = encode(", "trust = jsonencode("),
  );
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: { "aws_iam_role.app": 1 },
  });
});

test("should normalize a local consumed exclusively by compatible JSON sinks across files", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = local.trust }',
  );
  input.files.push({
    path: "infra/terraform/locals.tf",
    content: 'locals { trust = core::encode({ Version = "2012-10-17" }) }',
  });
  input.files.push({
    path: "infra/terraform/iam.tf",
    content: 'resource "aws_iam_policy" "second" { policy = (local.trust) }',
  });
  input.architecture.resources.push({
    type: "aws_iam_policy",
    name: "second",
    quantity: 1,
    purpose: "Test",
    dependsOn: [],
  });

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 1,
      line: 1,
      functionName: "core::encode",
      replacement: "jsonencode",
    },
  ]);
  assert.equal(result.files[0].content, input.files[0].content);
  assert.equal(
    result.files[1].content,
    input.files[1].content.replace("core::encode", "jsonencode"),
  );
  assert.equal(result.files[2].content, input.files[2].content);
  assert.deepEqual(await checkHclPolicy(result.files, input.architecture), {
    valid: true,
    resources: { "aws_iam_role.app": 1, "aws_iam_policy.second": 1 },
  });
});

for (const [name, declaration] of [
  ["string", 'variable "trust" { type = string }'],
  ["map", 'variable "trust" { type = map(string) }'],
  ["untyped", 'variable "trust" {}'],
  [
    "wrong shape",
    'variable "trust" { type = list(object({ Version = string })) }',
  ],
  ["dynamic type", 'variable "trust" { type = any }'],
  [
    "duplicate declaration",
    'variable "trust" { type = object({ Version = string }) }\nvariable "trust" { type = object({ Version = string }) }',
  ],
]) {
  test(`should normalize encode(var.trust) for ${name} declaration`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `${declaration}\nresource "aws_iam_role" "app" { assume_role_policy = encode(var.trust) }`,
    );

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.equal(
      result.files[0].content,
      input.files[0].content.replace(
        "encode(var.trust)",
        "jsonencode(var.trust)",
      ),
    );
    assert.deepEqual(result.corrections, [
      {
        fileIndex: 0,
        line: declaration.split("\n").length + 1,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ]);
  });
}

for (const [name, extra] of [
  ["description", "description = local.trust"],
  ["nested traversal", "description = local.trust.Version"],
  ["template", 'description = "${local.trust}"'],
  ["alias", "locals { alias = local.trust }"],
  ["output", 'output "trust" { value = local.trust }'],
  [
    "wrong JSON shape",
    'resource "aws_ecs_task_definition" "second" { container_definitions = local.trust }',
  ],
]) {
  test(`should normalize a local regardless of ${name} use`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(
      `locals { trust = encode({ Version = "2012-10-17" }) }\nresource "aws_iam_role" "app" { assume_role_policy = local.trust ${extra.startsWith("description") ? extra : ""} }\n${extra.startsWith("description") ? "" : extra}`,
    );
    if (name === "wrong JSON shape")
      input.architecture.resources.push({
        type: "aws_ecs_task_definition",
        name: "second",
        quantity: 1,
        purpose: "Test",
        dependsOn: [],
      });

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.equal(
      result.files[0].content,
      input.files[0].content.replace("trust = encode(", "trust = jsonencode("),
    );
    assert.deepEqual(result.corrections, [
      {
        fileIndex: 0,
        line: 1,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ]);
  });
}

test("should normalize an unused encoded local", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'locals { trust = encode({}) }\nresource "aws_iam_role" "app" { assume_role_policy = "{}" }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace("encode(", "jsonencode("),
  );
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
});

test("should normalize duplicate local definitions but leave Terraform to reject duplicates", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'locals { trust = encode({}) }\nlocals { trust = encode({}) }\nresource "aws_iam_role" "app" { assume_role_policy = local.trust }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.equal(
    result.files[0].content,
    input.files[0].content.replaceAll("encode(", "jsonencode("),
  );
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
    {
      fileIndex: 0,
      line: 2,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
});

test("should normalize a conditional even if another branch is unstructured", async () => {
  // Arrange
  const target = normalizeHclJsonEncoding;
  const input = fixture(
    'resource "aws_iam_role" "app" { assume_role_policy = var.flag ? encode({}) : var.policy }',
  );

  // Act
  const result = await target(input.files, input.architecture);

  // Assert
  assert.equal(
    result.files[0].content,
    input.files[0].content.replace("encode(", "jsonencode("),
  );
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 0,
      line: 1,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
});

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
  test(`should normalize ${name} without relaxing policy`, async () => {
    // Arrange
    const target = normalizeHclJsonEncoding;
    const input = fixture(content, type);

    // Act
    const result = await target(input.files, input.architecture);

    // Assert
    assert.equal(
      result.files[0].content,
      input.files[0].content.replace("encode(", "jsonencode("),
    );
    assert.deepEqual(result.corrections, [
      {
        fileIndex: 0,
        line: content.includes("\n") ? 2 : 1,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ]);
    if (
      name === "unapproved resource name" ||
      name === "unapproved resource type" ||
      name === "data source"
    ) {
      await assert.rejects(checkHclPolicy(result.files, input.architecture));
    }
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
