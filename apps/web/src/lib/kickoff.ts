/**
 * First messages the interface sends to the consultant on behalf of the user.
 * They are hidden in the chat because the user never typed them.
 */
const IDEA_PREFIX = "Analise a ideia descrita no contexto do projeto";
const CODE_PREFIX = "Analise os arquivos inspecionados deste repositório";

export function ideaKickoffMessage(stackLine: string): string {
  return [
    `${IDEA_PREFIX} e proponha uma arquitetura AWS para revisão.`,
    `Stack: ${stackLine}.`,
    "Para as camadas marcadas como “IA decide”, escolha a tecnologia e justifique.",
    "Registre as escolhas da codebase em codebaseStack na proposta, usando as opções compatíveis com Better-T-Stack. Respeite as tecnologias já escolhidas pelo usuário. Inclua backend, banco, ORM e autenticação apenas quando necessários; para uma landing page ou SPA estática sem esses componentes, use none nas respectivas camadas.",
    "Quando carga ou orçamento não estiverem informados, assuma valores razoáveis para um lançamento e liste-os nas premissas.",
    "Consulte o catálogo e proponha o plano com custo. Se faltarem preços, use propor_arquitetura_sem_custo.",
    "Antes de propor, confirme que o contexto descreve uma ideia concreta: o que o produto faz e qual problema resolve. Se não houver uma ideia ou o usuário disser que ainda não sabe o que criar, faça perguntas sobre objetivo, público e funcionalidade principal. Nesse caso, não consulte catálogo nem proponha arquitetura, stack ou codebase. Com uma ideia definida, apresente a primeira proposta sem exigir detalhes técnicos. Não provisione recursos.",
  ].join(" ");
}

export function codeKickoffMessage(): string {
  return [
    `${CODE_PREFIX}, cite as evidências e proponha uma arquitetura AWS para revisão.`,
    "Quando carga ou orçamento não puderem ser inferidos do código, assuma valores razoáveis e liste-os nas premissas.",
    "Mantenha integrações externas existentes nas premissas. Se faltarem preços no catálogo, use propor_arquitetura_sem_custo.",
    "Apresente a primeira proposta antes de fazer perguntas. Não gere pull request nem provisione recursos.",
  ].join(" ");
}

export function isKickoffMessage(message: string): boolean {
  return message.startsWith(IDEA_PREFIX) || message.startsWith(CODE_PREFIX);
}

export const SUGGESTIONS = [
  {
    key: "cheaper",
    label: "Deixar mais barato",
    text: "Dá para deixar mais barato? O tráfego no começo vai ser baixo.",
  },
  {
    key: "staging",
    label: "Adicionar staging",
    text: "Quero um ambiente de staging para testar antes de publicar.",
  },
  {
    key: "backup",
    label: "Backup diário do banco",
    text: "Adicione backup diário do banco de dados.",
  },
] as const;
