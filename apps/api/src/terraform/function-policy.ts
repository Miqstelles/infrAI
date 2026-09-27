// Single source for the prompt and the AST gate. Changes require a security review.
// Preserve the existing allowlist; an unknown function is never implicitly permitted.
export const ALLOWED_HCL_FUNCTIONS: readonly string[] = Object.freeze(
  `abs ceil floor min max pow log signum parseint chomp format formatlist indent join lower upper replace split strrev substr title trim trimprefix trimsuffix trimspace coalesce coalescelist compact concat contains distinct element flatten index keys length lookup matchkeys merge one range reverse setintersection setproduct setsubtract setunion slice sort sum tolist tomap toset transpose values zipmap alltrue anytrue jsonencode jsondecode base64encode base64decode urlencode cidrhost cidrnetmask cidrsubnet cidrsubnets can try tostring tonumber tobool nonsensitive sensitive regex regexall list set map object tuple optional`.split(
    " ",
  ),
);
const allowed = new Set(ALLOWED_HCL_FUNCTIONS);

export function isAllowedHclFunction(name: string) {
  return allowed.has(name);
}

export function functionRepairHint(name: string) {
  // The identifier only, never its arguments, source expression or file path.
  const safeName =
    name.length <= 160 &&
    /^[a-zA-Z_][a-zA-Z0-9_]*(?:::[a-zA-Z_][a-zA-Z0-9_]*){0,2}$/.test(name)
      ? name
      : "[identificador omitido]";
  return `Função bloqueada: ${safeName}. Use apenas estas funções: ${ALLOWED_HCL_FUNCTIONS.join(", ")}. Reescreva a expressão usando funções permitidas ou uma variável de entrada obrigatória, sem default sensível. Não leia arquivos locais, não use funções de provider e não adicione recursos fora da proposta aprovada. Retorne o conjunto completo de arquivos corrigidos. Argumentos da função omitidos por segurança.`;
}
