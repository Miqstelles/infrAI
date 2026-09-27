import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DynamicValidator } from "../dist/terraform/dynamic-validator.js";
import { GenerationError } from "../dist/terraform/dynamic-files.js";
import {
  ALLOWED_HCL_FUNCTIONS,
  isAllowedHclFunction,
} from "../dist/terraform/function-policy.js";
import { functionArguments } from "./fixtures/hcl-function-examples.mjs";

const architecture = {
  provider: "aws",
  resources: [
    {
      type: "aws_s3_bucket",
      name: "assets",
      quantity: 1,
      purpose: "Armazenamento de arquivos",
      dependsOn: [],
    },
  ],
};

function filesWithLocals(content) {
  return [
    {
      path: "infra/terraform/variables.tf",
      content: 'variable "aws_region" { type = string }\n',
    },
    {
      path: "infra/terraform/s3.tf",
      content: 'resource "aws_s3_bucket" "assets" {}\n',
    },
    {
      path: "infra/terraform/locals.tf",
      content: `locals {\n${content}\n}\n`,
    },
  ];
}

for (const prefix of ["", "core::"]) {
  test(`should accept documented Terraform built-ins with valid arguments (${prefix || "bare"})`, async () => {
    // Arrange: exercise the real isolated AST parser, without LLM, Terraform or network.
    const target = new DynamicValidator();
    const content = Object.entries(functionArguments)
      .map(([name, args]) => `  value_${name} = ${prefix}${name}(${args})`)
      .join("\n");

    // Act
    const result = await target.policy(
      filesWithLocals(content),
      architecture,
      new AbortController().signal,
    );

    // Assert
    assert.equal(result, undefined);
  });
}

test("should allow core aliases only for approved runtime built-ins", () => {
  // Arrange
  const target = isAllowedHclFunction;
  const constructors = ["list", "set", "map", "object", "tuple", "optional"];
  const builtins = ALLOWED_HCL_FUNCTIONS.filter(
    (name) => !constructors.includes(name),
  );

  // Act
  const aliases = builtins.map((name) => target(`core::${name}`));
  const invalidAliases = [
    ...constructors.map((name) => `core::${name}`),
    "core::core::sha256",
    "core::provider::aws::arn_parse",
    "Core::sha256",
    "provider::sha256",
    "core::",
    "",
  ].map(target);

  // Assert
  assert.deepEqual(
    aliases,
    builtins.map(() => true),
  );
  assert.deepEqual(invalidAliases, Array(constructors.length + 6).fill(false));
});

for (const [name, args, code] of [
  ["file", '"argument-must-not-leak"', "FUNCTION_NOT_ALLOWED"],
  ["core::file", '"argument-must-not-leak"', "FUNCTION_NOT_ALLOWED"],
  ["filesha256", '"argument-must-not-leak"', "FUNCTION_NOT_ALLOWED"],
  ["core::filesha256", '"argument-must-not-leak"', "FUNCTION_NOT_ALLOWED"],
  ["templatestring", "local.template, {}", "FUNCTION_NOT_ALLOWED"],
  ["core::templatestring", "local.template, {}", "FUNCTION_NOT_ALLOWED"],
  ["templatefile", '"argument-must-not-leak", {}', "FUNCTION_NOT_ALLOWED"],
  ["core::not_a_function", "", "FUNCTION_NOT_ALLOWED"],
  ["not_a_function", "", "FUNCTION_NOT_ALLOWED"],
  [
    "provider::aws::arn_parse",
    '"argument-must-not-leak"',
    "PROVIDER_FUNCTION_NOT_ALLOWED",
  ],
]) {
  test(`should still reject ${name} without exposing expression arguments`, async () => {
    // Arrange
    const target = new DynamicValidator();
    const files = filesWithLocals(`  value = ${name}(${args})`);

    // Act / Assert
    await assert.rejects(
      target.policy(files, architecture, new AbortController().signal),
      (error) => {
        assert.ok(error instanceof GenerationError);
        assert.equal(error.code, code);
        assert.ok(error.repairHint.includes(name));
        assert.doesNotMatch(error.repairHint, /argument-must-not-leak/);
        return true;
      },
    );
  });
}
