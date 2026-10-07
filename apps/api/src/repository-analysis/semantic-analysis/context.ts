import type { ArchitectureIR, InfrastructureTrait } from "../contracts.js";
export function semanticContext(
  ir: ArchitectureIR,
  traits: InfrastructureTrait[],
  paths: string[],
  maxChars = 60000,
) {
  let entities = 150,
    evidenceCount = 3,
    questions = 40;
  const view = () => ({
    tree: paths.slice(0, entities),
    contextTruncated:
      paths.length > entities ||
      traits.length > entities ||
      ir.components.length > entities ||
      ir.resources.length > entities ||
      ir.unresolvedQuestions.length > questions ||
      ir.behaviors.length > entities ||
      traits.some((t) => t.evidence.length > evidenceCount),
    architectureIR: {
      ...ir,
      behaviors: ir.behaviors.slice(0, entities).map((b) => ({
        ...b,
        usedBy: b.usedBy.slice(0, Math.min(30, entities)),
        evidence: b.evidence.slice(0, evidenceCount),
      })),
      components: ir.components.slice(0, entities).map((c) => ({
        ...c,
        traits: c.traits.slice(0, Math.min(30, entities)),
        evidence: c.evidence.slice(0, evidenceCount),
      })),
      resources: ir.resources.slice(0, entities).map((r) => ({
        ...r,
        usedBy: r.usedBy.slice(0, Math.min(30, entities)),
        evidence: r.evidence.slice(0, evidenceCount),
      })),
      dependencies: ir.dependencies
        .slice(0, entities)
        .map((d) => ({ ...d, evidence: d.evidence.slice(0, evidenceCount) })),
      environmentVariables: ir.environmentVariables.slice(0, entities),
      unresolvedQuestions: ir.unresolvedQuestions.slice(0, questions),
    },
    infrastructureTraits: traits.slice(0, entities).map((t) => ({
      ...t,
      usedBy: t.usedBy.slice(0, Math.min(30, entities)),
      evidence: t.evidence.slice(0, evidenceCount),
    })),
  });
  let payload = view();
  while (JSON.stringify(payload).length > maxChars && entities > 1) {
    entities = Math.max(1, Math.floor(entities / 2));
    evidenceCount = 1;
    questions = Math.max(1, Math.floor(questions / 2));
    payload = view();
  }
  return payload;
}
// Stored reports retain complete evidence. Only the model-facing view is bounded.
export function reportForLlm(report: unknown) {
  if (!report || typeof report !== "object") return report;
  const data = report as {
    architectureIR?: ArchitectureIR;
    infrastructureTraits?: InfrastructureTrait[];
  };
  if (!data.architectureIR || !data.infrastructureTraits) return report;
  return {
    ...report,
    ...semanticContext(data.architectureIR, data.infrastructureTraits, []),
  };
}
export function projectForLlm<T>(project: T): T {
  if (!project || typeof project !== "object") return project;
  const data = project as T & {
    sourceSnapshots?: Array<{ inspectionReport: unknown }>;
  };
  return {
    ...data,
    ...(data.sourceSnapshots
      ? {
          sourceSnapshots: data.sourceSnapshots.map((s) => ({
            ...s,
            inspectionReport: reportForLlm(s.inspectionReport),
          })),
        }
      : {}),
  };
}
