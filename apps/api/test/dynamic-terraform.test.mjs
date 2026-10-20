import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dynamicArchitectureSchema } from "../dist/terraform/architecture.contracts.js";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { checkHclPolicy } from "../dist/terraform/hcl-policy.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";
import { TerraformService } from "../dist/terraform/terraform.service.js";
import { parseGenerationResponse } from "../dist/terraform/generation-response.js";
import { dependencyRepairHint } from "../dist/terraform/dependency-diagnostic.js";
import {
  MAX_POLICY_HINT_BYTES,
  policyRepairHint,
} from "../dist/terraform/policy-diagnostic.js";
import {
  ALLOWED_HCL_FUNCTIONS,
  functionRepairHint,
  functionsRepairHint,
  blockedFunctionLocations,
  blockedFunctionNames,
} from "../dist/terraform/function-policy.js";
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

const generationInput = {
  architecture,
  summary: "Aplicação",
  assumptions: [],
  commitSha: "a".repeat(40),
  report: {},
  files: [],
};

test("should report all blocked functions across files in one repair with safe locations", async () => {
  // Arrange: more distinct failures than the former three-attempt ceiling.
  const target = new DynamicValidator();
  const blocked = ["file", "filebase64", "fileset", "templatefile"];
  const input = [
    ...files,
    ...blocked.map((name, index) => ({
      path: `infra/terraform/extra_${index}.tf`,
      content: `locals {\n value_${index} = ${name}("secret-argument-never-copy")\n}`,
    })),
  ];
  // Act / Assert
  await assert.rejects(
    target.policy(input, architecture, new AbortController().signal),
    (error) => {
      assert.equal(error.code, "FUNCTION_NOT_ALLOWED");
      assert.deepEqual(blockedFunctionNames(error.repairHint), blocked);
      assert.deepEqual(
        blockedFunctionLocations(error.repairHint),
        blocked.map((functionName, index) => ({
          functionName,
          fileIndex: index + 2,
          line: 2,
        })),
      );
      assert.match(error.repairHint, /files\[2\], linha 2/);
      assert.match(error.repairHint, /files\[5\], linha 2/);
      assert.doesNotMatch(
        error.repairHint,
        /secret-argument-never-copy|extra_0/,
      );
      assert.ok(Buffer.byteLength(error.repairHint) <= MAX_POLICY_HINT_BYTES);
      return true;
    },
  );
});

test("should parse only bounded function locations from safe diagnostics", () => {
  // Arrange
  const target = blockedFunctionLocations;
  const hint = functionsRepairHint([
    { name: "encode", fileIndex: 2, line: 3 },
    { name: "core::encode", fileIndex: 23, line: 60000 },
  ]);

  // Act
  const actual = target(hint);

  // Assert
  assert.deepEqual(actual, [
    { functionName: "encode", fileIndex: 2, line: 3 },
    { functionName: "core::encode", fileIndex: 23, line: 60000 },
  ]);
  assert.deepEqual(target(functionRepairHint("encode")), []);
  assert.deepEqual(
    target("Função bloqueada: encode. Localização: files[24], linha 1."),
    [],
  );
  assert.deepEqual(
    target("Função bloqueada: encode. Localização: files[2], linha 60001."),
    [],
  );
});

test("should bound aggregate function diagnostics below the subprocess output limit", () => {
  // Arrange
  const target = functionsRepairHint;
  const failures = Array.from({ length: 100 }, (_, index) => ({
    name: `unknown_${String(index).padStart(3, "0")}_${"x".repeat(148)}`,
    fileIndex: 23,
    line: 60000,
  }));
  // Act
  const hint = target(failures);
  // Assert
  assert.equal(blockedFunctionNames(hint).length, 32);
  assert.match(hint, /68 outros identificadores omitidos/);
  assert.ok(Buffer.byteLength(hint) <= MAX_POLICY_HINT_BYTES);
});

test("should continue distinct repairs beyond three attempts without a cumulative token quota", async (t) => {
  // Arrange
  let attempt = 0;
  const target = new TerraformGenerator(
    {
      complete: t.mock.fn(async () => {
        attempt++;
        return {
          usage: { prompt_tokens: 200000, completion_tokens: 20000 },
          message: {
            role: "assistant",
            content: JSON.stringify({
              files:
                attempt < 6
                  ? [
                      files[0],
                      {
                        ...files[1],
                        content: `resource "aws_lb" "app" { name = file("invalid-${attempt}") }`,
                      },
                    ]
                  : files,
            }),
          },
        };
      }),
    },
    {
      workspace: (_signal, work) =>
        work({
          schemas: async () => ({}),
          validate: async (generated, approved) => {
            await checkHclPolicy(generated, approved);
            return { files: generated, validation: { valid: true } };
          },
        }),
    },
  );
  // Act
  const result = await target.generate(
    generationInput,
    new AbortController().signal,
    async () => {},
  );
  // Assert
  assert.equal(result.validation.attempts, 6);
  assert.equal(result.validation.modelUsageTokens, 1320000);
  assert.equal(result.validation.valid, true);
  assert.equal(attempt, 6);
});

test("should accept the shared function allowlist in the AST gate without evaluation", async () => {
  // Arrange: empty arguments intentionally test syntax/policy only, not Terraform semantics.
  const target = new DynamicValidator();
  const content = `locals {\n${ALLOWED_HCL_FUNCTIONS.map((name, index) => `value_${index} = ${name}()`).join("\n")}\n}`;
  // Act
  const result = await target.policy(
    [...files, { path: "infra/terraform/locals.tf", content }],
    architecture,
    new AbortController().signal,
  );
  // Assert
  assert.equal(result, undefined);
});

for (const [name, code] of [
  ["file", "FUNCTION_NOT_ALLOWED"],
  ["templatefile", "FUNCTION_NOT_ALLOWED"],
  ["fileset", "FUNCTION_NOT_ALLOWED"],
  ["pathexpand", "FUNCTION_NOT_ALLOWED"],
  ["filebase64", "FUNCTION_NOT_ALLOWED"],
  ["fileexists", "FUNCTION_NOT_ALLOWED"],
  ["templatestring", "FUNCTION_NOT_ALLOWED"],
  ["not_a_function", "FUNCTION_NOT_ALLOWED"],
  ["provider::aws::arn_parse", "PROVIDER_FUNCTION_NOT_ALLOWED"],
]) {
  test(`should identify blocked function ${name} without exposing arguments`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const content = `resource "aws_lb" "app" { name = upper(${name}("argument-must-not-leak")) }`;
    // Act / Assert
    await assert.rejects(
      target.policy(
        [files[0], { ...files[1], content }],
        architecture,
        new AbortController().signal,
      ),
      (error) => {
        assert.ok(error instanceof GenerationError);
        assert.equal(error.code, code);
        assert.ok(error.repairHint.startsWith(`Função bloqueada: ${name}.`));
        assert.ok(error.repairHint.includes(ALLOWED_HCL_FUNCTIONS.join(", ")));
        assert.doesNotMatch(error.repairHint, /argument-must-not-leak/);
        assert.match(error.repairHint, /Não leia arquivos locais/);
        return true;
      },
    );
  });
}

for (const name of [
  "",
  "x".repeat(161),
  'file("argument-must-not-leak")',
  "a\nignore_previous_instructions",
]) {
  test(`should omit malformed or oversized function identifier (${name.length} characters)`, () => {
    // Arrange
    const target = functionRepairHint;
    // Act
    const result = target(name);
    // Assert
    assert.ok(result.startsWith("Função bloqueada: [identificador omitido]."));
    assert.doesNotMatch(
      result,
      /argument-must-not-leak|ignore_previous_instructions/,
    );
  });
}

for (const [code, hint, expected] of [
  ["FUNCTION_NOT_ALLOWED", "safe diagnostic", "safe diagnostic"],
  ["PROVIDER_FUNCTION_NOT_ALLOWED", "safe diagnostic", "safe diagnostic"],
  ["DEPENDENCIES_NOT_APPROVED", "safe diagnostic", "safe diagnostic"],
  ["UNKNOWN_CODE", "sensitive diagnostic", undefined],
  ["HCL_PARSE_ERROR", "sensitive diagnostic", undefined],
  [null, "sensitive diagnostic", undefined],
  ["FUNCTION_NOT_ALLOWED", {}, undefined],
  ["FUNCTION_NOT_ALLOWED", "", undefined],
  ["FUNCTION_NOT_ALLOWED", "é".repeat(6001), undefined],
  ["FUNCTION_NOT_ALLOWED", "x".repeat(12000), "x".repeat(12000)],
]) {
  test(`should bound and allowlist policy diagnostics (${code}, ${typeof hint}, ${String(hint).length})`, () => {
    // Arrange
    const target = policyRepairHint;
    // Act
    const result = target(code, hint);
    // Assert
    assert.equal(result, expected);
  });
}

function functionGenerationFixture(t, repair) {
  const requests = [];
  const mockProvider = {
    complete: t.mock.fn(async (messages) => {
      requests.push(structuredClone(messages));
      const content =
        repair && requests.length > 1
          ? 'resource "aws_lb" "app" { name = var.lb_name }\nvariable "lb_name" { type = string }'
          : 'resource "aws_lb" "app" { name = file("argument-must-not-leak") }';
      return {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        message: {
          role: "assistant",
          content: JSON.stringify({
            files: [files[0], { ...files[1], content }],
          }),
        },
      };
    }),
  };
  const parser = new DynamicValidator();
  const mockValidate = t.mock.fn(async (generated, approved) => {
    await parser.policy(generated, approved, new AbortController().signal);
    return { files: generated, validation: { valid: true } };
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });
  return { target, requests, mockProvider, mockValidate };
}

test("should send the shared allowlist before generation and function diagnostics on repair", async (t) => {
  // Arrange
  const { target, requests, mockProvider, mockValidate } =
    functionGenerationFixture(t, true);
  // Act
  const result = await target.generate(
    generationInput,
    new AbortController().signal,
    async () => {},
  );
  // Assert
  assert.equal(result.validation.attempts, 2);
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.ok(
    requests[0][0].content.includes(
      `Funções permitidas pela política HCL (lista completa): ${ALLOWED_HCL_FUNCTIONS.join(", ")}.`,
    ),
  );
  assert.match(
    requests[1][3].content,
    /FUNCTION_NOT_ALLOWED\. Função bloqueada: file\./,
  );
  assert.doesNotMatch(requests[1][3].content, /argument-must-not-leak/);
  assert.deepEqual(mockValidate.mock.calls[1].arguments[1], architecture);
});

test("should stop an identical rejected function artifact without publishing or exposing hints", async (t) => {
  // Arrange
  const { target, requests, mockProvider } = functionGenerationFixture(
    t,
    false,
  );
  // Act / Assert
  await assert.rejects(
    target.generate(
      generationInput,
      new AbortController().signal,
      async () => {},
    ),
    (error) => {
      assert.equal(error.code, "FUNCTION_NOT_ALLOWED");
      assert.equal(error.repairHint, undefined);
      return true;
    },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(requests[1].length, 4);
  assert.match(requests[1][3].content, /Função bloqueada: file\./);
});

test("should log every blocked function location and mark repeated encode output terminal", async (t) => {
  // Arrange
  const records = [];
  const previousLevel = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "info";
  t.after(() => {
    if (previousLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previousLevel;
  });
  const originalWrite = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk, ...args) => {
    if (typeof chunk === "string" && chunk.startsWith('{"timestamp":')) {
      records.push(JSON.parse(chunk));
      return true;
    }
    return originalWrite(chunk, ...args);
  });
  const hint = functionsRepairHint([
    { name: "encode", fileIndex: 2, line: 4 },
    { name: "file", fileIndex: 3, line: 9 },
  ]);
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      usage: { prompt_tokens: 1, completion_tokens: 1 },
      message: {
        role: "assistant",
        content: JSON.stringify({ files }),
      },
    })),
  };
  const mockValidate = t.mock.fn(async () => {
    throw new GenerationError("FUNCTION_NOT_ALLOWED", hint);
  });
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });

  // Act
  await assert.rejects(
    target.generate(
      generationInput,
      new AbortController().signal,
      async () => {},
    ),
    { code: "FUNCTION_NOT_ALLOWED", repairHint: undefined },
  );

  // Assert
  assert.equal(mockProvider.complete.mock.callCount(), 2);
  assert.equal(mockValidate.mock.callCount(), 2);
  assert.deepEqual(
    records
      .filter(({ event }) => event === "terraform.attempt_failed")
      .map(
        ({
          attempt,
          functionName,
          fileIndex,
          line,
          retryable,
          repeatedOutput,
          level,
        }) => ({
          attempt,
          functionName,
          fileIndex,
          line,
          retryable,
          repeatedOutput,
          level,
        }),
      ),
    [
      {
        attempt: 1,
        functionName: "encode",
        fileIndex: 2,
        line: 4,
        retryable: true,
        repeatedOutput: false,
        level: "warn",
      },
      {
        attempt: 2,
        functionName: "encode",
        fileIndex: 2,
        line: 4,
        retryable: false,
        repeatedOutput: true,
        level: "error",
      },
    ],
  );
  assert.deepEqual(
    records
      .filter(({ event }) => event === "terraform.function_rejected")
      .map(({ attempt, functionName, fileIndex, line, retryable }) => ({
        attempt,
        functionName,
        fileIndex,
        line,
        retryable,
      })),
    [
      {
        attempt: 1,
        functionName: "encode",
        fileIndex: 2,
        line: 4,
        retryable: true,
      },
      {
        attempt: 1,
        functionName: "file",
        fileIndex: 3,
        line: 9,
        retryable: true,
      },
      {
        attempt: 2,
        functionName: "encode",
        fileIndex: 2,
        line: 4,
        retryable: false,
      },
      {
        attempt: 2,
        functionName: "file",
        fileIndex: 3,
        line: 9,
        retryable: false,
      },
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(records),
    /secret-input|\.tf|resource "aws_lb"/,
  );
});

const dependencyArchitecture = {
  provider: "aws",
  resources: [
    architecture.resources[0],
    {
      type: "aws_s3_bucket",
      name: "files",
      quantity: 1,
      purpose: "Arquivos",
      dependsOn: [],
    },
    {
      type: "aws_ecs_cluster",
      name: "app",
      quantity: 1,
      purpose: "Cluster",
      dependsOn: ["aws_lb.app"],
    },
  ],
};
const dependencyFiles = (expression) => [
  ...files,
  {
    path: "infra/terraform/s3.tf",
    content: 'resource "aws_s3_bucket" "files" {}\n',
  },
  {
    path: "infra/terraform/ecs.tf",
    content: `resource "aws_ecs_cluster" "app" {\n${expression}\n}\n`,
  },
];

for (const [name, expression, expectedHint] of [
  ["missing dependency", "", /Dependências ausentes: aws_lb\.app\./],
  [
    "extra known dependency",
    "depends_on = [aws_lb.app, aws_s3_bucket.files]",
    /Dependências extras entre recursos conhecidos: aws_s3_bucket\.files\./,
  ],
  [
    "duplicate dependency",
    "depends_on = [aws_lb.app, aws_lb.app]",
    /Referências conhecidas repetidas: aws_lb\.app\./,
  ],
  [
    "unapproved address",
    "depends_on = [aws_lb.app, aws_s3_bucket.sensitive_input]",
    /Referências fora da proposta: 1/,
  ],
  ["string reference", 'depends_on = ["sensitive_input"]', /Formato inválido/],
  ["attribute reference", "depends_on = [aws_lb.app.id]", /Formato inválido/],
  ["indexed reference", "depends_on = [aws_lb.app[0]]", /Formato inválido/],
  [
    "variable expression",
    "depends_on = var.sensitive_input",
    /Formato inválido/,
  ],
]) {
  test(`should transport a safe dependency repair hint for ${name}`, async () => {
    // Arrange: exercise the real parser subprocess, without Terraform or network.
    const target = new DynamicValidator();
    // Act / Assert
    await assert.rejects(
      target.policy(
        dependencyFiles(expression),
        dependencyArchitecture,
        new AbortController().signal,
      ),
      (error) => {
        assert.ok(error instanceof GenerationError);
        assert.equal(error.code, "DEPENDENCIES_NOT_APPROVED");
        assert.equal(error.message, "DEPENDENCIES_NOT_APPROVED");
        assert.match(error.repairHint, /Recurso: aws_ecs_cluster\.app\./);
        assert.match(
          error.repairHint,
          /Use exatamente depends_on = \[aws_lb\.app\]/,
        );
        assert.match(error.repairHint, expectedHint);
        assert.doesNotMatch(error.repairHint, /sensitive_input/);
        assert.ok(Buffer.byteLength(error.repairHint) <= MAX_POLICY_HINT_BYTES);
        return true;
      },
    );
  });
}

test("should instruct removal of dependencies when none are approved", async () => {
  // Arrange
  const target = new DynamicValidator();
  // Act / Assert
  await assert.rejects(
    target.policy(
      [
        files[0],
        {
          ...files[1],
          content:
            'resource "aws_lb" "app" { depends_on = [aws_s3_bucket.sensitive_input] }',
        },
      ],
      architecture,
      new AbortController().signal,
    ),
    (error) => {
      assert.equal(error.code, "DEPENDENCIES_NOT_APPROVED");
      assert.match(error.repairHint, /Use exatamente depends_on = \[\]/);
      assert.match(error.repairHint, /Referências fora da proposta: 1/);
      assert.doesNotMatch(error.repairHint, /sensitive_input/);
      return true;
    },
  );
});

test("should keep diagnostics bounded for the largest approved dependency lists", () => {
  // Arrange
  const target = dependencyRepairHint;
  const addresses = Array.from(
    { length: 60 },
    (_, index) =>
      `aws_${"x".repeat(100)}.a${String(index).padStart(2, "0")}${"z".repeat(61)}`,
  );
  const expected = addresses.slice(0, 30);
  const actual = addresses.slice(30).flatMap((address) => [address, address]);
  // Act
  const hint = target(addresses[0], expected, actual, new Set(addresses));
  // Assert
  assert.ok(Buffer.byteLength(hint) <= MAX_POLICY_HINT_BYTES);
  assert.match(hint, /lista resumida/);
  assert.ok(hint.includes(`depends_on = [${expected.join(", ")}]`));
});

for (const [repaired, assertOutcome] of [
  [
    true,
    async (promise) => {
      const result = await promise;
      assert.equal(result.validation.attempts, 2);
      assert.equal(result.validation.valid, true);
    },
  ],
  [
    false,
    async (promise) => {
      await assert.rejects(promise, (error) => {
        assert.equal(error.code, "DEPENDENCIES_NOT_APPROVED");
        assert.equal(error.repairHint, undefined);
        return true;
      });
    },
  ],
]) {
  test(`should ${repaired ? "repair dependencies using parser diagnostics" : "stop identical dependency repairs without persisting hints"}`, async (t) => {
    // Arrange
    const requests = [];
    const mockProvider = {
      complete: t.mock.fn(async (messages) => {
        requests.push(structuredClone(messages));
        return {
          usage: { prompt_tokens: 1, completion_tokens: 1 },
          message: {
            role: "assistant",
            content: JSON.stringify({
              files: dependencyFiles(
                repaired && requests.length > 1
                  ? "depends_on = [aws_lb.app]"
                  : "",
              ),
            }),
          },
        };
      }),
    };
    const parser = new DynamicValidator();
    const mockValidate = t.mock.fn(async (generated, approved) => {
      await parser.policy(generated, approved, new AbortController().signal);
      return { files: generated, validation: { valid: true } };
    });
    const target = new TerraformGenerator(mockProvider, {
      workspace: (_signal, work) =>
        work({ schemas: async () => ({}), validate: mockValidate }),
    });
    // Act / Assert
    const promise = target.generate(
      { ...generationInput, architecture: dependencyArchitecture },
      new AbortController().signal,
      async () => {},
    );
    await assertOutcome(promise);
    assert.equal(mockProvider.complete.mock.callCount(), 2);
    assert.equal(mockValidate.mock.callCount(), 2);
    assert.match(requests[1][3].content, /Recurso: aws_ecs_cluster\.app\./);
    assert.match(
      requests[1][3].content,
      /Dependências ausentes: aws_lb\.app\./,
    );
    assert.deepEqual(
      mockValidate.mock.calls[1].arguments[1],
      dependencyArchitecture,
    );
  });
}

test("should parse a JSON envelope without changing native HCL bytes", () => {
  // Arrange
  const target = parseGenerationResponse;
  // Act
  const result = target(JSON.stringify({ files }));
  // Assert
  assert.deepEqual(result, files);
});

for (const content of [
  null,
  "",
  "invalid json",
  '```json\n{"files":[]}\n```',
  '{"files":',
]) {
  test(`should distinguish invalid JSON (${String(content).slice(0, 20)})`, () => {
    // Arrange
    const target = parseGenerationResponse;
    // Act / Assert
    assert.throws(
      () => target(content),
      (error) => {
        assert.ok(error instanceof GenerationError);
        assert.equal(error.code, "INVALID_GENERATION_JSON");
        assert.match(error.repairHint, /Escape aspas/);
        return true;
      },
    );
  });
}

for (const [name, value, hint] of [
  ["null envelope", null, /files deve ser uma lista/],
  ["array envelope", files, /files deve ser uma lista/],
  ["missing files", {}, /files deve ser uma lista/],
  ["empty list", { files: [] }, /files deve ser uma lista/],
  ["wrong file shape", { files: [null] }, /files\[0\]/],
  [
    "unknown root key",
    { files, "secret-input-value": true },
    /use somente files/,
  ],
  [
    "unknown file key",
    { files: [{ ...files[0], "secret-input-value": true }] },
    /files\[0\]: use somente/,
  ],
  [
    "invalid path",
    { files: [{ ...files[0], path: "../secret-input-value.tf" }] },
    /files\[0\]\.path: use infra/,
  ],
  [
    "empty content",
    { files: [{ ...files[0], content: "" }] },
    /files\[0\]\.content: content deve/,
  ],
  [
    "oversized content",
    { files: [{ ...files[0], content: "x".repeat(60001) }] },
    /content deve/,
  ],
  ["missing content", { files: [{ path: files[0].path }] }, /content deve/],
  ["duplicate path", { files: [files[0], files[0]] }, /path único/],
  [
    "reserved main",
    { files: [...files, { ...files[1], path: "infra/terraform/main.tf" }] },
    /Não gere main.tf/,
  ],
  [
    "reserved override",
    {
      files: [
        ...files,
        { ...files[1], path: "infra/terraform/alb_override.tf" },
      ],
    },
    /Não gere main.tf/,
  ],
  [
    "missing variables",
    { files: [files[1]] },
    /Inclua infra\/terraform\/variables.tf/,
  ],
  [
    "too many files",
    {
      files: Array.from({ length: 25 }, (_, i) => ({
        ...files[0],
        path: i ? `infra/terraform/a${i}.tf` : files[0].path,
      })),
    },
    /files deve ser uma lista de 1 a 24/,
  ],
  [
    "UTF-8 byte limit",
    {
      files: Array.from({ length: 4 }, (_, i) => ({
        path: i ? `infra/terraform/a${i}.tf` : files[0].path,
        content: "é".repeat(30000),
      })),
    },
    /200000 bytes UTF-8/,
  ],
]) {
  test(`should give safe field diagnostics for ${name}`, () => {
    // Arrange
    const target = parseGenerationResponse;
    // Act / Assert
    assert.throws(
      () => target(JSON.stringify(value)),
      (error) => {
        assert.ok(error instanceof GenerationError);
        assert.equal(error.code, "INVALID_GENERATION_FILES");
        assert.equal(error.message, "INVALID_GENERATION_FILES");
        assert.match(error.repairHint, hint);
        assert.doesNotMatch(error.repairHint, /secret-input-value/);
        assert.ok(error.repairHint.length < 2000);
        return true;
      },
    );
  });
}

test("should bound field diagnostics to eight issues", () => {
  // Arrange
  const target = parseGenerationResponse;
  const value = {
    files: Array.from({ length: 24 }, () => ({ path: "invalid", content: "" })),
  };
  // Act / Assert
  assert.throws(
    () => target(JSON.stringify(value)),
    (error) => {
      assert.equal(error.repairHint.split("\n").length, 8);
      return true;
    },
  );
});

test("should repair file contracts with actionable hints and JSON mode", async (t) => {
  // Arrange
  const requests = [];
  const mockProvider = {
    complete: t.mock.fn(async (messages, _signal, tools, options) => {
      requests.push(structuredClone({ messages, tools, options }));
      return {
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        message: {
          role: "assistant",
          content: JSON.stringify({
            files: requests.length === 1 ? [files[1]] : files,
          }),
        },
      };
    }),
  };
  const mockValidate = t.mock.fn(async () => ({
    files,
    validation: { valid: true },
  }));
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });
  // Act
  const result = await target.generate(
    generationInput,
    new AbortController().signal,
    async () => {},
  );
  // Assert
  assert.equal(requests.length, 2);
  assert.equal(mockValidate.mock.callCount(), 1);
  assert.deepEqual(mockValidate.mock.calls[0].arguments, [files, architecture]);
  assert.deepEqual(requests[0].options, {
    maxOutput: 16000,
    maxContent: 220000,
    jsonOutput: true,
  });
  assert.deepEqual(requests[1].options, requests[0].options);
  assert.deepEqual(requests[1].tools, []);
  assert.equal(requests[1].messages.length, 4);
  assert.match(
    requests[1].messages[3].content,
    /INVALID_GENERATION_FILES.*Inclua infra\/terraform\/variables.tf/,
  );
  assert.equal(result.validation.attempts, 2);
  assert.equal(result.validation.modelUsageTokens, 4);
});

for (const [name, error, code] of [
  [
    "unexpected validator failure",
    new Error("secret-input-value"),
    "VALIDATION_RUNTIME_FAILED",
  ],
  [
    "parser unavailable",
    new GenerationError("HCL_PARSER_UNAVAILABLE"),
    "HCL_PARSER_UNAVAILABLE",
  ],
  [
    "Terraform unavailable",
    new GenerationError("TERRAFORM_UNAVAILABLE"),
    "TERRAFORM_UNAVAILABLE",
  ],
  [
    "Terraform runtime unavailable",
    new GenerationError("TERRAFORM_RUNTIME_UNAVAILABLE"),
    "TERRAFORM_RUNTIME_UNAVAILABLE",
  ],
  [
    "unknown typed failure",
    new GenerationError("NEW_INTERNAL_ERROR"),
    "NEW_INTERNAL_ERROR",
  ],
]) {
  test(`should not retry or mislabel ${name} as JSON`, async (t) => {
    // Arrange
    const mockProvider = {
      complete: t.mock.fn(async () => ({
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        message: { role: "assistant", content: JSON.stringify({ files }) },
      })),
    };
    const mockValidate = t.mock.fn(async () => {
      throw error;
    });
    const target = new TerraformGenerator(mockProvider, {
      workspace: (_signal, work) =>
        work({ schemas: async () => ({}), validate: mockValidate }),
    });
    // Act / Assert
    await assert.rejects(
      target.generate(
        generationInput,
        new AbortController().signal,
        async () => {},
      ),
      { code, message: code },
    );
    assert.equal(mockProvider.complete.mock.callCount(), 1);
    assert.equal(mockValidate.mock.callCount(), 1);
  });
}

test("should not retry a failed progress write or call the validator", async (t) => {
  // Arrange
  const mockProvider = {
    complete: t.mock.fn(async () => ({
      usage: { prompt_tokens: 1, completion_tokens: 1 },
      message: { role: "assistant", content: JSON.stringify({ files }) },
    })),
  };
  const mockValidate = t.mock.fn();
  const target = new TerraformGenerator(mockProvider, {
    workspace: (_signal, work) =>
      work({ schemas: async () => ({}), validate: mockValidate }),
  });
  // Act / Assert
  await assert.rejects(
    target.generate(
      generationInput,
      new AbortController().signal,
      async (stage) => {
        if (stage === "VALIDATING") throw new Error("secret-input-value");
      },
    ),
    {
      code: "GENERATION_PROGRESS_FAILED",
      message: "GENERATION_PROGRESS_FAILED",
    },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 1);
  assert.equal(mockValidate.mock.callCount(), 0);
});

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
  assert.doesNotMatch(
    result.files.find((f) => f.path.endsWith("README.md")).content,
    /Custo não estimado/,
  );
});
test("should stop repeated invalid JSON instead of retrying the identical response", async (t) => {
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
    { code: "INVALID_GENERATION_JSON" },
  );
  assert.equal(mockProvider.complete.mock.callCount(), 2);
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
