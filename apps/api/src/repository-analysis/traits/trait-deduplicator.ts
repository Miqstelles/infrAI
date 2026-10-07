import { createHash } from "node:crypto";
import type {
  InfrastructureTrait,
  InfrastructureEvidence,
} from "../contracts.js";
export function uniqueEvidence(values: InfrastructureEvidence[]) {
  return [...new Map(values.map((e) => [JSON.stringify(e), e])).values()];
}
const resourceGroup = (t: InfrastructureTrait) =>
  JSON.stringify([t.category, t.technology, t.provider]);
export function deduplicateTraits(input: InfrastructureTrait[]) {
  const traits = input.map((t) => ({ ...t, evidence: [...t.evidence] }));
  const groups = new Map<string, InfrastructureTrait>();
  const shareable = new Set([
    "database",
    "cache",
    "queue",
    "event-bus",
    "object-storage",
    "external-service",
  ]);
  const identities = new Map<string, Set<string>>();
  const concreteByComponent = new Map<string, InfrastructureTrait[]>();
  for (const t of traits) {
    const group = resourceGroup(t),
      values = identities.get(group) ?? new Set<string>();
    if (t.metadata?.resourceKey) {
      values.add(t.metadata.resourceKey);
      const key = JSON.stringify([group, t.sourceComponent]);
      concreteByComponent.set(key, [
        ...(concreteByComponent.get(key) ?? []),
        t,
      ]);
    }
    identities.set(group, values);
  }
  const omitted = new Set<InfrastructureTrait>();
  for (const t of traits) {
    if (
      shareable.has(t.category) &&
      (identities.get(resourceGroup(t))?.size ?? 0) > 1 &&
      !t.metadata?.resourceKey
    ) {
      const concrete =
        concreteByComponent.get(
          JSON.stringify([resourceGroup(t), t.sourceComponent]),
        ) ?? [];
      if (concrete.length) {
        // An SDK import is supporting evidence, not an additional resource.
        for (const use of concrete)
          use.evidence = uniqueEvidence([...use.evidence, ...t.evidence]);
        omitted.add(t);
      }
    }
  }
  for (const trait of traits) {
    if (omitted.has(trait)) continue;
    const keys = [...(identities.get(resourceGroup(trait)) ?? [])];
    const identity =
      trait.metadata?.resourceKey ??
      (keys.length === 1 ? keys[0]! : "unspecified");
    const key = JSON.stringify([
      trait.category,
      trait.technology,
      trait.provider,
      shareable.has(trait.category) ? identity : trait.sourceComponent,
      trait.metadata?.environmentVariable ?? "",
      trait.metadata?.port ?? "",
    ]);
    const existing = groups.get(key);
    if (!existing)
      groups.set(key, {
        ...trait,
        id: createHash("sha256").update(key).digest("hex").slice(0, 24),
        usedBy: [...new Set([trait.sourceComponent, ...trait.usedBy])],
        metadata: {
          ...trait.metadata,
          ...(identity !== "unspecified" && shareable.has(trait.category)
            ? { resourceKey: identity }
            : {}),
          roles: trait.metadata?.role ? [trait.metadata.role] : [],
        },
      });
    else {
      existing.usedBy = [
        ...new Set([
          ...existing.usedBy,
          trait.sourceComponent,
          ...trait.usedBy,
        ]),
      ].sort();
      existing.evidence = uniqueEvidence([
        ...existing.evidence,
        ...trait.evidence,
      ]);
      existing.confidence = Math.max(existing.confidence, trait.confidence);
      existing.metadata = {
        ...existing.metadata,
        roles: [
          ...new Set([
            ...(existing.metadata?.roles ?? []),
            ...(trait.metadata?.role ? [trait.metadata.role] : []),
          ]),
        ],
      };
    }
  }
  return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id));
}
