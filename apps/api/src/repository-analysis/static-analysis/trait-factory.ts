import { createHash } from "node:crypto";
import type {
  InfrastructureTrait,
  InfrastructureEvidence,
} from "../contracts.js";
export function makeTrait(
  component: string,
  category: InfrastructureTrait["category"],
  technology: string,
  evidence: InfrastructureEvidence,
  confidence = 1,
  metadata: InfrastructureTrait["metadata"] = {},
  provider: InfrastructureTrait["provider"] = "generic",
): InfrastructureTrait {
  return {
    id: createHash("sha256")
      .update(
        JSON.stringify([component, category, technology, evidence, metadata]),
      )
      .digest("hex")
      .slice(0, 24),
    category,
    technology,
    provider,
    sourceComponent: component,
    usedBy: [component],
    confidence,
    evidence: [evidence],
    metadata,
  };
}
