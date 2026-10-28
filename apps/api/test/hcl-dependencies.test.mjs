import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";
import { compactProviderSchema } from "../dist/terraform/provider-schema.js";
import {
  providerSchemaIdentifiers,
  validationRepairHint,
} from "../dist/terraform/validation-diagnostic.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_s3_bucket",
      name: "a",
      quantity: 1,
      purpose: "Dados",
      dependsOn: [],
    },
    {
      type: "aws_s3_bucket",
      name: "b",
      quantity: 1,
      purpose: "Dados",
      dependsOn: ["aws_s3_bucket.a"],
    },
    {
      type: "aws_s3_bucket",
      name: "c",
      quantity: 1,
      purpose: "Dados",
      dependsOn: ["aws_s3_bucket.b"],
    },
  ],
};
const variables = {
  path: "infra/terraform/variables.tf",
  content: 'variable "aws_region" { type = string }\n',
};
const files = [
  variables,
  {
    path: "infra/terraform/storage.tf",
    content:
      'resource "aws_s3_bucket" "a" { depends_on = [aws_s3_bucket.c] }\nresource "aws_s3_bucket" "b" {}\nresource "aws_s3_bucket" "c" {\n depends_on = [aws_s3_bucket.a.id]\n}\n',
  },
];
const signal = () => new AbortController().signal;

test("should materialize every approved dependency without changing the inventory or waiting for model repairs", async () => {
  // Arrange: multiple different errors formerly required one paid request per resource.
  const target = new DynamicValidator();
  const original = structuredClone(files);

  // Act
  const result = await target.prepare(files, architecture, signal());

  // Assert
  assert.deepEqual(result.files, [
    variables,
    {
      ...files[1],
      content:
        'resource "aws_s3_bucket" "a" { depends_on = [] }\nresource "aws_s3_bucket" "b" {\n  depends_on = [aws_s3_bucket.a]\n}\nresource "aws_s3_bucket" "c" {\n depends_on = [aws_s3_bucket.b]\n}\n',
    },
  ]);
  assert.deepEqual(result.dependencyCorrections, [
    { fileIndex: 1, line: 1, resourceIndex: 0, attribute: "depends_on" },
    { fileIndex: 1, line: 2, resourceIndex: 1, attribute: "depends_on" },
    { fileIndex: 1, line: 4, resourceIndex: 2, attribute: "depends_on" },
  ]);
  assert.deepEqual(result.corrections, []);
  assert.deepEqual(files, original);
  await assert.rejects(target.policy(original, architecture, signal()), {
    code: "DEPENDENCIES_NOT_APPROVED",
  });
  await target.policy(result.files, architecture, signal());
  assert.deepEqual(await target.prepare(result.files, architecture, signal()), {
    files: result.files,
    corrections: [],
  });
});

for (const [description, content, code] of [
  [
    "a filesystem function hidden in depends_on",
    'resource "aws_s3_bucket" "a" { depends_on = file("must-not-read") }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "duplicate attributes",
    'resource "aws_s3_bucket" "a" {\n depends_on = []\n depends_on = []\n}',
    "DUPLICATE_ATTRIBUTE",
  ],
  [
    "an unapproved resource",
    'resource "aws_s3_bucket" "unapproved" {}',
    "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
  ],
  [
    "an unapproved count",
    'resource "aws_s3_bucket" "a" { count = 2 }',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
  [
    "a cloud access key attribute",
    'resource "aws_s3_bucket" "a" { access_key = "must-not-expose" }',
    "SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED",
  ],
]) {
  test(`should reject ${description} before rewriting dependencies`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const input = [
      variables,
      {
        ...files[1],
        content: `${content}\nresource "aws_s3_bucket" "b" {}\nresource "aws_s3_bucket" "c" {}\n`,
      },
    ];

    // Act / Assert
    await assert.rejects(target.prepare(input, architecture, signal()), {
      code,
    });
  });
}

test("should finish generation in one model call when several approved dependencies are omitted or wrong", async (t) => {
  // Arrange
  const parser = new DynamicValidator();
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      message: { content: JSON.stringify({ files }) },
      usage: { prompt_tokens: 10, completion_tokens: 10 },
    })),
  };
  const mockValidate = t.mock.fn(async (generated, approved) => {
    const prepared = await parser.prepare(generated, approved, signal());
    return {
      files: prepared.files,
      validation: {
        valid: true,
        automaticDependencyCorrections: prepared.dependencyCorrections,
      },
    };
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });

  // Act
  const result = await target.generate(
    {
      architecture,
      summary: "Dados",
      assumptions: [],
      commitSha: "a".repeat(40),
      report: {},
      files: [],
    },
    signal(),
    async () => {},
  );

  // Assert
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(mockValidate.mock.callCount(), 1);
  assert.equal(result.validation.attempts, 1);
  assert.equal(result.validation.automaticDependencyCorrections.length, 3);
  assert.deepEqual(mockValidate.mock.calls[0].arguments[1], architecture);
});

test("should retain required types, optional computed inputs and nested cardinalities in compact provider schemas", () => {
  // Arrange
  const target = compactProviderSchema;
  const schema = {
    version: 1,
    block: {
      description: "Very long prose omitted",
      attributes: {
        name: { type: "string", required: true, description: "Name" },
        tags: {
          type: ["map", "string"],
          optional: true,
          computed: true,
          sensitive: false,
        },
        arn: { type: "string", computed: true },
        legacy: { type: "number", optional: true, deprecated: true },
        config: {
          optional: true,
          nested_type: {
            nesting_mode: "single",
            attributes: { enabled: { type: "bool", required: true } },
          },
        },
      },
      block_types: {
        rule: {
          nesting_mode: "list",
          min_items: 1,
          max_items: 5,
          block: { attributes: { action: { type: "string", required: true } } },
        },
      },
    },
  };

  // Act
  const compact = target(schema);

  // Assert
  assert.deepEqual(compact, {
    version: 1,
    block: {
      a: {
        name: { t: "string", r: true },
        tags: { t: ["map", "string"], o: true, c: true },
        legacy: { t: "number", o: true, d: true },
        config: {
          o: true,
          nt: {
            nesting_mode: "single",
            a: { enabled: { t: "bool", r: true } },
          },
        },
      },
      b: {
        rule: {
          nesting_mode: "list",
          min_items: 1,
          max_items: 5,
          block: { a: { action: { t: "string", r: true } } },
        },
      },
    },
  });
  assert.ok(
    JSON.stringify(compact).length < JSON.stringify(schema).length * 0.7,
  );
});

test("should send Terraform repair positions and known schema fields while omitting snippets, arbitrary values and host paths", () => {
  // Arrange
  const target = validationRepairHint;
  const schema = {
    block: {
      attributes: { name: {}, arn: {} },
      block_types: { rule: { block: { attributes: { action: {} } } } },
    },
  };
  const diagnostic = {
    summary: "Missing required argument",
    detail:
      'The argument "name" is required. Value "private-customer-value" in /Users/example/secrets.tf. token=ghp_secret1234567890123456',
    range: { filename: "storage.tf", start: { line: 4 } },
    snippet: { code: 'password = "must-not-expose"' },
  };

  // Act
  const identifiers = providerSchemaIdentifiers(schema);
  const hint = target([diagnostic], files, identifiers);

  // Assert
  assert.deepEqual([...identifiers], ["name", "arn", "rule", "action"]);
  assert.match(hint, /^files\[1\], linha 4: Missing required argument/);
  assert.match(hint, /Campos do schema mencionados: name/);
  assert.doesNotMatch(
    hint,
    /private-customer-value|Users|example|secrets\.tf|ghp_|must-not-expose|password/,
  );
  assert.equal(
    target(Array(20).fill(diagnostic), files, identifiers).split("\n").length,
    8,
  );
  assert.doesNotMatch(
    target(
      [
        {
          ...diagnostic,
          range: { filename: "../../storage.tf", start: { line: -1 } },
        },
      ],
      files,
      identifiers,
    ),
    /files\[/,
  );
});

test("should preserve object type members whose names overlap schema metadata", () => {
  // Arrange
  const target = compactProviderSchema;
  const type = [
    "object",
    {
      description: "string",
      block_types: "string",
      attributes: ["map", "string"],
    },
  ];

  // Act
  const compact = target({
    block: { attributes: { settings: { optional: true, type } } },
  });

  // Assert
  assert.deepEqual(compact, {
    block: { a: { settings: { o: true, t: type } } },
  });
});

test("should omit unquoted diagnostic values, URLs and unexpected summary strings", () => {
  // Arrange
  const target = validationRepairHint;
  const diagnostic = {
    summary: "Unsupported attribute",
    detail:
      'Invalid value PRIVATE_CUSTOMER_VALUE at https://user:secret@example.com. Attribute "arn".',
  };

  // Act
  const hint = target(
    [diagnostic, { ...diagnostic, summary: "PRIVATE_CUSTOMER_VALUE" }],
    files,
    new Set(["arn"]),
  );

  // Assert
  assert.equal(
    hint,
    "Unsupported attribute. Campos do schema mencionados: arn\nErro de validação Terraform. Campos do schema mencionados: arn",
  );
  assert.doesNotMatch(hint, /PRIVATE_CUSTOMER_VALUE|https|secret|example\.com/);
});

test("should preserve nested block names that overlap metadata keys without treating metadata as schema identifiers", () => {
  // Arrange
  const target = compactProviderSchema;
  const descriptor = {
    nesting_mode: "list",
    min_items: 1,
    max_items: 2,
    block: {
      attributes: {
        value: {
          optional: true,
          type: ["object", { description: "string", attributes: "string" }],
        },
      },
    },
  };
  const schema = {
    block: {
      block_types: {
        description: descriptor,
        attributes: descriptor,
        block_types: descriptor,
      },
    },
  };

  // Act
  const compact = target(schema);
  const identifiers = providerSchemaIdentifiers({ aws_test: schema });

  // Assert
  const expectedBlock = {
    nesting_mode: "list",
    min_items: 1,
    max_items: 2,
    block: {
      a: {
        value: {
          o: true,
          t: ["object", { description: "string", attributes: "string" }],
        },
      },
    },
  };
  assert.deepEqual(compact, {
    block: {
      b: {
        description: expectedBlock,
        attributes: expectedBlock,
        block_types: expectedBlock,
      },
    },
  });
  assert.deepEqual(
    [...identifiers],
    ["description", "value", "attributes", "block_types"],
  );
  assert.equal(identifiers.has("nesting_mode"), false);
  assert.equal(identifiers.has("min_items"), false);
  assert.equal(identifiers.has("optional"), false);
});

test("should expand a single-line resource with existing attributes into valid multiline HCL when adding dependencies", async () => {
  // Arrange
  const target = new DynamicValidator();
  const input = [
    variables,
    {
      ...files[1],
      content:
        'resource "aws_s3_bucket" "a" {}\nresource "aws_s3_bucket" "b" { bucket = "approved-name" }\nresource "aws_s3_bucket" "c" { depends_on = [aws_s3_bucket.b] }\n',
    },
  ];

  // Act
  const result = await target.prepare(input, architecture, signal());

  // Assert
  assert.equal(
    result.files[1].content,
    'resource "aws_s3_bucket" "a" {}\nresource "aws_s3_bucket" "b" {\n  depends_on = [aws_s3_bucket.a]\n bucket = "approved-name" \n}\nresource "aws_s3_bucket" "c" { depends_on = [aws_s3_bucket.b] }\n',
  );
  assert.equal(result.dependencyCorrections.length, 1);
});

test("should send the focused formatted artifact on validation repair and map its original line", async (t) => {
  // Arrange
  const requests = [];
  const formatted = [
    variables,
    {
      ...files[1],
      content:
        'resource "aws_s3_bucket" "a" {}\nresource "aws_s3_bucket" "b" {\n  depends_on = [aws_s3_bucket.a]\n  unsupported_field = 1\n}\nresource "aws_s3_bucket" "c" { depends_on = [aws_s3_bucket.b] }\n',
    },
  ];
  const corrected = [
    variables,
    {
      ...formatted[1],
      content: formatted[1].content.replace("  unsupported_field = 1\n", ""),
    },
  ];
  const mockProvider = {
    complete: t.mock.fn(async (messages) => {
      requests.push(structuredClone(messages));
      return {
        message: {
          content: JSON.stringify({
            files: requests.length === 1 ? files : corrected,
          }),
        },
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      };
    }),
  };
  let validations = 0;
  const mockValidate = t.mock.fn(async (generated) => {
    if (++validations === 1)
      throw new GenerationError(
        "VALIDATION_FAILED",
        "files[1], linha 4: Unsupported argument",
        formatted,
      );
    return { files: generated, validation: { valid: true } };
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });

  // Act
  const result = await target.generate(
    {
      architecture,
      summary: "Dados",
      assumptions: [],
      commitSha: "a".repeat(40),
      report: {},
      files: [],
    },
    signal(),
    async () => {},
  );

  // Assert
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.equal(result.validation.attempts, 2);
  assert.deepEqual(JSON.parse(requests[1][2].content), {
    files: [formatted[1]],
  });
  assert.deepEqual(JSON.parse(requests[1][1].content).sourceFileIndices, [
    { fileIndex: 1, path: formatted[1].path },
  ]);
  assert.equal(
    JSON.parse(requests[1][2].content).files[0].content.split("\n")[3],
    "  unsupported_field = 1",
  );
  assert.match(
    requests[1][3].content,
    /files\[1\], linha 4: Unsupported argument/,
  );
  assert.equal(Object.hasOwn(result.validation, "repairFiles"), false);
  assert.deepEqual(
    result.files.find((file) => file.path === variables.path),
    variables,
  );
});
