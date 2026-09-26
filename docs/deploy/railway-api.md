# Deploy da API NestJS no Railway

A API é publicada como um serviço persistente construído pelo Dockerfile do monorepo. O PostgreSQL, a autenticação e, futuramente, o storage permanecem no Supabase.

## Configuração do serviço

1. Crie um serviço no Railway a partir do repositório GitHub do infrAI.
2. Mantenha a raiz do repositório como contexto de build. Deixe **Root Directory** vazio ou definido como `/`; não use `apps/api`, pois o build também precisa de `package.json`, `pnpm-lock.yaml` e `prisma/` da raiz.
3. O Railway detectará automaticamente o `Dockerfile` da raiz. Se o serviço estiver configurado manualmente como Railpack, altere o builder para Dockerfile e remova qualquer Build Command personalizado.
4. Em **Networking**, gere um domínio público.
5. Configure o health check como `/v1/health`.

O Railway injeta `PORT` automaticamente. A API usa esse valor antes do `API_PORT` local e escuta em `0.0.0.0`.

## Variáveis

Configure no Railway, sem versionar valores reais:

```dotenv
DATABASE_URL=<URL de runtime do PostgreSQL/Supabase>
DATABASE_POOL_MAX=5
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

## Migrations

Execute migrations com a conexão direta do Supabase antes de publicar uma versão que dependa delas:

```sh
DIRECT_URL="<URL direta do Supabase>" pnpm db:migrate:deploy
```

Não coloque `DIRECT_URL` dentro da imagem. Ela é necessária apenas no ambiente controlado que executa migrations.

## Verificação

Após o deploy:

```sh
curl -fsS https://<dominio-da-api>/v1/health
curl -fsS https://<dominio-da-api>/v1/integrations/github/status
```

O primeiro endpoint deve retornar `status: ok`. Use as URLs retornadas pelo segundo endpoint no callback e no webhook do GitHub App.
