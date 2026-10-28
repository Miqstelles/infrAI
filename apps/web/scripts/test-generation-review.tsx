import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { registerHooks } from "node:module";
import React from "react";
import {
  generationError,
  generationCorrection,
} from "../src/lib/terraform-messages";

// Ignore CSS only for markup assertions; layout is checked by the Next build.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".module.css"))
      return {
        format: "module",
        source: "export default {}",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});
const { RepairChoice, ValidationIssues } =
  await import("../src/components/approval/repair-choice");
const { TerraformView } =
  await import("../src/components/approval/terraform-view");

test("should offer regeneration instead of the retired password/default restriction", () => {
  // Arrange / Act
  const target = generationError("SECRET_DEFAULT_NOT_ALLOWED");
  // Assert
  assert.match(target, /senhas novas e valores padrão agora são permitidos/);
  assert.equal(generationCorrection("SECRET_DEFAULT_NOT_ALLOWED"), null);
  assert.doesNotMatch(target, /apenas na configuração do ambiente/);
});
const repair = {
  files: [
    {
      path: "infra/terraform/app.tf",
      content: 'resource "aws_s3_bucket" "app" {}',
    },
  ],
  contentHash: "a".repeat(64),
  attempts: 2,
  firstFailureAt: new Date().toISOString(),
  canContinue: true,
  diagnostics: [
    { rule: "UNSUPPORTED_ARGUMENT", path: "infra/terraform/app.tf", line: 4 },
  ],
};

test("should hide continuation before the server permits it", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <RepairChoice
      repair={{ ...repair, canContinue: false }}
      busy={false}
      onContinue={() => {}}
    />,
  );
  // Assert
  assert.equal(target, "");
});

test("should offer explicit continuation with errors and reviewable source files", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <RepairChoice repair={repair} busy={false} onContinue={() => {}} />,
  );
  // Assert
  assert.match(target, /Prosseguir com erros/);
  assert.match(target, /Argumento não suportado/);
  assert.match(target, /não validados/);
  assert.match(target, /app\.tf:4/);
  assert.match(target, /aws_s3_bucket/);
  assert.doesNotMatch(target, /disabled=""/);
});

test("should disable repeated confirmation while the reviewed files are being finalized", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <RepairChoice repair={repair} busy onContinue={() => {}} />,
  );
  // Assert
  assert.match(target, /disabled=""/);
  assert.match(target, /Preparando arquivos/);
});

test("should escape diagnostic text instead of interpreting HTML", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <ValidationIssues issues={[{ rule: "<script>alert(1)</script>" }]} />,
  );
  // Assert
  assert.match(target, /&lt;script&gt;/);
  assert.doesNotMatch(target, /<script>/);
});

test("should retain the validation warning while reviewing released Terraform files", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <TerraformView files={repair.files} previewLines={[]} acceptedWithErrors />,
  );
  // Assert
  assert.match(target, /Terraform com erros pendentes/);
  assert.match(target, /sem concluir a validação/);
  assert.match(target, /aws_s3_bucket/);
});
