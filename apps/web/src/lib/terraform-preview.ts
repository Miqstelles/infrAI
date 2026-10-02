import { formatAmount, formatDate } from "./format";
import type { Proposal } from "./proposal";

export type CodeLine = {
  n: number;
  text: string;
  tone: "comment" | "key" | "str" | "fg";
};

const KEYWORDS =
  /^(resource|module|provider|terraform|variable|output|data|locals)\b/;

export function highlight(lines: string[]): CodeLine[] {
  return lines.map((text, index) => {
    const trimmed = text.trimStart();
    const tone =
      trimmed.startsWith("#") || trimmed.startsWith("//")
        ? "comment"
        : KEYWORDS.test(text)
          ? "key"
          : text.includes('"')
            ? "str"
            : "fg";
    return { n: index + 1, text: text || " ", tone };
  });
}

function wrapComment(text: string, indent: string, width = 64): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && `${current} ${word}`.length > width) {
      lines.push(`${indent}# ${current}`);
      current = word;
    } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(`${indent}# ${current}`);
  return lines.slice(0, 3);
}

/**
 * Readable preview derived from the proposal. It is not the generated
 * artifact: the final files are produced and validated after approval.
 */
export function terraformPreview(
  project: string,
  proposal: Proposal,
  date = new Date(),
): string[] {
  const lines = [
    `# infrAI · ${project} · prévia de ${formatDate(date)}`,
    "# Prévia da proposta. Os arquivos finais são gerados e validados após a aprovação.",
    "# Nada é aplicado automaticamente na sua conta.",
    "terraform {",
    "  required_providers {",
    '    aws = { source = "hashicorp/aws", version = "~> 5.0" }',
    "  }",
    "}",
    "",
  ];
  if (proposal.region) {
    lines.push('provider "aws" {', `  region = "${proposal.region}"`, "}");
  } else {
    lines.push(
      'variable "region" {',
      "  type    = string",
      '  default = "us-east-1"',
      "}",
      "",
      'provider "aws" {',
      "  region = var.region",
      "}",
    );
  }

  const resources = proposal.items.filter((item) => item.address);
  const services = proposal.items.filter((item) => !item.address);

  for (const item of resources) {
    const [type, name] = item.address!.split(".");
    lines.push("", `resource "${type}" "${name}" {`);
    if (item.purpose) lines.push(...wrapComment(item.purpose, "  "));
    if (item.quantity > 1) lines.push(`  count = ${item.quantity}`);
    if (item.dependsOn?.length)
      lines.push(`  depends_on = [${item.dependsOn.join(", ")}]`);
    lines.push("}");
  }

  if (services.length) {
    lines.push(
      "",
      "# Serviços da proposta. A geração final define cada recurso Terraform.",
    );
    for (const item of services) {
      lines.push(
        `# ${item.label} · ${item.service}${item.cost !== null ? ` · US$ ${formatAmount(item.cost)}/mês` : ""}`,
      );
    }
  }
  return lines;
}
