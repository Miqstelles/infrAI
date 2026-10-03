const STAGES: Record<string, string> = {
  QUEUED: "Na fila de geração",
  CONTEXT: "Preparando o contexto do commit",
  SCHEMA: "Consultando o schema do provider AWS",
  GENERATING: "A IA está escrevendo os arquivos",
  REPAIRING: "A IA está corrigindo erros de validação",
  VALIDATING: "Rodando terraform fmt e validate",
};

export function generationStage(stage?: string | null): string {
  return STAGES[stage ?? ""] ?? "Gerando o Terraform";
}

const ERRORS: Record<string, string> = {
  PROVIDER_RATE_LIMIT:
    "O provedor de IA atingiu o limite de requisições. Aguarde um pouco e gere de novo.",
  PROVIDER_AUTH: "A chave do provedor de IA precisa ser revisada na API.",
  PROVIDER_UNAVAILABLE:
    "O serviço de IA está indisponível. Aguarde e gere o Terraform de novo.",
  INVALID_GENERATION_JSON:
    "A IA não devolveu a resposta no formato esperado. Gere de novo; a proposta não precisa mudar.",
  INVALID_GENERATION_FILES:
    "A IA devolveu arquivos incompletos ou fora do formato permitido. Gere de novo. Se persistir, informe o código INVALID_GENERATION_FILES.",
  INVALID_RESPONSE:
    "O serviço de IA enviou uma resposta que a API não conseguiu ler. Gere de novo.",
  INCOMPLETE_RESPONSE:
    "A resposta da IA foi interrompida antes de concluir os arquivos. Gere de novo; se persistir, peça uma proposta menor.",
  GENERATION_BUDGET_EXHAUSTED:
    "A geração atingiu o limite de contexto da IA. Peça ao consultor uma proposta menor e gere de novo.",
  GENERATION_PROGRESS_FAILED:
    "A API não conseguiu salvar o progresso. Confira a conexão com o banco e tente de novo.",
  VALIDATION_RUNTIME_FAILED:
    "Houve uma falha interna ao validar os arquivos. Confira os logs da API antes de tentar de novo.",
  VALIDATION_FAILED:
    "O Terraform encontrou erros que a IA não conseguiu corrigir. Gere de novo; se persistir, peça uma revisão da arquitetura.",
  DEPENDENCIES_NOT_APPROVED:
    "As dependências geradas não batem com a proposta aprovada. Gere de novo; se persistir, peça ao consultor para revisar as dependências.",
  SOURCE_CHANGED:
    "A leitura do repositório mudou ou expirou. Indexe o repositório de novo.",
  CONNECTION_CHANGED:
    "A conexão com o GitHub mudou. Indexe o repositório de novo.",
  UNKNOWN_AWS_RESOURCE:
    "A proposta tem um recurso que o provider AWS não reconhece. Peça uma proposta corrigida.",
  ARCHITECTURE_TOO_LARGE:
    "A arquitetura passou do limite de contexto. Peça uma proposta menor.",
  HCL_PARSER_UNAVAILABLE: "O validador HCL não está configurado na API.",
  TERRAFORM_RUNTIME_UNAVAILABLE:
    "Não foi possível preparar o Terraform ou o provider na API. Confira o binário e o acesso ao registry.",
  TERRAFORM_UNAVAILABLE:
    "Não foi possível rodar a validação do Terraform. Confira o ambiente da API.",
  GENERATION_EXPIRED: "O prazo da geração expirou. Gere de novo.",
  ARCHITECTURE_CHANGED:
    "A arquitetura aprovada mudou. Revise a proposta e gere o pacote novamente.",
  PROJECT_UNAVAILABLE:
    "O projeto ou a conexão com o GitHub não estão disponíveis. Confira o projeto e reconecte o GitHub.",
};

export function generationError(code?: string | null): string {
  return (
    ERRORS[code ?? ""] ??
    `Não foi possível concluir a geração. Tente de novo; se persistir, informe o código ${code ?? "GENERATION_FAILED"}.`
  );
}
