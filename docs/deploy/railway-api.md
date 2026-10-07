# Deploy da API NestJS no Railway

A API é publicada como um serviço persistente construído pelo Dockerfile do monorepo. O PostgreSQL, a autenticação e, futuramente, o storage permanecem no Supabase.

## Configuração do serviço

1. Crie um serviço no Railway a partir do repositório GitHub do infrAI.
2. Mantenha a raiz do repositório como contexto de build. Deixe **Root Directory** vazio ou definido como `/`; não use `apps/api`, pois o build também precisa de `package.json`, `pnpm-lock.yaml` e `prisma/` da raiz.
3. O Railway detectará automaticamente o `Dockerfile` da raiz. Se o serviço estiver configurado manualmente como Railpack, altere o builder para Dockerfile.
4. Em **Build**, deixe **Build Command** vazio.
5. Em **Deploy**, deixe **Start Command** vazio. Um comando salvo pelo detector de monorepo, como `pnpm --filter @infrai/api start`, sobrescreve o `CMD` da imagem e falha porque o runtime final executa Node diretamente, sem pnpm.
6. Em **Networking**, gere um domínio público.
7. Configure o health check como `/v1/health`.

O Railway injeta `PORT` automaticamente. A API usa esse valor antes do `API_PORT` local e escuta em `0.0.0.0`.

## Workers e filas

A API apenas produz jobs. Publique também um serviço de workers com `node dist/worker-main.js` e Redis persistente. Siga [o guia de BullMQ](./bullmq-workers.md) para variáveis, concorrência, recuperação e ordem de migração.

## Variáveis

Configure no Railway, sem versionar valores reais:

```dotenv
DATABASE_URL=<URL de runtime do PostgreSQL/Supabase>
DATABASE_POOL_MAX=5
REDIS_URL=<URL privada do Redis>
QUEUE_PREFIX=infrai-production
GLM_GLOBAL_CONCURRENCY=4
WEB_APP_URL=https://<dominio-do-frontend>
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_JWT_AUDIENCE=authenticated

GITHUB_APP_ID=<id>
GITHUB_APP_SLUG=<slug>
GITHUB_APP_PRIVATE_KEY_BASE64=<pem-em-base64>
GITHUB_WEBHOOK_SECRET=<segredo>
GITHUB_CLIENT_ID=<client-id>
GITHUB_CLIENT_SECRET=<client-secret>
GITHUB_API_VERSION=2026-03-10
```

Depois que o domínio público for gerado, a API deriva `API_PUBLIC_URL` de `RAILWAY_PUBLIC_DOMAIN`. `API_PUBLIC_URL` ainda pode ser informado explicitamente para usar um domínio próprio.

Para o deploy atual da API, use:

```dotenv
API_PUBLIC_URL=https://infraiapi-production.up.railway.app
WEB_APP_URL=https://infr-ai-pearl.vercel.app
SUPABASE_URL=https://mgxasjuiqrpqoqunerul.supabase.co
```

O `WEB_APP_URL` configura a origem permitida pelo CORS e os retornos da integração GitHub. Use o domínio do frontend, sem barra final. O domínio público do Railway não leva `:8080`; essa é apenas a porta interna para a qual o edge encaminha as requisições.

O frontend está publicado na Vercel em `https://infr-ai-pearl.vercel.app`. No Supabase, em **Authentication → URL Configuration**, configure a **Site URL** com esse endereço e permita `https://infr-ai-pearl.vercel.app/login**` em **Redirect URLs**, incluindo os parâmetros de confirmação e recuperação de senha.

O cadastro exige confirmação de e-mail. Configure um SMTP próprio em **Authentication → Emails → SMTP Settings** para atender usuários externos: o envio padrão do Supabase é limitado a dois e-mails por hora e a endereços da equipe do projeto. Veja a [documentação do Supabase](https://supabase.com/docs/guides/auth/auth-smtp).

Não use uma URL com `127.0.0.1` ou `localhost` em `DATABASE_URL` no Railway. Para runtime, prefira a URL do pooler do Supabase; mantenha a conexão direta administrativa somente em `DIRECT_URL` para migrations.

## Migrations

No primeiro deploy em um projeto Supabase novo, registre o baseline do schema externo de autenticação e depois aplique todas as migrations do infrAI:

```sh
pnpm db:baseline:supabase
pnpm db:migrate:deploy
pnpm db:migrate:status
```

Esses comandos leem `DIRECT_URL`, que deve apontar para a conexão direta administrativa do Supabase. O baseline é executado somente uma vez por banco novo; nos deploys seguintes execute apenas `pnpm db:migrate:deploy`. Não coloque `DIRECT_URL` dentro da imagem. Ela é necessária apenas no ambiente controlado que executa migrations.

## Verificação

Após o deploy:

```sh
curl -fsS https://<dominio-da-api>/v1/health
curl -fsS https://<dominio-da-api>/v1/integrations/github/status
```

O primeiro endpoint deve retornar `status: ok`. Use as URLs retornadas pelo segundo endpoint no callback e no webhook do GitHub App.
