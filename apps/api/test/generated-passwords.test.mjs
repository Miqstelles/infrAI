import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { parseGenerationResponse } from "../dist/terraform/generation-response.js";
import { formatAiOutput } from "../dist/observability/ai-output.js";
import { TerraformGenerator } from "../dist/terraform/terraform.generator.js";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_db_instance",
      name: "app",
      quantity: 1,
      purpose: "Banco da aplicação",
      dependsOn: [],
    },
    {
      type: "aws_secretsmanager_secret_version",
      name: "app",
      quantity: 1,
      purpose: "Configuração da aplicação",
      dependsOn: [],
    },
  ],
};
const variables = {
  path: "infra/terraform/variables.tf",
  content: 'variable "aws_region" { type = string }\n',
};
const resources = {
  path: "infra/terraform/app.tf",
  content:
    'resource "aws_db_instance" "app" {}\nresource "aws_secretsmanager_secret_version" "app" {}\n',
};
const signal = () => new AbortController().signal;

for (const [name, value] of [
  ["db_password", '"Generated-Example-739!"'],
  ["api_key", '"generated-local-application-key"'],
  ["jwt_secret", '"generated-project-example"'],
  ["ssh_key_name", '"application-key-pair"'],
  ["credential_name", '"application"'],
  ["db_password", '""'],
  ["db_password", "null"],
]) {
  test(`should permit a variable default for ${name}=${value}`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const files = [
      {
        ...variables,
        content:
          variables.content +
          `variable "${name}" {\n default = ${value}\n sensitive = true\n}\n`,
      },
      resources,
    ];
    // Act
    await target.policy(files, architecture, signal());
    const result = await target.prepare(files, architecture, signal());
    // Assert: normalization does not erase the generated default.
    assert.ok(result.files[0].content.includes(`default = ${value}`));
    assert.equal(result.files[0].content, files[0].content);
  });
}

for (const [attribute, expression, resource] of [
  ["password", '"New-Application-Password-739!"', "aws_db_instance"],
  ["master_password", "var.db_password", "aws_db_instance"],
  [
    "secret_string",
    "jsonencode({ password = var.db_password })",
    "aws_secretsmanager_secret_version",
  ],
  [
    "secret_binary",
    'base64encode("new-application-secret")',
    "aws_secretsmanager_secret_version",
  ],
]) {
  test(`should permit generated application secrets in ${attribute}`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const input = [
      variables,
      {
        ...resources,
        content: resources.content.replace(
          `resource "${resource}" "app" {}`,
          `resource "${resource}" "app" { ${attribute} = ${expression} }`,
        ),
      },
    ];
    // Act
    await target.policy(input, architecture, signal());
    const prepared = await target.prepare(input, architecture, signal());
    // Assert
    assert.match(prepared.files[1].content, new RegExp(`${attribute} =`));
    assert.ok(prepared.files[1].content.includes(expression));
  });
}

for (const attribute of [
  "access_key",
  "secret_key",
  "private_key",
  "token",
  "user_data",
]) {
  test(`should still reject ${attribute} rather than disabling unrelated checks`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const input = [
      variables,
      {
        ...resources,
        content: resources.content.replace(
          'resource "aws_db_instance" "app" {}',
          `resource "aws_db_instance" "app" { ${attribute} = "value" }`,
        ),
      },
    ];
    // Act / Assert
    await assert.rejects(target.policy(input, architecture, signal()), {
      code: "SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED",
    });
  });
}

test("should retain a generated password in delivered files while removing it from log previews", () => {
  // Arrange
  const passwords = [
    "Generated-Only-For-Test-739!",
    "Generated-Secret-For-Test-548!",
  ];
  const input = {
    files: [
      {
        ...variables,
        content:
          variables.content +
          `variable "db_password" {\n default = "${passwords[0]}"\n sensitive = true\n}\n`,
      },
      {
        ...resources,
        content: resources.content.replace(
          'resource "aws_db_instance" "app" {}',
          `resource "aws_db_instance" "app" { password = "${passwords[1]}" }`,
        ),
      },
    ],
  };
  // Act
  const delivered = parseGenerationResponse(JSON.stringify(input));
  const preview = formatAiOutput(JSON.stringify(input));
  // Assert
  assert.deepEqual(delivered, input.files);
  for (const value of passwords) assert.ok(!preview.includes(value));
  assert.match(preview, /REMOVIDO|Conteúdo sensível omitido/);
});

test("should tell the generator that new application passwords and defaults are allowed", async (t) => {
  // Arrange
  const files = [variables, resources];
  let messages;
  const target = new TerraformGenerator(
    {
      complete: async (input) => {
        messages = input;
        return {
          message: { content: JSON.stringify({ files }) },
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        };
      },
    },
    {
      workspace: (_signal, work) =>
        work({
          schemas: async () => ({}),
          validate: async (input) => ({
            files: input,
            validation: { valid: true },
          }),
        }),
    },
  );
  // Act
  await target.generate(
    {
      architecture,
      summary: "Aplicação",
      assumptions: [],
      files: [],
      report: {},
      commitSha: "a".repeat(40),
    },
    signal(),
    async () => {},
  );
  // Assert
  assert.match(messages[0].content, /pode criar senhas novas/);
  assert.match(messages[0].content, /defaults de variáveis/);
  assert.match(messages[0].content, /sensitive = true/);
  assert.doesNotMatch(
    messages[0].content,
    /Proibidos:[^\n]*senhas literais|Nunca inclua segredos em variáveis default/,
  );
});
