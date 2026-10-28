/**
 * First messages the interface sends to the consultant on behalf of the user.
 * They are hidden in the chat because the user never typed them.
 */
const IDEA_PREFIX = "Analise a ideia descrita no contexto do projeto";
const CODE_PREFIX = "Analise os arquivos inspecionados deste repositório";

export function ideaKickoffMessage(stackLine: string): string {
  return [
    `${IDEA_PREFIX} e inicie o levantamento antes de propor a arquitetura AWS.`,
    `Stack: ${stackLine}.`,
    "Para as camadas marcadas como “IA decide”, escolha a tecnologia e justifique.",
    "Registre as escolhas da codebase em codebaseStack na proposta, usando as opções compatíveis com Better-T-Stack. Respeite as tecnologias já escolhidas pelo usuário. Inclua backend, banco, ORM e autenticação apenas quando necessários; para uma landing page ou SPA estática sem esses componentes, use none nas respectivas camadas.",
    "Se faltarem informações essenciais sobre uso ou carga, pergunte ao usuário em vez de assumir. Faça uma pergunta por vez e aguarde a resposta.",
    "Depois de esclarecer os requisitos com o usuário, use propor_arquitetura_sem_custo para propor a arquitetura técnica. Não consulte o catálogo legado nem invente preços. A estimativa de custos é calculada pelo Infracost após a geração do Terraform e aparece na entrega.",
    "Antes de propor, confirme que o contexto descreve uma ideia concreta: o que o produto faz e qual problema resolve. Se não houver uma ideia ou o usuário disser que ainda não sabe o que criar, faça perguntas sobre objetivo, público e funcionalidade principal. Nesse caso, não consulte catálogo nem proponha arquitetura, stack ou codebase. Com uma ideia definida, esclareça os requisitos que faltarem com perguntar_ao_usuario, uma pergunta por vez, antes de propor a infraestrutura. Não provisione recursos.",
  ].join(" ");
}

export function codeKickoffMessage(): string {
  return [
    `${CODE_PREFIX}, cite as evidências e inicie o levantamento antes de propor a arquitetura AWS.`,
    "Pergunte sobre decisões essenciais que não puderem ser inferidas do código. Use perguntar_ao_usuario para uma única pergunta e aguarde o próximo turno. Não gere arquitetura enquanto houver perguntas essenciais pendentes.",
    "Mantenha integrações externas existentes nas premissas. Depois de receber as respostas necessárias, use propor_arquitetura_sem_custo. Não consulte o catálogo legado nem invente preços. A estimativa de custos é calculada pelo Infracost após a geração do Terraform e aparece na entrega.",
    "Responda às dúvidas com o usuário antes de propor. Não apresente uma arquitetura e perguntas pendentes no mesmo turno. Não gere pull request nem provisione recursos.",
  ].join(" ");
}

export function isKickoffMessage(message: string): boolean {
  return message.startsWith(IDEA_PREFIX) || message.startsWith(CODE_PREFIX);
}

export const SUGGESTIONS = [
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
