# Filas Redis e workers independentes

A API registra a solicitação e uma outbox na mesma transação PostgreSQL. Após o commit, encaminha somente o ID da entrega para BullMQ. Source, Terraform e Codebase não têm `tick()`, timers de polling nem `SKIP LOCKED` para procurar trabalho. Redis distribui os jobs, renova locks e agenda retries.

O PostgreSQL continua guardando projetos, entradas, arquivos e resultados. O `queueJobId` identifica uma geração específica; reentregas antigas não podem iniciar ou marcar como falha uma geração posterior. As leases no banco servem apenas para impedir uma execução anterior de sobrescrever o resultado após uma reentrega.

## Desenvolvimento

Requisitos: Node >=22.12, pnpm 10.29.3 e Docker.

```sh
pnpm db:local:up
pnpm queue:local:up
pnpm db:migrate:deploy
pnpm build:api
pnpm dev
```

Em outro terminal, inicie o worker usando o `.env` local:

```sh
pnpm dev:worker
```

`dev:worker` observa o build da API. `start:worker` executa o build já pronto; a configuração deve estar no ambiente do processo. A API HTTP nunca inicia consumidores, mesmo quando as flags dos workers estão habilitadas.

## Railway

Use o mesmo repositório e Dockerfile da raiz para dois serviços separados:

| Serviço | Comando de início                | Health check                           |
| ------- | -------------------------------- | -------------------------------------- |
| API     | `node dist/main.js` (CMD padrão) | `/v1/health`                           |
| Worker  | `node dist/worker-main.js`       | Desabilitado: não existe servidor HTTP |

Adicione Redis persistente, próximo da API e dos workers, com `appendonly yes` e `maxmemory-policy noeviction`. Redis é a fila durável, não um cache descartável. Configure na API e em todos os workers:

```dotenv
REDIS_URL=<URL privada do Redis>
QUEUE_PREFIX=infrai-production
GLM_GLOBAL_CONCURRENCY=4
```

Não exponha essas variáveis no frontend. Use um prefixo diferente por ambiente. Todos os serviços do mesmo ambiente devem usar o mesmo Redis, prefixo e limite GLM.

Nos workers:

```dotenv
SOURCE_WORKER_ENABLED=true
TERRAFORM_WORKER_ENABLED=true
CODEBASE_WORKER_ENABLED=true
SOURCE_WORKER_CONCURRENCY=2
TERRAFORM_WORKER_CONCURRENCY=1
CODEBASE_WORKER_CONCURRENCY=1
```

Copie também a configuração de banco, GitHub e GLM necessária aos processors. Terraform dinâmico exige `AGENT_ENABLED=true` e a chave GLM. As flags acima selecionam consumidores exclusivamente no processo worker; não bloqueiam a criação de entregas na API.

É possível criar serviços dedicados habilitando somente uma fila em cada serviço. A concorrência por fila é `réplicas × WORKER_CONCURRENCY`. O semáforo Redis `GLM_GLOBAL_CONCURRENCY` é compartilhado pelo chat da API e todas as filas/réplicas. Comece com os valores acima e dimensione CPU, memória, subprocessos Terraform e conexões ao banco conforme medições.

## Migração

### Produção configurada em 2026-10-07

Projeto Railway: [glistening-truth](https://railway.com/project/b645da62-2ba6-4f2b-bddc-f4ab72f05c3a), ambiente `production`.

- `@infrai/api`: somente produtores, health check `/v1/health`.
- `Redis`: imagem `redis:8.2`, volume `/data`, AOF com `appendfsync everysec`, `noeviction`; limite de 1 vCPU e 1 GB.
- `infrai-worker`: `node dist/worker-main.js`, uma réplica, limite de 2 vCPUs e 2 GB; concorrência 2 em cada fila.
- API e worker compartilham `${{Redis.REDIS_URL}}`, prefixo `infrai-production` e `GLM_GLOBAL_CONCURRENCY=4`.
- Todos os serviços estão em `us-east4-eqdc4a`. PostgreSQL permanece no Supabase.

A migration foi aplicada e relida no banco. Sondagens com IDs de entrega inexistentes verificaram publicação e consumo nas três filas, sem criar projetos ou gerar artefatos. Isso verifica o transporte e o acesso ao banco, não mede a duração de uma geração real pela IA.

Os builds foram enviados pelo Railway CLI a partir do workspace. Para atualizar, envie a mesma versão à API e ao worker; a conexão GitHub existente da API continua apontando para `main`.

### Procedimento para próximos ambientes

1. Drene ou pare os workers antigos de polling. Não mantenha o código antigo consumindo junto com os processors BullMQ.
2. Provisione/configure Redis e as variáveis de ambos os serviços.
3. Aplique `20261006120000_bullmq_workers` pelo fluxo de migrations do projeto.
4. Publique a API e o serviço worker com o novo código.
5. Observe `workers.ready`, `queue.job_received`, `job.started`, `job.completed` e erros de fila/provedor.

A migration cria outbox para inspeções e gerações dinâmicas/codebases pendentes da versão anterior. O worker encaminha os handoffs pendentes na inicialização. Entregas concluídas não são regeneradas.

## Recuperação e retries

Cada entrega tem um ID de mensagem único. Se Redis recebeu o job e a confirmação no banco falhou, repetir o envio reutiliza o mesmo ID. A outbox permanece pendente quando Redis está indisponível; o produtor falha rapidamente na conexão e a API conserva a solicitação durável.

Um job de controle agendado no Redis verifica somente handoffs ainda não encaminhados a cada 30 segundos. Essa verificação de recuperação não é um loop de consumo de entregas no PostgreSQL. No caminho normal, o envio ocorre imediatamente após o commit.

Falhas transitórias de GitHub/provedor/runtime têm até três tentativas com backoff exponencial. Erros de autorização, fonte alterada, contrato inválido e expiração são terminais. Os processors propagam a falha ao BullMQ; não retornam sucesso depois de falhar. Jobs interrompidos por shutdown liberam a tentativa para retry. Reentregas podem repetir chamadas externas: não existe garantia de execução exatamente uma vez.

Jobs concluídos ficam sete dias no Redis e falhos quatorze dias. A outbox mantém o histórico de handoffs no PostgreSQL. Nunca limpe Redis em produção como se fosse somente um cache.

## Runtime Terraform

O Dockerfile prepara o provider oficial AWS 6.0.0 e o lockfile em um mirror imutável da plataforma da imagem. Cada job mantém diretório próprio; `terraform init` usa o mirror local. O schema do provider é reutilizado em memória após a primeira leitura bem-sucedida por processo. Desenvolvimento sem mirror continua usando o init normal.

## Verificação local

Os testes de fila exigem Redis e PostgreSQL descartáveis, com URLs fixas de segurança. Não use banco ou Redis de produção:

```sh
docker run -d --name infrai-bullmq-test-redis -p 127.0.0.1:56379:6379 redis:7-alpine redis-server --appendonly yes --maxmemory-policy noeviction
docker run -d --name infrai-bullmq-test-postgres -e POSTGRES_DB=infrai_agent_test -e POSTGRES_PASSWORD=local_test_only -p 127.0.0.1:55439:5432 -v "$PWD/docker/postgres/init:/docker-entrypoint-initdb.d:ro" postgres:17-alpine
DIRECT_URL=postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test pnpm db:migrate:deploy
pnpm --filter @infrai/api test:jobs
AGENT_TEST_DATABASE_URL=postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test QUEUE_TEST_REDIS_URL=redis://127.0.0.1:56379 pnpm --filter @infrai/api test:jobs:integration
```

Os testes verificam distribuição de dez entregas entre duas réplicas, deduplicação, backoff, recuperação de handoff e limite GLM compartilhado. Para medir ganho de produto, compare espera da fila, tempo de IA, init/schema/validação/reparos, taxa de erro e memória com 1, 5 e 10 entregas completas concorrentes.
