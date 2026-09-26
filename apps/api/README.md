# infrAI API

API NestJS do infrAI. Ela concentra autenticação, autorização, integrações externas, persistência e processamentos que não pertencem ao runtime do frontend.

## Desenvolvimento

Na raiz do repositório:

```sh
pnpm db:local:up
pnpm db:migrate:deploy
pnpm dev:api
```

A API inicia por padrão em `http://localhost:3001`.

## Rotas iniciais

- `GET /v1/health` — health check público;
- `GET /v1/integrations/github/status` — configuração e URLs esperadas;
- `POST /v1/integrations/github/install` — cria uma sessão curta de instalação, exige JWT Supabase;
- `POST /v1/integrations/github/reconnect` — inicia OAuth para sincronizar instalações existentes, inclusive reinstalações feitas diretamente no GitHub; exige JWT Supabase;
- `GET /v1/integrations/github/install/start` — grava o cookie de estado e redireciona ao GitHub;
- `GET /v1/integrations/github/callback` — conclui OAuth, persiste a instalação e devolve o controle ao frontend;
- `GET /v1/integrations/github/installations` — lista instalações do usuário;
- `GET /v1/integrations/github/installations/:id/repositories` — lista repositórios acessíveis;
- `POST /v1/integrations/github/projects/:projectId/repository` — vincula repositório ao projeto;
- `POST /v1/integrations/github/webhook` — recebe eventos assinados e deduplicados.

## Deploy

O deploy precisa fornecer `DATABASE_URL`, `API_PUBLIC_URL`, `WEB_APP_URL`, `SUPABASE_URL` e as variáveis `GITHUB_*` descritas no `.env.example`. `API_PUBLIC_URL` e `WEB_APP_URL` devem usar HTTPS no ambiente publicado.

Para o Railway, use a raiz do repositório como contexto de build. O `Dockerfile` da raiz é detectado automaticamente e gera o Prisma Client antes de compilar a API. Deixe os campos **Build Command** e **Start Command** vazios para que o Railway use o build e o `CMD` definidos na imagem. A API aceita o `PORT` injetado pela plataforma e deriva `API_PUBLIC_URL` de `RAILWAY_PUBLIC_DOMAIN` quando a variável explícita não for informada. Configure o health check como `/v1/health`.

O procedimento completo está em [Deploy da API no Railway](../../docs/deploy/railway-api.md).

Depois do deploy, consulte `/v1/integrations/github/status` e copie exatamente `callbackUrl` e `webhookUrl` para o cadastro do GitHub App.
