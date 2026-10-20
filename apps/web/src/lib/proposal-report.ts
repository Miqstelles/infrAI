import { formatDate } from "./format";
import type { Proposal } from "./proposal";

function cell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/** Markdown summary of an approved proposal, for download or clipboard. */
export function proposalReport(
  project: string,
  proposal: Proposal,
  approved: boolean,
): string {
  const lines = [
    `# ${project} · proposta infrAI`,
    "",
    `${approved ? "Aprovada" : "Gerada"} em ${formatDate(new Date())}.`,
    "",
  ];
  if (proposal.summary) lines.push(proposal.summary, "");
  if (proposal.stack.length)
    lines.push(`**Stack:** ${proposal.stack.join(", ")}`, "");
  lines.push(
    "## Recursos",
    "",
    "| Recurso | Serviço | Configuração |",
    "| --- | --- | --- |",
    ...proposal.items.map(
      (item) =>
        `| ${cell(item.label)} | ${cell(item.address ? `${item.service} (${item.address})` : item.service)} | ${cell(item.config)} |`,
    ),
    "",
  );
  if (proposal.assumptions.length)
    lines.push(
      "## Premissas",
      "",
      ...proposal.assumptions.map((item) => `- ${item}`),
      "",
    );
  lines.push("> Nada foi provisionado na sua conta.", "");
  return lines.join("\n");
}
