# Consultor de infraestrutura — integração GLM

## Escopo implementado

Um agente por sessão e projeto, autenticado via Supabase, na API NestJS. O modelo consulta contexto e catálogo, simula custos e propõe um perfil com itens de arquitetura. A confirmação é uma ação separada do usuário, fora das ferramentas do modelo. Não executa código do repositório nem provisiona infraestrutura. A seção separada de [Terraform e GitHub](terraform-github.md) permite autorizar leitura limitada, gerar e validar templates AWS e abrir PR após revisão explícita. ZIP continua fora deste fluxo.

## Contrato e segurança

- `GET/POST /v1/projects`: listar/criar projetos do usuário; `GET /v1/projects/:id`: detalhe privado.
- `GET /v1/agent/status`: disponibilidade; não retorna segredos.
- `POST /v1/agent/projects/:projectId/sessions`: criar conversa.
- `GET /v1/agent/projects/:projectId/sessions`: retomar conversas.
- `GET /v1/agent/sessions/:id`: histórico e proposta sanitizados.
- `POST /v1/agent/sessions/:id/messages`: `{ message, requestId }`; idempotência por sessão.
- `POST /v1/agent/sessions/:id/confirm`: `{ draftId }`; salva perfil e recomendação atomicamente, uma vez.

Ferramentas v1: `consultar_projeto` (contexto do projeto vinculado), `buscar_catalogo` (serviços ativos com preços USD vigentes e cobrança mensal suportada), `simular_custo` (Decimal), `propor_plano` (rascunho validado, não grava perfil/recomendação), `encerrar_consulta` (retorna ao formulário). Nenhuma ferramenta aceita identidade ou projeto arbitrário. Escritas de trajetória são técnicas; confirmação é necessária para escritas de domínio.

No protótipo, o consultor não aplica cotas diárias, orçamento de tokens ou tetos de chamadas ao modelo, ferramentas, buscas de catálogo e correções por turno. O envio de mensagem não tem deadline automático na API nem no frontend; outras requisições mantêm 60 segundos. Tokens reportados pelo provedor continuam registrados. Um lease de 90 segundos, renovado a cada 30 segundos, impede concorrência sem limitar a duração da conversa. Requests repetidos não provocam nova execução. Transações SQL continuam com timeout operacional.

O agente reutiliza resultados de chamadas idênticas sem encerrar a consulta por repetição. Continua até uma resposta final, proposta validada, cancelamento ou falha externa. Depois de validar uma proposta, pede uma resposta final sem ferramentas; se o modelo ainda solicitar ferramentas, preserva a proposta e retorna uma orientação determinística para revisão. A busca inicial deve ser ampla; o filtro `query` atual pesquisa apenas o nome do serviço.

### Correção de argumentos de ferramentas

Entradas inválidas produzidas pelo modelo retornam `TOOL_INPUT_INVALID` ao próprio modelo, com até 12 diagnósticos de campo/regra, sem valores recebidos ou mensagens brutas de drivers/Zod. Não há teto de correções durante a consulta. Rejeições são registradas, não são cacheadas e nunca criam rascunho. Todos os resultados de um lote recuperável são respondidos antes da próxima chamada ao modelo.

Novas chamadas de `propor_arquitetura_sem_custo` usam exatamente o schema anunciado ao GLM, incluindo `resources` obrigatório. Duplicatas, dependências ausentes/cíclicas e limites de quantidade continuam rejeitados, agora com regras específicas. Propostas antigas sem `resources` continuam legíveis pelo contrato de compatibilidade, mas não são aceitas como novas propostas da ferramenta.

Falhas de banco/infraestrutura (`TOOL_UNAVAILABLE`) e bloqueios de acesso ou ferramentas não permitidas (`TOOL_REJECTED`) não entram nesse ciclo de correção. Nenhuma tentativa confirma proposta, gera Terraform ou abre PR automaticamente. Validações de schema, escopo, tamanho e segurança continuam aplicadas; remover cotas não autoriza recursos inválidos nem altera as políticas operacionais dos workers de indexação e Terraform.

O consumo `usage.prompt_tokens + usage.completion_tokens` é telemetria, não condição de bloqueio. O consultor não envia `max_tokens`; limites de contexto e saída do provedor continuam existindo. Não há teto monetário interno: uma conversa ou ciclo de correções pode gerar consumo elevado. O botão **Interromper consulta** cancela a requisição; desconectar ou sair da página também propaga cancelamento à API. A sessão é liberada e a conversa pode ser atualizada. Falha na renovação do lease interrompe o processamento para impedir gravações por uma execução que perdeu a posse da sessão.

GLM-5.3 usa raciocínio obrigatório; o adapter envia `reasoning_effort=low` por padrão para os modelos 5.2/5.3, preservando o raciocínio transitório entre ferramentas. Omitir esse parâmetro usava o padrão `max` do provedor. A profundidade pode ser ajustada, sem desativar o raciocínio. [Contrato oficial](https://docs.z.ai/api-reference/llm/chat-completion).

Mensagens são dados não confiáveis. Redação defensiva de segredos não garante detectar todos os dados sensíveis: a interface orienta não enviá-los. Não persistir raciocínio interno do modelo nem respostas brutas de erro. Guardas de propriedade são obrigatórias mesmo quando o usuário do banco contorna RLS. Tabelas do agente têm RLS e não concedem escrita direta ao navegador.

## Configuração (somente backend)

```dotenv
AGENT_ENABLED=true
GLM_API_KEY=configure-no-Railway-ou-env-local
GLM_MODEL=glm-5.3-flash
GLM_REASONING_EFFORT=low
```

Endpoint fixo de inferência: `https://api.z.ai/api/paas/v4/chat/completions`. Não usar endpoint Coding Plan. Sem flag/chave, o agente fica indisponível sem impedir a inicialização da API. Nunca usar `NEXT_PUBLIC_` para a chave.

`AGENT_SESSION_TOKEN_BUDGET`, `AGENT_DAILY_TOKEN_BUDGET`, `AGENT_TURN_TOKEN_BUDGET`, `AGENT_MAX_OUTPUT_TOKENS` e `AGENT_TIMEOUT_MS` foram removidas e são ignoradas se ainda estiverem configuradas. Não é necessário zerar contadores, esperar o dia seguinte ou aplicar migration para remover as cotas. A tabela `agent_daily_usage` e o campo legado `reservedTokens` foram preservados para compatibilidade e histórico, mas não são incrementados nem usados como condição de acesso. Limites e saldo do próprio provedor GLM continuam externos à aplicação.

`GLM_REASONING_EFFORT` aceita `low`, `high` ou `max`. Para aplicar a remoção, publicar a API no Railway e atualizar/reiniciar o frontend; não há migration nova nem flag adicional. A conversa continua em uma requisição HTTP síncrona: timeouts da hospedagem/proxy/rede ainda podem encerrá-la, mesmo sem deadline interno.

Aplicar a migration com `pnpm db:migrate:deploy`, gerar clientes com `pnpm db:generate`, fazer redeploy da API e reiniciar o web. Não aplicar seed de demonstração em produção. Preços do catálogo/seed não representam cotação atual automaticamente: revisar fontes e vigências antes de uso real. A simulação indica a data-base e não inclui impostos/descontos/tráfego não modelado.

## Critérios de verificação

Testar adapter com fetch simulado (auth, 429, cancelamento, resposta inválida), schema estrito, autorização, preços inválidos/mistos/vencidos, chamadas acima dos antigos tetos, renovação/perda do lease e confirmação idempotente. Medir posteriormente os 25 cenários do documento de análise usando conta de homologação. Esta implementação não equivale a benchmark aprovado ou provisionamento funcionando.

Referências: [Chat Completion](https://docs.z.ai/api-reference/llm/chat-completion), [Function Calling](https://docs.z.ai/guides/capabilities/function-calling), [GLM-5.3-Flash](https://docs.z.ai/guides/vlm/glm-5.3-flash).

## Testes locais sem consumir GLM

`pnpm --filter @infrai/api test:agent` executa os testes com provedor simulado. A suíte de persistência recusa qualquer URL diferente da base descartável abaixo. Não usa `.env` para escolher o banco de teste.

```sh
docker run --rm -d --name infrai-agent-test \
  -e POSTGRES_PASSWORD=local_test_only -e POSTGRES_DB=infrai_agent_test \
  -p 127.0.0.1:55439:5432 \
  -v "$PWD/docker/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:17-alpine
docker exec infrai-agent-test pg_isready -U postgres -d infrai_agent_test
DIRECT_URL=postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test pnpm db:migrate:deploy
AGENT_TEST_DATABASE_URL=postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test pnpm --filter @infrai/api test:agent:db
docker stop infrai-agent-test
```

Esperar `pg_isready` indicar disponibilidade antes das migrations. O container não tem volume de dados persistente e é removido ao parar. A suíte usa usuários/projetos únicos por teste, mantém triggers e constraints reais e testa double-click, idempotência, isolamento e ausência de cotas acumuladas; somente a LLM é simulada.

### Diferenças explícitas em relação à proposta acadêmica

- `agent_turns` guarda o par de mensagens e metadados do turno; `agent_tool_calls` guarda as chamadas. Isso substitui a tabela genérica de mensagens da proposta nesta primeira implementação.
- Há cinco ferramentas de conversa implementadas, não todas as nove enumeradas no PDF. O contexto inclui dados declarados e, após autorização explícita, trechos da inspeção GitHub. A geração Terraform/PR é um fluxo separado com confirmação humana; não há execução em background nem comparação automática de múltiplas arquiteturas.
- As cotas diárias, por sessão e por turno propostas no planejamento não são aplicadas. Não há teto monetário interno. Monitorar tarifas e uso faturado na conta do provedor antes de disponibilizar o protótipo publicamente.
- Não há rotina automática de expurgo nesta versão. Definir retenção e implementar limpeza auditada antes de abrir o serviço ao público.
- Os testes automatizados não substituem a avaliação dos 25 cenários, revisão humana e homologação com o GLM real.
