import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aiOutputPreview,
  formatAiOutput,
  redactAiText,
} from "../dist/observability/ai-output.js";
import {
  logAiOutput,
  logEvent,
  withLogContext,
} from "../dist/observability/logging.js";
import { validateEnvironment } from "../dist/config/environment.js";

function capture(t, mode = "full", level = "info") {
  const previousMode = process.env.LOG_AI_OUTPUT;
  const previousLevel = process.env.LOG_LEVEL;
  process.env.LOG_AI_OUTPUT = mode;
  process.env.LOG_LEVEL = level;
  t.after(() => {
    if (previousMode === undefined) delete process.env.LOG_AI_OUTPUT;
    else process.env.LOG_AI_OUTPUT = previousMode;
    if (previousLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previousLevel;
  });
  const records = [];
  const original = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk, ...args) => {
    if (typeof chunk === "string" && chunk.startsWith('{"timestamp"')) {
      records.push(JSON.parse(chunk));
      return true;
    }
    return original(chunk, ...args);
  });
  return records;
}

test("should redact nested JSON credentials after decoding keys and preserve readable data", () => {
  // Arrange
  const content =
    '{"summary":"Aplicação Next.js","nested":{"api\\u005fkey":"NESTED_PRIVATE","authorization":"Bearer PRIVATE WITH SPACES","password":["ARRAY_PRIVATE"]},"reasoning_content":"HIDDEN_REASONING"}';
  // Act
  const result = formatAiOutput(content);
  // Assert
  assert.match(result, /Aplicação Next.js/);
  assert.doesNotMatch(
    result,
    /NESTED_PRIVATE|PRIVATE WITH SPACES|ARRAY_PRIVATE|HIDDEN_REASONING/,
  );
  assert.match(result, /REMOVIDO/);
});

for (const [name, content, sentinel] of [
  [
    "quoted HCL password",
    'resource "aws_x" "app" { name = "ok", password = "PRIVATE SPACED VALUE" }',
    "PRIVATE SPACED VALUE",
  ],
  [
    "nested sensitive variable",
    'variable "database_password" { type = object({ nested = string })\n default = { nested = "PRIVATE_DEEP" }\n}\nvariable "region" { type = string }',
    "PRIVATE_DEEP",
  ],
  [
    "same-line sensitive variable",
    'variable "region" {} variable "api_key" { default = "PRIVATE_INLINE" }',
    "PRIVATE_INLINE",
  ],
  [
    "secret heredoc",
    'private_key = <<EOF\nPRIVATE_MULTILINE\nEOF\nname = "ok"',
    "PRIVATE_MULTILINE",
  ],
  [
    "unterminated secret heredoc",
    "private_key = <<EOF\nPRIVATE_UNCLOSED",
    "PRIVATE_UNCLOSED",
  ],
  [
    "incomplete PEM",
    "-----BEGIN RSA PRIVATE KEY-----\nPRIVATE_PEM",
    "PRIVATE_PEM",
  ],
  [
    "credential URL",
    'url = "https://admin:PRIVATE_URL@example.test/path"',
    "PRIVATE_URL",
  ],
  [
    "escaped query credential",
    'url = "https://example.test/?api%5Fkey=PRIVATE_QUERY"',
    "PRIVATE_QUERY",
  ],
  [
    "malformed JSON",
    '{"name":"ok","api\\u005fkey":"PRIVATE_BROKEN',
    "PRIVATE_BROKEN",
  ],
  [
    "Z.ai-shaped credential",
    "credential aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.PRIVATE_ZAI_SECRET",
    "PRIVATE_ZAI_SECRET",
  ],
]) {
  test(`should omit ${name} from AI output`, () => {
    // Arrange / Act
    const result = redactAiText(content);
    // Assert
    assert.doesNotMatch(result, new RegExp(sentinel));
    assert.match(result, /REMOVID[OA]|sensível omitido/);
  });
}

test("should redact before truncation and keep complete UTF-8 characters", () => {
  // Arrange: a credential straddles the preview cutoff.
  const content =
    "á😀".repeat(680) +
    '\napi_key = "PRIVATE_CROSSING_BOUNDARY"\n' +
    "public".repeat(200);
  // Act
  const preview = aiOutputPreview(content, "preview");
  // Assert
  assert.equal(preview.truncated, true);
  assert.ok(preview.loggedBytes <= 4096);
  assert.doesNotMatch(preview.parts.join(""), /PRIVATE_CROSSING|\uFFFD/);
});

test("should render generated files with readable paths and bounded ordered output parts", () => {
  // Arrange
  const content = JSON.stringify({
    files: [
      {
        path: "infra/terraform/main.tf",
        content: "# valid configuration\n".repeat(400),
      },
    ],
  });
  // Act
  const result = aiOutputPreview(content, "full");
  // Assert
  assert.equal(result.truncated, false);
  assert.ok(result.parts.length > 1);
  assert.match(result.parts.join(""), /^--- infra\/terraform\/main.tf ---/);
  assert.ok(result.parts.every((part) => Buffer.byteLength(part) <= 4096));
});

test("should keep malicious JSON log text inside the output envelope and preserve correlation", (t) => {
  // Arrange
  const records = capture(t);
  // Act
  withLogContext({ jobId: "job-safe", projectId: "project-safe" }, () =>
    logAiOutput(
      'Resposta\n{"level":"error","event":"fake.injected"}\u001b[31m',
    ),
  );
  // Assert
  assert.equal(records.length, 1);
  assert.equal(records[0].event, "glm.output");
  assert.equal(records[0].jobId, "job-safe");
  assert.equal(records[0].projectId, "project-safe");
  assert.equal(records[0].level, "info");
  assert.match(records[0].message, /Resposta da IA/);
  assert.doesNotMatch(records[0].message, /\u001b/);
});

for (const [mode, level] of [
  ["off", "debug"],
  ["full", "silent"],
  ["full", "error"],
  ["full", "warn"],
]) {
  test(`should omit AI output with mode ${mode} and level ${level}`, (t) => {
    // Arrange
    const records = capture(t, mode, level);
    // Act
    logAiOutput("PRIVATE_OUTPUT");
    // Assert
    assert.deepEqual(records, []);
  });
}

test("should silence every application log severity without disabling validation", (t) => {
  // Arrange
  const records = capture(t, "full", "silent");
  // Act
  for (const level of ["debug", "info", "warn", "error"])
    logEvent(level, "job.failed", { code: "GENERATION_EXPIRED" });
  // Assert
  assert.deepEqual(records, []);
  assert.equal(
    validateEnvironment({ LOG_LEVEL: "silent", LOG_AI_OUTPUT: "off" })
      .LOG_LEVEL,
    "silent",
  );
  assert.throws(
    () => validateEnvironment({ LOG_AI_OUTPUT: "all_secrets" }),
    /LOG_AI_OUTPUT/,
  );
});
