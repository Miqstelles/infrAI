import type { InfrastructureTrait } from "../contracts.js";
import { uniqueEvidence } from "./trait-deduplicator.js";
const shared = new Set([
  "database",
  "cache",
  "queue",
  "event-bus",
  "object-storage",
  "external-service",
]);
export function mergeSemanticTraits(
  base: InfrastructureTrait[],
  incoming: InfrastructureTrait[],
) {
  const traits = base.map((t) => ({
    ...t,
    usedBy: [...t.usedBy],
    evidence: [...t.evidence],
  }));
  const additions: InfrastructureTrait[] = [],
    aliases = new Map<string, string>();
  for (const t of incoming) {
    const equivalent = traits.find(
      (existing) =>
        existing.category === t.category &&
        existing.technology === t.technology &&
        (!t.provider || existing.provider === t.provider) &&
        (existing.metadata?.resourceKey ?? "unspecified") ===
          (t.metadata?.resourceKey ?? "unspecified") &&
        (shared.has(t.category) ||
          existing.sourceComponent === t.sourceComponent) &&
        existing.metadata?.environmentVariable ===
          t.metadata?.environmentVariable,
    );
    if (equivalent) {
      aliases.set(t.id, equivalent.id);
      equivalent.evidence = uniqueEvidence([
        ...equivalent.evidence,
        ...t.evidence,
      ]);
      equivalent.usedBy = [
        ...new Set([...equivalent.usedBy, t.sourceComponent, ...t.usedBy]),
      ];
      equivalent.confidence = Math.max(equivalent.confidence, t.confidence);
    } else {
      const addition = {
        ...t,
        usedBy: [...new Set([t.sourceComponent, ...t.usedBy])],
      };
      traits.push(addition);
      additions.push(addition);
    }
  }
  return { traits, additions, aliases };
}
