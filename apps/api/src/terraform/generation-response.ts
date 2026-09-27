import { generatedFilesSchema, GenerationError } from "./dynamic-files.js";

const fileHints: Record<string, string> = {
  DUPLICATE_FILE_PATH: "Cada arquivo deve ter um path único.",
  RESERVED_FILE_PATH:
    "Não gere main.tf, override.tf ou arquivos *_override.tf.",
  VARIABLES_FILE_REQUIRED:
    "Inclua infra/terraform/variables.tf com aws_region.",
  FILES_BYTE_LIMIT:
    "O conteúdo de todos os arquivos deve somar no máximo 200000 bytes UTF-8.",
};

export function parseGenerationResponse(content: string | null) {
  let value: unknown;
  try {
    value = JSON.parse(content ?? "");
  } catch {
    throw new GenerationError(
      "INVALID_GENERATION_JSON",
      'Retorne um objeto JSON válido {"files":[{"path":"infra/terraform/variables.tf","content":"..."}]}, sem Markdown ou texto externo. Escape aspas, barras invertidas e quebras de linha dentro de content.',
    );
  }
  const result = generatedFilesSchema.safeParse(value);
  if (result.success) return result.data.files;

  // Never return Zod messages, unknown property names or input values: they may contain secrets.
  const hints = result.error.issues.slice(0, 8).map((issue) => {
    const index =
      issue.path[0] === "files" && typeof issue.path[1] === "number"
        ? issue.path[1]
        : undefined;
    const field =
      index !== undefined && ["path", "content"].includes(String(issue.path[2]))
        ? String(issue.path[2])
        : undefined;
    const location =
      index === undefined
        ? "files"
        : `files[${index}]${field ? `.${field}` : ""}`;
    if (issue.code === "custom" && Object.hasOwn(fileHints, issue.message))
      return `${location}: ${fileHints[issue.message]}`;
    if (issue.code === "unrecognized_keys")
      return `${location}: use somente files no objeto raiz e path/content em cada arquivo.`;
    if (field === "path")
      return `${location}: use infra/terraform/<nome>.tf; nome de 1 a 61 caracteres, iniciado por letra minúscula, seguido apenas por letras minúsculas, números, _ ou -.`;
    if (field === "content")
      return `${location}: content deve ser uma string HCL de 1 a 60000 caracteres.`;
    return `${location}: files deve ser uma lista de 1 a 24 objetos com path e content obrigatórios.`;
  });
  throw new GenerationError("INVALID_GENERATION_FILES", hints.join("\n"));
}

// Only errors the model can fix justify another paid request. Fail closed on unknown codes.
const repairableCodes = new Set([
  "INVALID_GENERATION_JSON",
  "INVALID_GENERATION_FILES",
  "INVALID_FILES",
  "HCL_PARSE_ERROR",
  "HCL_TOO_LARGE",
  "VALIDATION_FAILED",
  "KNOWN_SECRET_NOT_ALLOWED",
  "PROVIDER_FUNCTION_NOT_ALLOWED",
  "FUNCTION_NOT_ALLOWED",
  "EXECUTION_BLOCK_NOT_ALLOWED",
  "SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED",
  "DUPLICATE_ATTRIBUTE",
  "TOP_LEVEL_BLOCK_NOT_ALLOWED",
  "TOP_LEVEL_ATTRIBUTE_NOT_ALLOWED",
  "SECRET_DEFAULT_NOT_ALLOWED",
  "RESOURCE_NOT_APPROVED_OR_DUPLICATE",
  "RESOURCE_COUNT_NOT_APPROVED",
  "DEPENDENCIES_NOT_APPROVED",
  "APPROVED_RESOURCE_MISSING",
]);

export function canRepairGeneration(error: GenerationError) {
  return repairableCodes.has(error.code.split(":")[0]!);
}
