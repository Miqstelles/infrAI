const FILLER = new Set(
  (
    "quero queria gostaria preciso precisamos vou vamos colocar no na nos nas ar um uma uns umas o a os as " +
    "de do da dos das para pra pro com e em que meu minha meus minhas nosso nossa criar fazer construir montar " +
    "lancar subir desenvolver ter tenho temos ser sera seria algo tipo como por sobre ideia projeto produto " +
    "app aplicativo aplicacao sistema site plataforma web online simples novo nova onde qual seu sua isso este esta " +
    "ele ela eles elas mais muito muita bem so ja tambem entre ate sem cada pessoas usuarios clientes"
  ).split(" "),
);

function normalize(word: string): string {
  return word
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Derives a short kebab-case project name from the idea, like "loja-artesanal".
 * The name is only a label: the full description stays in the project.
 */
export function projectNameFromIdea(idea: string): string {
  const words = idea
    .split(/\s+/)
    .map(normalize)
    .filter((word) => word.length > 1 && !FILLER.has(word));
  const name = words.slice(0, 3).join("-").slice(0, 40).replace(/-+$/, "");
  return name || "nova-ideia";
}
