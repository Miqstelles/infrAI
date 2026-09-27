export const MAX_DEPENDENCY_HINT_BYTES = 12000;

/** Only approved addresses may enter diagnostics; never echo arbitrary HCL expressions. */
export function dependencyRepairHint(
  address: string,
  expected: string[],
  actual: string[] | null,
  approved: ReadonlySet<string>,
) {
  const list = (values: string[]) =>
    `${values.slice(0, 6).join(", ") || "nenhuma"}${values.length > 6 ? ` (+${values.length - 6}; lista resumida)` : ""}`;
  const replacement = `depends_on = [${[...expected].sort().join(", ")}]`;
  const instruction = `Recurso: ${address}. Use exatamente ${replacement}. Use referências type.name sem aspas, atributos (.id/.arn), índices ou expressões. Não altere a proposta aprovada.`;
  if (actual === null)
    return `${instruction}\nFormato inválido: depends_on deve ser uma lista literal de referências. A expressão recebida foi omitida por segurança.`;

  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const missing = [...expectedSet]
    .filter((item) => !actualSet.has(item))
    .sort();
  const extra = [...actualSet].filter((item) => !expectedSet.has(item));
  const extraApproved = extra.filter((item) => approved.has(item)).sort();
  const unapproved = extra.filter((item) => !approved.has(item)).length;
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of actual) {
    if (seen.has(item) && approved.has(item)) duplicates.add(item);
    seen.add(item);
  }
  return `${instruction}\nDependências ausentes: ${list(missing)}.\nDependências extras entre recursos conhecidos: ${list(extraApproved)}.\nReferências fora da proposta: ${unapproved} (nomes omitidos).\nReferências conhecidas repetidas: ${list([...duplicates].sort())}.`;
}
