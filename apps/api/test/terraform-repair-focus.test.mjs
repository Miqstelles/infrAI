import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_lb",
      name: "app",
      quantity: 1,
      purpose: "HTTP",
      dependsOn: [],
    },
    {
      type: "aws_s3_bucket",
      name: "assets",
      quantity: 1,
      purpose: "Assets",
      dependsOn: [],
    },
  ],
};
const files = [
  {
    path: "infra/terraform/variables.tf",
    content:
      'variable "aws_region" { type = string }\nvariable "deployment_name" { type = string }\n',
  },
  {
    path: "infra/terraform/alb.tf",
    content:
      'resource "aws_lb" "app" {\n name = "invalid"\n internal = true\n}\n',
  },
  {
    path: "infra/terraform/assets.tf",
    content:
      'resource "aws_s3_bucket" "assets" { bucket = var.deployment_name }\n',
  },
  {
    path: "infra/terraform/locals.tf",
    content:
      'locals { environment = "production" }\noutput "assets_id" { value = aws_s3_bucket.assets.id }\n',
  },
];
const input = {
  architecture,
  summary: "repository-summary-only-for-initial-generation",
  assumptions: [],
  commitSha: "a".repeat(40),
  report: { prose: "inspection-only-for-initial-generation" },
  files: [
    {
      path: "package.json",
      content: "repository-excerpt-only-for-initial-generation".repeat(100),
    },
  ],
};
const repaired = {
  ...files[1],
  content: 'resource "aws_lb" "app" { name = var.deployment_name }\n',
};

function fixture(t, responses, validate) {
  const requests = [];
  const mockProvider = {
    complete: t.mock.fn(async (messages) => {
      requests.push(structuredClone(messages));
      const response =
        responses[Math.min(requests.length - 1, responses.length - 1)];
      return {
        usage: { prompt_tokens: 200000, completion_tokens: 20000 },
        message: {
          role: "assistant",
          content:
            typeof response === "string"
              ? response
              : JSON.stringify({ files: response }),
        },
      };
    }),
  };
  const mockValidate = t.mock.fn(validate);
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({
        schemas: async () => ({
          aws_lb: { block: { a: { name: { t: "string", o: true } } } },
          aws_s3_bucket: { block: { a: { bucket: { t: "string", o: true } } } },
        }),
        validate: mockValidate,
      }),
  });
  return { target, requests, mockProvider, mockValidate };
}

test("should repair only diagnosed files with relevant schemas and preserve the other declarations", async (t) => {
  // Arrange
  let validations = 0;
  const { target, requests, mockValidate } = fixture(
    t,
    [files, [repaired]],
    async (generated) => {
      if (++validations === 1)
        throw new GenerationError(
          "VALIDATION_FAILED",
          "files[1], linha 2: Unsupported argument. Campos do schema mencionados: name",
          generated,
        );
      return { files: generated, validation: { valid: true } };
    },
  );

  // Act
  const result = await target.generate(
    input,
    new AbortController().signal,
    async () => {},
  );

  // Assert
  assert.equal(result.validation.attempts, 2);
  assert.deepEqual(mockValidate.mock.calls[1].arguments[0], [
    files[0],
    repaired,
    files[2],
    files[3],
  ]);
  const context = JSON.parse(requests[1][1].content);
  assert.equal(context.mode, "replace_requested_files");
  assert.deepEqual(context.requestedPaths, [files[1].path]);
  assert.deepEqual(context.sourceFileIndices, [
    { fileIndex: 1, path: files[1].path },
  ]);
  assert.deepEqual(Object.keys(context.providerSchemas), ["aws_lb"]);
  assert.deepEqual(context.architecture, architecture);
  assert.ok(
    context.preservedDeclarations.some(
      ({ kind, name }) => kind === "variable" && name === "deployment_name",
    ),
  );
  assert.ok(
    context.preservedDeclarations.some(
      ({ kind, name }) =>
        kind === "resource" && name === "aws_s3_bucket.assets",
    ),
  );
  assert.ok(
    context.preservedDeclarations.some(
      ({ kind, name }) => kind === "locals" && name === "environment",
    ),
  );
  assert.ok(
    context.preservedDeclarations.some(
      ({ kind, name }) => kind === "output" && name === "assets_id",
    ),
  );
  assert.deepEqual(JSON.parse(requests[1][2].content).files, [files[1]]);
  assert.doesNotMatch(
    JSON.stringify(requests[1]),
    /repository-(?:summary|excerpt)-only|inspection-only/,
  );
  assert.ok(
    Buffer.byteLength(requests[1][1].content) <
      Buffer.byteLength(requests[0][1].content),
  );
});

test("should retain unaffected files when the model regenerates and changes the complete corpus", async (t) => {
  // Arrange
  let validations = 0;
  const modifiedAssets = {
    ...files[2],
    content: 'resource "aws_s3_bucket" "unexpected" {}',
  };
  const { target, mockValidate } = fixture(
    t,
    [files, [files[0], repaired, modifiedAssets, files[3]]],
    async (generated) => {
      if (++validations === 1)
        throw new GenerationError(
          "VALIDATION_FAILED",
          "files[1], linha 2: Unsupported argument",
          generated,
        );
      return { files: generated, validation: { valid: true } };
    },
  );

  // Act
  await target.generate(input, new AbortController().signal, async () => {});

  // Assert
  assert.deepEqual(mockValidate.mock.calls[1].arguments[0], [
    files[0],
    repaired,
    files[2],
    files[3],
  ]);
});

test("should stop semantic repeats despite new comments formatting argument order and dependency declarations", async (t) => {
  // Arrange
  const disguised = {
    ...files[1],
    content:
      'resource "aws_lb" "app" {\n # different comment\n depends_on = [aws_s3_bucket.assets]\n internal=true\n name="invalid"\n}\n',
  };
  let validations = 0;
  const { target, mockProvider } = fixture(
    t,
    [files, [disguised]],
    async (generated) => {
      throw new GenerationError(
        "VALIDATION_FAILED",
        `files[1], linha ${++validations + 1}: Unsupported argument`,
        generated,
      );
    },
  );

  // Act / Assert
  await assert.rejects(
    target.generate(input, new AbortController().signal, async () => {}),
    {
      code: "VALIDATION_FAILED",
      repairHint: undefined,
    },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 2);
});

test("should stop a semantic A B A repair cycle without an arbitrary attempt quota", async (t) => {
  // Arrange
  const alternative = {
    ...files[1],
    content: 'resource "aws_lb" "app" { name = "different-invalid" }',
  };
  const { target, mockProvider } = fixture(
    t,
    [files, [alternative], [files[1]]],
    async (generated) => {
      throw new GenerationError(
        "VALIDATION_FAILED",
        "files[1], linha 2: Unsupported argument",
        generated,
      );
    },
  );

  // Act / Assert
  await assert.rejects(
    target.generate(input, new AbortController().signal, async () => {}),
    { code: "VALIDATION_FAILED" },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 3);
});

test("should continue six distinct repairs without an attempt or cumulative token quota", async (t) => {
  // Arrange
  const responses = [
    files,
    ...Array.from({ length: 5 }, (_, index) => [
      {
        ...files[1],
        content: `resource "aws_lb" "app" { name = "correction_${index}" }`,
      },
    ]),
  ];
  let validations = 0;
  const { target, mockValidate } = fixture(t, responses, async (generated) => {
    if (++validations < 6)
      throw new GenerationError(
        "VALIDATION_FAILED",
        "files[1], linha 1: Incorrect attribute value type",
        generated,
      );
    return { files: generated, validation: { valid: true } };
  });

  // Act
  const result = await target.generate(
    input,
    new AbortController().signal,
    async () => {},
  );

  // Assert
  assert.equal(result.validation.attempts, 6);
  assert.equal(result.validation.modelUsageTokens, 1320000);
  assert.equal(mockValidate.mock.callCount(), 6);
  assert.deepEqual(
    mockValidate.mock.calls[5].arguments[0].filter(
      (file) => file.path !== files[1].path,
    ),
    [files[0], files[2], files[3]],
  );
});

test("should keep literal comment characters significant when detecting repair cycles", async (t) => {
  // Arrange
  const initial = {
    ...files[1],
    content: 'resource "aws_lb" "app" { name = "#first // value" }',
  };
  const alternative = {
    ...files[1],
    content: 'resource "aws_lb" "app" { name = "#second // value" }',
  };
  const { target, mockProvider } = fixture(
    t,
    [[files[0], initial, files[2], files[3]], [alternative], [initial]],
    async (generated) => {
      throw new GenerationError(
        "VALIDATION_FAILED",
        "files[1], linha 1: Incorrect attribute value type",
        generated,
      );
    },
  );

  // Act / Assert
  await assert.rejects(
    target.generate(input, new AbortController().signal, async () => {}),
    { code: "VALIDATION_FAILED" },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 3);
});

test("should reject an unrequested new file instead of adding resources during focused repair", async (t) => {
  // Arrange
  let validations = 0;
  const unauthorized = {
    path: "infra/terraform/unrequested.tf",
    content: 'resource "aws_s3_bucket" "unapproved" {}',
  };
  const { target, mockValidate, requests } = fixture(
    t,
    [files, [unauthorized], [files[0], repaired, files[2], files[3]]],
    async (generated) => {
      if (++validations === 1)
        throw new GenerationError(
          "VALIDATION_FAILED",
          "files[1], linha 2: Unsupported argument",
          generated,
        );
      return { files: generated, validation: { valid: true } };
    },
  );

  // Act
  const result = await target.generate(
    input,
    new AbortController().signal,
    async () => {},
  );

  // Assert
  assert.equal(result.validation.attempts, 3);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.match(requests[2][3].content, /somente os paths solicitados/);
  assert.deepEqual(mockValidate.mock.calls[1].arguments[0], [
    files[0],
    repaired,
    files[2],
    files[3],
  ]);
});

test("should preserve the repair base and requested paths after a malformed patch envelope", async (t) => {
  // Arrange
  let validations = 0;
  const { target, mockValidate, requests } = fixture(
    t,
    [files, "malformed-json", [repaired]],
    async (generated) => {
      if (++validations === 1)
        throw new GenerationError(
          "VALIDATION_FAILED",
          "files[1], linha 2: Unsupported argument",
          generated,
        );
      return { files: generated, validation: { valid: true } };
    },
  );

  // Act
  const result = await target.generate(
    input,
    new AbortController().signal,
    async () => {},
  );

  // Assert
  assert.equal(result.validation.attempts, 3);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.deepEqual(JSON.parse(requests[2][1].content).requestedPaths, [
    files[1].path,
  ]);
  assert.deepEqual(JSON.parse(requests[2][2].content).files, [files[1]]);
  assert.deepEqual(mockValidate.mock.calls[1].arguments[0], [
    files[0],
    repaired,
    files[2],
    files[3],
  ]);
});

test("should fingerprint deeply nested expressions in isolation without expanding recursive JSON strings", async (t) => {
  // Arrange
  const nested = "{ child = ".repeat(48) + '"leaf"' + " }".repeat(48);
  const deepFiles = [
    files[0],
    files[1],
    files[2],
    {
      ...files[3],
      content: `locals { document = jsonencode(${nested}) }`,
    },
  ];
  const disguised = {
    ...files[1],
    content: `# same rejected resource\n${files[1].content}`,
  };
  const { target, mockProvider } = fixture(
    t,
    [deepFiles, [disguised]],
    async (generated) => {
      throw new GenerationError(
        "VALIDATION_FAILED",
        "files[1], linha 2: Unsupported argument",
        generated,
      );
    },
  );

  // Act / Assert
  await assert.rejects(
    target.generate(input, new AbortController().signal, async () => {}),
    { code: "VALIDATION_FAILED" },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 2);
});
