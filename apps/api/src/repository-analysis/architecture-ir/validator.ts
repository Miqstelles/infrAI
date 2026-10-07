import { architectureIRSchema, type ArchitectureIR } from "../contracts.js";
export function validateArchitectureIR(input: unknown): ArchitectureIR {
  const ir = architectureIRSchema.parse(input);
  const ids = [
    ...ir.components.map((c) => c.id),
    ...ir.resources.map((r) => r.id),
  ];
  if (new Set(ids).size !== ids.length) throw new Error("IR_DUPLICATE_ID");
  if (ir.dependencies.some((d) => !ids.includes(d.from) || !ids.includes(d.to)))
    throw new Error("IR_INVALID_REFERENCE");
  if (
    ir.resources.some((r) =>
      r.usedBy.some((id) => !ir.components.some((c) => c.id === id)),
    )
  )
    throw new Error("IR_INVALID_COMPONENT");
  if (
    ir.behaviors.some((b) =>
      b.usedBy.some((id) => !ir.components.some((c) => c.id === id)),
    )
  )
    throw new Error("IR_INVALID_BEHAVIOR_COMPONENT");
  return ir;
}
