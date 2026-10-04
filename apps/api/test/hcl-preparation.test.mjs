import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import {
  ALLOWED_HCL_FUNCTIONS,
  functionsRepairHint,
  isAllowedHclFunction,
} from "../dist/terraform/function-policy.js";
import { safeLogFields } from "../dist/observability/logging.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_iam_role",
      name: "app",
      quantity: 1,
      purpose: "Papel de execução ECS",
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
    path: "infra/terraform/iam.tf",
    content:
      'resource "aws_iam_role" "app" {\n assume_role_policy = encode({ Version = "2012-10-17", Statement = [] })\n}\n',
  },
];
const signal = () => new AbortController().signal;

test("should keep an encode-only repair focused and bounded", () => {
  // Arrange
  const target = functionsRepairHint;

  // Act
  const hint = target([{ name: "encode", fileIndex: 2, line: 7 }]);

  // Assert
  assert.match(
    hint,
    /Função bloqueada: encode\. Localização: files\[2\], linha 7\./,
  );
  assert.match(hint, /jsonencode/);
  assert.match(hint, /Não use encode novamente/);
  assert.equal(
    hint.includes(ALLOWED_HCL_FUNCTIONS.join(", ").slice(0, 80)),
    false,
  );
  assert.ok(hint.length < 1100);
});

test("should prepare and fully check an encode correction inside the isolated parser", async () => {
  // Arrange
  const target = new DynamicValidator();
  const original = structuredClone(files);

  // Act
  const result = await target.prepare(files, architecture, signal());

  // Assert: the strict gate still rejects the original, not an allowlist bypass.
  assert.deepEqual(result, {
    files: [
      files[0],
      {
        ...files[1],
        content: files[1].content.replace("encode(", "jsonencode("),
      },
    ],
    corrections: [
      {
        fileIndex: 1,
        line: 2,
        functionName: "encode",
        replacement: "jsonencode",
      },
    ],
  });
  assert.deepEqual(files, original);
  assert.equal(isAllowedHclFunction("encode"), false);
  await assert.rejects(target.policy(original, architecture, signal()), {
    code: "FUNCTION_NOT_ALLOWED",
  });
  assert.equal(
    await target.policy(result.files, architecture, signal()),
    undefined,
  );
});

test("should return an already valid artifact unchanged and without corrections", async () => {
  // Arrange
  const target = new DynamicValidator();
  const valid = [
    files[0],
    {
      ...files[1],
      content: files[1].content.replace("encode(", "jsonencode("),
    },
  ];

  // Act
  const result = await target.prepare(valid, architecture, signal());

  // Assert
  assert.deepEqual(result, { files: valid, corrections: [] });
});

test("should transport corrected artifacts larger than the diagnostic-only buffer", async () => {
  // Arrange
  const target = new DynamicValidator();
  const comment = `# ${"contexto ".repeat(3000)}\n`;
  const large = [
    files[0],
    { ...files[1], content: comment + files[1].content },
  ];

  // Act
  const result = await target.prepare(large, architecture, signal());

  // Assert
  assert.equal(
    result.files[1].content,
    comment + files[1].content.replace("encode(", "jsonencode("),
  );
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 1,
      line: 3,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
});

for (const [description, content, code] of [
  [
    "nested filesystem call",
    'resource "aws_iam_role" "app" { assume_role_policy = encode({ Statement = file("never-read") }) }',
    "FUNCTION_NOT_ALLOWED",
  ],
  [
    "execution block",
    'resource "aws_iam_role" "app" {\n assume_role_policy = encode({})\n provisioner "local-exec" { command = "never-run" }\n}',
    "EXECUTION_BLOCK_NOT_ALLOWED",
  ],
  [
    "unapproved resource",
    'resource "aws_iam_role" "other" { assume_role_policy = encode({}) }',
    "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
  ],
  [
    "wrong count",
    'resource "aws_iam_role" "app" {\n assume_role_policy = encode({})\n count = 2\n}',
    "RESOURCE_COUNT_NOT_APPROVED",
  ],
]) {
  test(`should still reject ${description} after preparing JSON encoding`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const input = [files[0], { ...files[1], content }];

    // Act / Assert
    await assert.rejects(target.prepare(input, architecture, signal()), {
      code,
    });
  });
}

test("should correct encoding and restore approved dependencies in the same preparation", async () => {
  // Arrange
  const target = new DynamicValidator();
  const input = [
    files[0],
    {
      ...files[1],
      content:
        'resource "aws_iam_role" "app" {\n assume_role_policy = encode({})\n depends_on = [aws_s3_bucket.other]\n}',
    },
  ];

  // Act
  const result = await target.prepare(input, architecture, signal());

  // Assert
  assert.equal(
    result.files[1].content,
    'resource "aws_iam_role" "app" {\n assume_role_policy = jsonencode({})\n depends_on = []\n}',
  );
  assert.deepEqual(result.corrections, [
    {
      fileIndex: 1,
      line: 2,
      functionName: "encode",
      replacement: "jsonencode",
    },
  ]);
  assert.deepEqual(result.dependencyCorrections, [
    { fileIndex: 1, line: 3, resourceIndex: 0, attribute: "depends_on" },
  ]);
  await target.policy(result.files, architecture, signal());
});

test("should repair encode in locals without a second model call", async (t) => {
  // Arrange: locals have no provider attribute to establish JSON intent.
  const requests = [];
  const valid = [
    files[0],
    {
      ...files[1],
      content: files[1].content.replace("encode(", "jsonencode("),
    },
  ];
  const mockProvider = {
    complete: t.mock.fn(async (messages) => {
      requests.push(structuredClone(messages));
      return {
        message: {
          role: "assistant",
          content: JSON.stringify({
            files: [
              ...valid,
              {
                path: "infra/terraform/locals.tf",
                content:
                  'locals { document = encode({ sample = "private-value-must-not-leak" }) }',
              },
            ],
          }),
        },
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      };
    }),
  };
  const parser = new DynamicValidator();
  const mockValidate = t.mock.fn(async (generated, approved) => {
    const prepared = await parser.prepare(generated, approved, signal());
    return { files: prepared.files, validation: { valid: true } };
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });

  // Act
  const result = await target.generate(
    {
      architecture,
      summary: "Teste JSON",
      assumptions: [],
      commitSha: "a".repeat(40),
      report: {},
      files: [],
    },
    signal(),
    async () => {},
  );

  // Assert
  assert.equal(result.validation.attempts, 1);
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(mockValidate.mock.callCount(), 1);
  assert.match(requests[0][0].content, /encode NÃO existe em Terraform/);
  assert.match(
    result.files.find((file) => file.path.endsWith("locals.tf")).content,
    /document = jsonencode\(/,
  );
  assert.match(
    result.files.find((file) => file.path.endsWith("README.md")).content,
    /encode.*jsonencode/,
  );
});

test("should cancel preparation without returning corrected artifacts", async () => {
  // Arrange
  const target = new DynamicValidator();

  // Act / Assert
  await assert.rejects(
    target.prepare(files, architecture, AbortSignal.abort()),
    { code: "GENERATION_INTERRUPTED" },
  );
});

test("should reject invalid file paths before running preparation", async () => {
  // Arrange
  const target = new DynamicValidator();

  // Act / Assert
  await assert.rejects(
    target.prepare(
      [{ ...files[0], path: "../escape.tf" }],
      architecture,
      signal(),
    ),
    { code: "INVALID_FILES" },
  );
});

test("should expose only correction metadata and repetition status in log fields", () => {
  // Arrange
  const target = safeLogFields;

  // Act
  const result = target({
    functionName: "encode",
    replacement: "jsonencode",
    fileIndex: 1,
    line: 2,
    repeatedOutput: true,
    content: "do-not-log",
    arguments: ["do-not-log"],
  });

  // Assert
  assert.deepEqual(result, {
    functionName: "encode",
    replacement: "jsonencode",
    fileIndex: 1,
    line: 2,
    repeatedOutput: true,
  });
});
