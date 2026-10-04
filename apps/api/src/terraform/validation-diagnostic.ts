import { basename } from "node:path";
import type { ArtifactFile } from "./aws-template.js";

type TerraformDiagnostic = {
  summary?: unknown;
  detail?: unknown;
  range?: { filename?: unknown; start?: { line?: unknown } };
};

const summaries = new Set([
  "Unsupported argument",
  "Unsupported block type",
  "Unsupported attribute",
  "Missing required argument",
  "Missing required resource",
  "Missing resource instance key",
  "Unexpected resource instance key",
  "Invalid index",
  "Invalid function argument",
  "Call to unknown function",
  "Invalid value for input variable",
  "Invalid resource type",
  "Invalid combination of arguments",
  "Conflicting configuration arguments",
  "Reference to undeclared input variable",
  "Reference to undeclared local value",
  "Reference to undeclared resource",
  "Duplicate variable declaration",
  "Duplicate resource",
  "Duplicate output definition",
  "Inconsistent conditional result types",
  "Incorrect attribute value type",
  "Invalid expression",
]);

/** Diagnostics refer to source positions; Terraform snippets and values stay private. */
export function validationRepairHint(
  diagnostics: TerraformDiagnostic[],
  files: ArtifactFile[],
  schemaIdentifiers: ReadonlySet<string>,
) {
  return diagnostics
    .slice(0, 8)
    .map((diagnostic) => {
      const filename = diagnostic.range?.filename;
      const fileIndex =
        typeof filename === "string"
          ? files.findIndex((file) => basename(file.path) === filename)
          : -1;
      const line = diagnostic.range?.start?.line;
      const location =
        fileIndex >= 0 &&
        typeof line === "number" &&
        Number.isInteger(line) &&
        line > 0
          ? `files[${fileIndex}], linha ${line}: `
          : "";
      // Terraform details can echo arbitrary unquoted values, not just strings.
      // Extract only names independently present in the trusted provider schema.
      const summary =
        typeof diagnostic.summary === "string" &&
        summaries.has(diagnostic.summary)
          ? diagnostic.summary
          : "Erro de validação Terraform";
      const detail =
        typeof diagnostic.detail === "string" ? diagnostic.detail : "";
      const names = [
        ...new Set(
          [...detail.matchAll(/"([a-z][a-z0-9_]{0,100})"/g)]
            .map((match) => match[1]!)
            .filter((name) => schemaIdentifiers.has(name)),
        ),
      ].slice(0, 6);
      const fields = names.length
        ? `. Campos do schema mencionados: ${names.join(", ")}`
        : "";
      const instruction =
        summary === "Missing resource instance key"
          ? ". Ao referenciar um recurso com count, use o índice da instância aprovado."
          : "";
      return `${location}${summary}${fields}${instruction}`;
    })
    .join("\n");
}

export function providerSchemaIdentifiers(value: unknown): Set<string> {
  const identifiers = new Set<string>();
  const object = (item: unknown): Record<string, unknown> | undefined =>
    item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : undefined;
  const visitAttributes = (attributes: unknown) => {
    for (const [name, descriptor] of Object.entries(object(attributes) ?? {})) {
      identifiers.add(name);
      const nested = object(object(descriptor)?.nested_type);
      if (nested) visitAttributes(nested.attributes);
    }
  };
  const visitBlock = (block: Record<string, unknown>) => {
    visitAttributes(block.attributes);
    for (const [name, descriptor] of Object.entries(
      object(block.block_types) ?? {},
    )) {
      identifiers.add(name);
      const nested = object(object(descriptor)?.block);
      if (nested) visitBlock(nested);
    }
  };
  const schema = object(value);
  if (!schema) return identifiers;
  const block = object(schema.block);
  if (block) visitBlock(block);
  else
    for (const descriptor of Object.values(schema)) {
      const resourceBlock = object(object(descriptor)?.block);
      if (resourceBlock) visitBlock(resourceBlock);
    }
  return identifiers;
}
