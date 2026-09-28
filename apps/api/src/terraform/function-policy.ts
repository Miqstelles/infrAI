// Single source for the prompt and the AST gate. Changes require a security review.
// Permit documented built-ins without filesystem access or dynamic template evaluation.
// Unknown/provider functions remain denied. Terraform validates arity/types.
export const ALLOWED_HCL_FUNCTIONS: readonly string[] = Object.freeze(
  [
    // Numeric, strings, collections.
    "abs ceil floor min max pow log signum parseint",
    "chomp endswith format formatlist indent join lower upper replace split startswith strcontains strrev substr title trim trimprefix trimsuffix trimspace regex regexall",
    "alltrue anytrue chunklist coalesce coalescelist compact concat contains distinct element flatten index keys length lookup matchkeys merge one range reverse setintersection setproduct setsubtract setunion slice sort sum transpose values zipmap",
    // Encoding, deterministic hashes/UUIDs, dates and networks. No file* variants.
    "jsonencode jsondecode yamlencode yamldecode csvdecode base64encode base64decode base64gzip textencodebase64 textdecodebase64 urlencode",
    "md5 sha1 sha256 sha512 base64sha256 base64sha512 uuidv5",
    "formatdate timeadd timecmp",
    // Valid built-ins with unstable results: avoid these for stable resource names.
    "uuid timestamp plantimestamp",
    "cidrhost cidrnetmask cidrsubnet cidrsubnets",
    "can try tostring tonumber tobool tolist tomap toset nonsensitive sensitive issensitive ephemeralasnull",
    // These two operate on path strings without accessing the filesystem.
    "basename dirname",
    // HCL parses variable type constraints as function calls too.
    "list set map object tuple optional",
  ].flatMap((group) => group.split(" ")),
);
const allowed = new Set(ALLOWED_HCL_FUNCTIONS);
const typeConstructors = new Set([
  "list",
  "set",
  "map",
  "object",
  "tuple",
  "optional",
]);

export function isAllowedHclFunction(name: string) {
  // Terraform 1.14 also exposes built-ins under core::. Never normalize other
  // namespaces or HCL's type-constraint constructors into executable functions.
  if (name.startsWith("core::")) {
    const builtin = name.slice("core::".length);
    return allowed.has(builtin) && !typeConstructors.has(builtin);
  }
  return allowed.has(name);
}

function safeFunctionName(name: string) {
  // The identifier only, never its arguments, source expression or file path.
  return name.length <= 160 &&
    /^[a-zA-Z_][a-zA-Z0-9_]*(?:::[a-zA-Z_][a-zA-Z0-9_]*){0,2}$/.test(name)
    ? name
    : "[identificador omitido]";
}
function repairInstructions() {
  return `Use apenas estas funções: ${ALLOWED_HCL_FUNCTIONS.join(", ")}. Reescreva a expressão usando funções permitidas ou uma variável de entrada obrigatória, sem default sensível. Não leia arquivos locais, não use funções de provider e não adicione recursos fora da proposta aprovada. Retorne o conjunto completo de arquivos corrigidos. Argumentos da função omitidos por segurança.`;
}
function specificRepairInstructions(names: readonly string[]) {
  if (!names.some((name) => name === "encode" || name === "core::encode"))
    return "";
  return "encode NÃO existe em Terraform (nem core::encode). Para serializar um objeto/lista como JSON, substitua encode({...}) por jsonencode({...}) e encode([...]) por jsonencode([...]), preservando os argumentos. Políticas IAM e ECS container_definitions exigem JSON. Em outros contextos, escolha explicitamente o formato necessário: jsonencode para JSON, yamlencode para YAML, base64encode apenas para texto Base64. Não troque tudo por Base64 e não repita a chamada encode. ";
}
function encodingOnly(names: readonly string[]) {
  return (
    names.length > 0 &&
    names.every((name) => name === "encode" || name === "core::encode")
  );
}
function completeRepairInstructions(names: readonly string[]) {
  // The system prompt already has the complete allowlist. For this repeated
  // hallucination, keep the repair short and concrete instead of burying it
  // below another long list of unrelated functions.
  return encodingOnly(names)
    ? "Altere cada chamada encode indicada acima para a função Terraform adequada. Em documentos JSON use jsonencode, preservando exatamente o argumento e todos os demais arquivos, recursos e atributos. Não use encode novamente. Retorne o conjunto completo de arquivos corrigidos."
    : repairInstructions();
}
export function functionRepairHint(name: string) {
  return `Função bloqueada: ${safeFunctionName(name)}. ${specificRepairInstructions([name])}${completeRepairInstructions([name])}`;
}

export function functionsRepairHint(
  failures: readonly { name: string; fileIndex: number; line: number }[],
) {
  // Bound diagnostics without ever copying expressions, arguments or paths.
  const selected = failures.slice(0, 32);
  const details = selected.map(({ name, fileIndex, line }) => {
    return `Função bloqueada: ${safeFunctionName(name)}. Localização: files[${fileIndex}], linha ${line}.`;
  });
  const omitted = failures.length - selected.length;
  const names = selected.map(({ name }) => name);
  return `${details.join("\n")}\n${omitted ? `${omitted} outros identificadores omitidos; revise todas as chamadas.\n` : ""}${specificRepairInstructions(names)}Corrija todas as funções listadas nesta resposta, não apenas a primeira. ${completeRepairInstructions(names)}`;
}

/** Only identifiers generated by our diagnostic formatter, never source values. */
export function blockedFunctionNames(hint: string | undefined) {
  return [
    ...(hint ?? "").matchAll(
      /^Função bloqueada: ([a-zA-Z_][a-zA-Z0-9_]*(?:::[a-zA-Z_][a-zA-Z0-9_]*){0,2})\./gm,
    ),
  ]
    .map((match) => match[1]!)
    .filter((name) => name.length <= 160)
    .slice(0, 32);
}

/** Parse only our bounded AST diagnostics; never include filenames or HCL text. */
export function blockedFunctionLocations(hint: string | undefined) {
  const locations: Array<{
    functionName: string;
    fileIndex: number;
    line: number;
  }> = [];
  for (const match of (hint ?? "").matchAll(
    /^Função bloqueada: ([a-zA-Z_][a-zA-Z0-9_]*(?:::[a-zA-Z_][a-zA-Z0-9_]*){0,2})\. Localização: files\[(0|[1-9][0-9]?)\], linha ([1-9][0-9]{0,4})\.$/gm,
  )) {
    const functionName = match[1]!;
    const fileIndex = Number(match[2]);
    const line = Number(match[3]);
    if (functionName.length > 160 || fileIndex >= 24 || line > 60000) continue;
    locations.push({ functionName, fileIndex, line });
    if (locations.length === 32) break;
  }
  return locations;
}
