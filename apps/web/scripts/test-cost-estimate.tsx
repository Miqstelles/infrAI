import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { registerHooks } from "node:module";
import React from "react";
import { formatMonthlyCost, type CostEstimate } from "../src/lib/cost-estimate";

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
const { CostEstimatePanel } =
  await import("../src/components/approval/cost-estimate-panel");
const estimate: CostEstimate = {
  source: "INFRACOST",
  cliVersion: "2.18.2",
  status: "PARTIAL",
  currency: "USD",
  terraformHash: "a".repeat(64),
  estimatedAt: "2026-10-27T12:00:00Z",
  awsRegion: "sa-east-1",
  totalMonthlyCost: "10.000000",
  coverage: { estimated: 1, free: 1, unestimated: 1 },
  warnings: ["UNKNOWN_USAGE"],
  errorCode: null,
  resources: [
    {
      address: "aws_instance.web",
      type: "aws_instance",
      status: "ESTIMATED",
      monthlyCost: "10.000000",
      components: [],
    },
    {
      address: "aws_s3_bucket.data",
      type: "aws_s3_bucket",
      status: "UNKNOWN",
      monthlyCost: null,
      components: [],
    },
    {
      address: "aws_iam_role.app",
      type: "aws_iam_role",
      status: "FREE",
      monthlyCost: "0.000000",
      components: [],
    },
  ],
};

test("should show a partial subtotal and distinguish missing prices from free resources", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <CostEstimatePanel estimate={estimate} valid />,
  );
  // Assert
  assert.match(target, /Subtotal mensal estimado/);
  assert.match(target, /10,00/);
  assert.match(target, /Não estimado/);
  assert.match(target, /Sem custo direto/);
  assert.match(target, /consumo não informado/);
  assert.match(target, /sa-east-1/);
});

test("should not show an unavailable estimate as zero cost", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <CostEstimatePanel
      estimate={{ ...estimate, status: "UNAVAILABLE", totalMonthlyCost: null }}
      valid
    />,
  );
  // Assert
  assert.match(target, /estimativa está indisponível/);
  assert.doesNotMatch(target, /0,00|\/mês/);
});

test("should not offer price lookups for Terraform accepted with validation errors", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <CostEstimatePanel
      estimate={null}
      valid={false}
      onEstimate={async () => {}}
    />,
  );
  // Assert
  assert.match(target, /corrigir e validar/);
  assert.doesNotMatch(target, /<button|Região AWS para estimar/);
});

test("should offer region updates without altering the delivered Terraform", () => {
  // Arrange / Act
  const target = renderToStaticMarkup(
    <CostEstimatePanel estimate={estimate} valid onEstimate={async () => {}} />,
  );
  // Assert
  assert.match(target, /Atualizar estimativa/);
  assert.match(target, /os arquivos não são alterados/);
  assert.match(target, /aria-label="Região AWS para estimar"/);
});

test("should preserve sub-cent precision and show unknown separately from explicit zero", () => {
  // Arrange / Act / Assert
  assert.equal(formatMonthlyCost(null), "Não estimado");
  assert.match(formatMonthlyCost("0.000001"), /0,000001/);
  assert.match(formatMonthlyCost("0"), /0,00/);
});
