/** Product words mapped to how the reply names them, article included. */
const PRODUCTS: Record<string, string> = {
  app: "um app",
  aplicativo: "um aplicativo",
  aplicacao: "uma aplicação",
  sistema: "um sistema",
  site: "um site",
  plataforma: "uma plataforma",
  saas: "um SaaS",
  software: "um software",
  produto: "um produto",
  api: "uma API",
  backend: "um back-end",
  "back-end": "um back-end",
  frontend: "um front-end",
  "front-end": "um front-end",
  servico: "um serviço",
  ecommerce: "um e-commerce",
  "e-commerce": "um e-commerce",
  "loja virtual": "uma loja virtual",
};
const NOUNS = Object.keys(PRODUCTS).join("|");
// "quero criar meu app" and "ainda não tenho meu app" are still ideas, so a
// creation verb or a denial voids "meu"; so does "em mente" after the noun.
const CREATE =
  "(?:criar|fazer|construir|montar|lancar|desenvolver|programar|ter|abrir|comecar)";
const DENIED = "(?:nao|nem) (?:tenho|temos)";
const OWNED_PRODUCT = new RegExp(
  `\\b(?:(?<!\\b(?:nao|nem) )(?:tenho|temos) (?:um|uma|o|a|meu|minha|nosso|nossa)|(?<!(?:${CREATE}|${DENIED}) (?:o |a )?)(?:meu|minha|nosso|nossa)) (${NOUNS})\\b(?! (?:em mente|na cabeca|pra criar|para criar|pra fazer|para fazer))`,
);
const OWNED_CODE = new RegExp(
  `(?<!\\b${DENIED} (?:o )?)\\b(?:meu|nosso) (?:codigo|repositorio|repo)\\b`,
);
// Each negation only voids the claim it precedes, so "tenho um app, mas não
// tenho repositório" still has an app. Plain "no ar" or "em produção" also
// describe a launch, as in "colocar no ar", and naming code or GitHub is not
// enough either ("um app que integra com GitHub"): the code has to be theirs.
const SIGNALS = [
  OWNED_PRODUCT,
  /\bja (?:existe|esta|fiz|desenvolvi|criei|construi|programei)\b/,
  /(?<!\bnao )\b(?:esta|estamos|rodando|roda) (?:no ar|em producao)\b/,
  // Only the product itself being ready counts, not "o protótipo está pronto".
  new RegExp(`\\b(?:${NOUNS}|codigo|ele|ela) (?:ja )?(?:esta|ta) pront[oa]\\b`),
  /(?<!\b(?:nao|nem) (?:quero|vou|preciso|pretendo|planejo) )\bmigrar\b/,
  OWNED_CODE,
  /(?<!\b(?:nao|nem) )\b(?:tenho|temos) (?:o |um |meu |nosso )?(?:codigo|repositorio|repo)\b/,
  /\b(?:esta|ta|fica|subi|subimos) (?:no|pro|para o) (?:github|gitlab|bitbucket)\b/,
];

export const IDEA_REPLY =
  "Boa ideia. Quer que eu escolha a stack ou prefere definir você mesmo?";
export const NO_CODE_REPLY =
  "Beleza, então começamos pela ideia. Quer que eu escolha a stack ou prefere definir você mesmo?";

function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Whether the first message says the product already exists, as code or live. */
export function mentionsExistingApp(text: string): boolean {
  const value = plain(text);
  return SIGNALS.some((pattern) => pattern.test(value));
}

/**
 * First reply of the home chat. Someone who already has the product is asked
 * about the code before the stack, since the repository can answer that.
 */
export function openingReply(text: string): {
  existing: boolean;
  reply: string;
} {
  if (!mentionsExistingApp(text)) return { existing: false, reply: IDEA_REPLY };
  const noun = OWNED_PRODUCT.exec(plain(text))?.[1];
  const intro = noun
    ? `Legal, então você já tem ${PRODUCTS[noun]}.`
    : "Legal, parece que você já tem algo em andamento.";
  return {
    existing: true,
    reply: `${intro} Já existe código? Se estiver no GitHub, eu leio o repositório e proponho a infra a partir dele.`,
  };
}

/**
 * Reads a typed answer to "is there code?"; anything unclear means no. A
 * denial counts only when it is about the code, so "tenho código, mas estou
 * sem acesso ao GitHub" is a yes.
 */
export function saysHasCode(answer: string): boolean {
  const value = plain(answer);
  const denies =
    /^(?:nao|ainda nao|nada|nenhum)\b/.test(value) ||
    /\b(?:(?:nao|nem) (?:tenho|temos|existe)|(?:sem|nenhum) (?:codigo|repositorio|repo)|so (?:a )?ideia|ainda nao|(?:planejando|pensando em|comecando|vou (?:criar|fazer|comecar|programar|escrever)) (?:o |a )?(?:codigo|app|aplicativo|sistema|projeto))\b/.test(
      value,
    );
  if (denies) return false;
  return /\b(?:sim|tenho|temos|github|repo|repositorio|codigo|claro|isso|ja)\b/.test(
    value,
  );
}

/** How long a scripted reply "types" before showing: 1 to 3 seconds. */
export function typingDelay(reply: string): number {
  return Math.min(3000, Math.max(1000, 500 + reply.length * 15));
}
