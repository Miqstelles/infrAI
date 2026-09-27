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

Limites técnicos por execução: 8 execuções de ferramentas, até 2 buscas de catálogo e 5 chamadas ao modelo (incluindo a finalização), com 120 segundos por turno por padrão. O navegador espera 150 segundos somente no envio da mensagem; outras requisições mantêm 60 segundos. Não há cota diária de tokens, limite diário de conversas ou orçamento acumulado por sessão. Tokens efetivamente reportados são registrados em cada turno. Um lease por sessão impede concorrência; requests repetidos não provocam nova execução. O deadline cancela fetch; consultas SQL possuem timeout local nas transações do agente.

O agente reutiliza resultados de chamadas idênticas e remove ferramentas de consulta já esgotadas. Ao atingir o limite de passos, detectar repetição, validar uma proposta ou entrar nos últimos 30 segundos, tenta uma resposta final sem oferecer ferramentas. Essa finalização continua sujeita ao prazo e ao orçamento: não há retry ilimitado nem garantia de resposta se o provedor estiver indisponível. A busca inicial deve ser ampla; o filtro `query` atual pesquisa apenas o nome do serviço.

### Correção de argumentos de ferramentas

Entradas inválidas produzidas pelo modelo retornam `TOOL_INPUT_INVALID` ao próprio modelo, com até 12 diagnósticos de campo/regra, sem valores recebidos ou mensagens brutas de drivers/Zod. O agente permite até duas correções após a primeira rejeição, dentro dos mesmos limites de ferramentas, chamadas, tokens e prazo do turno. Rejeições contam como tentativas, não são cacheadas e nunca criam rascunho. Todos os resultados de um lote recuperável são respondidos antes da próxima chamada ao modelo.

Novas chamadas de `propor_arquitetura_sem_custo` usam exatamente o schema anunciado ao GLM, incluindo `resources` obrigatório. Duplicatas, dependências ausentes/cíclicas e limites de quantidade continuam rejeitados, agora com regras específicas. Propostas antigas sem `resources` continuam legíveis pelo contrato de compatibilidade, mas não são aceitas como novas propostas da ferramenta.

Se o modelo não corrigir, a resposta explica os campos inválidos em vez de sugerir reduzir a pergunta. Falhas de banco/infraestrutura (`TOOL_UNAVAILABLE`) e bloqueios de acesso ou ferramentas não permitidas (`TOOL_REJECTED`) não entram nesse ciclo de correção. Nenhuma tentativa confirma proposta, gera Terraform ou abre PR automaticamente. A correção exige redeploy apenas da API, sem migration.

Dentro do turno, chamadas concluídas são contabilizadas pelo `usage.prompt_tokens + usage.completion_tokens` reportado pelo provedor. A estimativa conservadora em bytes do contexto mais o máximo de saída é reservada apenas para a próxima chamada; ela não se acumula como se fosse consumo real. O orçamento reinicia em cada turno, sem reserva de cota no banco. Se uma proposta já validada não deixa espaço para a chamada final de redação, a API retorna uma mensagem determinística e preserva o rascunho para revisão, sem nova chamada, confirmação automática ou provisionamento. Sem proposta validada, o limite continua encerrando o turno com `budget_exhausted` e uma explicação específica. Erros de ferramenta, timeout e limite de passos são condições separadas.

GLM-5.3 usa raciocínio obrigatório; o adapter envia `reasoning_effort=low` por padrão para os modelos 5.2/5.3, preservando o raciocínio transitório entre ferramentas. Omitir esse parâmetro usava o padrão `max` do provedor. A profundidade pode ser ajustada, sem desativar o raciocínio. [Contrato oficial](https://docs.z.ai/api-reference/llm/chat-completion).

Mensagens são dados não confiáveis. Redação defensiva de segredos não garante detectar todos os dados sensíveis: a interface orienta não enviá-los. Não persistir raciocínio interno do modelo nem respostas brutas de erro. Guardas de propriedade são obrigatórias mesmo quando o usuário do banco contorna RLS. Tabelas do agente têm RLS e não concedem escrita direta ao navegador.

## Configuração (somente backend)

```dotenv
AGENT_ENABLED=true
GLM_API_KEY=configure-no-Railway-ou-env-local
GLM_MODEL=glm-5.3-flash
AGENT_MAX_OUTPUT_TOKENS=2048
AGENT_TIMEOUT_MS=120000
GLM_REASONING_EFFORT=low
AGENT_TURN_TOKEN_BUDGET=60000
```

Endpoint fixo de inferência: `https://api.z.ai/api/paas/v4/chat/completions`. Não usar endpoint Coding Plan. Sem flag/chave, o agente fica indisponível sem impedir a inicialização da API. Nunca usar `NEXT_PUBLIC_` para a chave.

`AGENT_SESSION_TOKEN_BUDGET` e `AGENT_DAILY_TOKEN_BUDGET` foram removidas e são ignoradas se ainda estiverem configuradas. Basta publicar a API atualizada; não é necessário zerar contadores, esperar o dia seguinte ou aplicar migration para remover as cotas. A tabela `agent_daily_usage` e o campo legado `reservedTokens` foram preservados para compatibilidade e histórico, mas não são incrementados nem usados como condição de acesso. Limites e saldo do próprio provedor GLM continuam externos à aplicação.

`AGENT_TIMEOUT_MS` aceita 60000–120000; `GLM_REASONING_EFFORT` aceita `low`, `high` ou `max`. Os novos padrões não exigem variáveis adicionais. Para aplicar a correção de limites, publicar a API no Railway e atualizar o frontend; não há migration nova. Os prazos acima substituem o limite inicial de 45 segundos do documento de planejamento.

Aplicar a migration com `pnpm db:migrate:deploy`, gerar clientes com `pnpm db:generate`, fazer redeploy da API e reiniciar o web. Não aplicar seed de demonstração em produção. Preços do catálogo/seed não representam cotação atual automaticamente: revisar fontes e vigências antes de uso real. A simulação indica a data-base e não inclui impostos/descontos/tráfego não modelado.

## Critérios de verificação

Testar adapter com fetch simulado (auth, 429, timeout, resposta inválida), schema estrito, autorização, preços inválidos/mistos/vencidos, limite de ferramentas e confirmação idempotente. Medir posteriormente os 25 cenários do documento de análise usando conta de homologação. Esta implementação não equivale a benchmark aprovado ou provisionamento funcionando.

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
- As cotas diárias e por sessão propostas no planejamento não são aplicadas. Os limites técnicos de cada turno não representam um teto monetário garantido. Validar tarifas e uso faturado na conta do provedor.
- Não há rotina automática de expurgo nesta versão. Definir retenção e implementar limpeza auditada antes de abrir o serviço ao público.
- Os testes automatizados não substituem a avaliação dos 25 cenários, revisão humana e homologação com o GLM real.
