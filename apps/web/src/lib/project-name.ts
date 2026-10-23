export const PROJECT_NAME_QUESTION = "Qual nome você quer dar ao projeto?";
export const PROJECT_NAME_MAX_LENGTH = 120;

/** A project label is chosen by the user, preserving spelling and punctuation. */
export function requireProjectName(value: string): string {
  const name = value.trim();
  if (!name || name.length > PROJECT_NAME_MAX_LENGTH)
    throw new Error("Informe um nome para o projeto com até 120 caracteres.");
  return name;
}
