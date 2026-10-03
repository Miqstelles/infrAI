# Configuração do GitHub App

Esta integração permite que o usuário escolha um repositório e receba o Terraform em uma pull request, sem enviar um ZIP e sem entregar um personal access token ao infrAI.

## Registro do App

Crie um GitHub App para cada ambiente do infrAI. Configure:

- **Homepage URL:** a URL pública do frontend;
- **Callback URL:** `https://<api-host>/v1/integrations/github/callback`;
- **Setup URL:** não se aplica quando OAuth durante a instalação está habilitado;
- **Webhook URL:** `https://<api-host>/v1/integrations/github/webhook`;
- **Webhook secret:** um segredo aleatório diferente em cada ambiente;
- **Request user authorization (OAuth) during installation:** habilitado;
- **Repository permissions:** `Metadata: read`, `Contents: read and write` e `Pull requests: read and write`;
- **Subscribe to events:** `Installation`, `Installation repositories` e `Pull request`;
- **Where can this GitHub App be installed?:** somente nesta conta durante o desenvolvimento; amplie quando o produto estiver pronto para usuários externos.

Para o deploy atual, use:

```text
Homepage URL: https://infr-ai-pearl.vercel.app
Callback URL: https://infraiapi-production.up.railway.app/v1/integrations/github/callback
Webhook URL: https://infraiapi-production.up.railway.app/v1/integrations/github/webhook
```

A Homepage URL aponta para o frontend publicado na Vercel. Configure `WEB_APP_URL=https://infr-ai-pearl.vercel.app` no Railway; Callback URL e Webhook URL continuam apontando para a API.

O `installation_id` recebido no callback não prova quem instalou o App. A API confere o acesso com o user access token obtido no OAuth e valida um `state` opaco, curto, expirável e de uso único. Somente o hash do `state` é persistido.

## Variáveis locais

Para gerar uma codebase e criar um repositório na conta conectada, configure também **Administration: read and write** e **Contents: read and write**. Aprovar a alteração de permissões na instalação é necessário. O fluxo e o acesso a novos repositórios selecionados estão documentados em [Codebase com Better-T-Stack](codebase-better-t-stack.md).

Copie as chaves de `.env.example` para `.env`. Converta a chave privada PEM para base64 sem quebras de linha:

```sh
base64 < caminho/para/chave.pem | tr -d '\n'
```

Configure também `API_PUBLIC_URL`, `WEB_APP_URL` e `SUPABASE_URL`. O endpoint `GET /v1/integrations/github/status` informa variáveis ausentes e mostra as URLs finais sem expor secrets.

No frontend, configure as variáveis públicas abaixo. A chave deve ser a
`publishable`/`anon` key do Supabase, nunca a `service_role`:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:3001
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable-key>
```

Enquanto estiver local, inclua `http://localhost:3000/login**` nas URLs de
redirecionamento permitidas do Supabase Auth. Em produção, use
`https://infr-ai-pearl.vercel.app` como Site URL e
`https://infr-ai-pearl.vercel.app/login**` nas URLs de redirecionamento permitidas.
Na Vercel, configure `NEXT_PUBLIC_API_URL=https://infraiapi-production.up.railway.app`.

O `apps/web/next.config.ts` carrega o `.env` da raiz do monorepo durante o
desenvolvimento e o build local. Na Vercel, as variáveis `NEXT_PUBLIC_*`
precisam existir no serviço do frontend antes do build, pois o Next.js as
incorpora ao bundle do navegador.

Nunca grave no banco a chave privada, o client secret, o webhook secret, o código OAuth, user access tokens ou installation tokens. O banco guarda apenas identificadores, permissões observadas, metadados da instalação, hash do estado OAuth e IDs de entrega de webhook.

## Fluxo esperado

1. O usuário entra pelo Supabase Auth e o frontend envia seu access token ao `POST /v1/integrations/github/install`.
2. A API cria um `state` opaco associado ao perfil e devolve uma URL curta de início; essa URL grava o cookie HTTP-only no domínio da API antes de redirecionar ao GitHub.
3. O GitHub conclui OAuth e instalação; o backend valida cookie e `state` e associa a instalação ao usuário correto.
4. O frontend usa o JWT Supabase para listar as instalações e os repositórios autorizados.
5. O usuário escolhe o repositório e a branch dentre os recursos autorizados à instalação.
6. O backend resolve a branch para um commit SHA e analisa um arquivo temporário desse SHA.
7. O infrAI gera os arquivos, cria uma branch `infrai/*` e abre uma pull request.
8. Mudanças de acesso, suspensão, remoção e estado da PR são sincronizados por webhooks cuja assinatura é validada antes do processamento.

Não há commit direto nem merge automático na branch principal. O ZIP continua como fallback.

## Estado atual

O fluxo de [leitura do código, geração Terraform AWS e entrega por PR](../ia/terraform-github.md) está disponível no consultor de projetos de base existente. Atualize a instalação após conceder `Contents: write` e `Pull requests: write`; o usuário precisa aprovar a leitura e, separadamente, os arquivos que serão publicados. Nenhum PR é aberto apenas por uma mensagem na conversa.

### Reinstalação e reconexão

Se o App foi removido e instalado diretamente no GitHub, use **Reconectar GitHub** no infrAI (ou **Já instalei o App · Reconectar**). Esse botão inicia OAuth por `POST /v1/integrations/github/reconnect`, valida cookie e estado e consulta `/user/installations` com o token do usuário. O callback de reconexão não exige `installation_id`.

Depois de validar o acesso, a API salva as instalações atuais disponíveis para esse usuário e marca IDs anteriores da mesma conta GitHub e mesmo proprietário como removidos. Vínculos de projetos aos IDs antigos ficam desconectados e precisam ser selecionados novamente. Instalações vinculadas a outro usuário do infrAI não são transferidas. Nenhum token é persistido e nenhuma migration adicional é necessária.

Um 404 ao emitir o token da instalação retorna `GITHUB_INSTALLATION_UNAVAILABLE`; a tela oferece reconexão sem afirmar que a lista de repositórios está vazia. Um 403 ou erro de rede continua sendo tratado como falha de acesso/consulta.

Validação local sem chamadas reais ao GitHub: `pnpm --filter @infrai/api test:github`.

### Funcionalidades implementadas

A API NestJS já expõe health check, status de configuração, início/callback OAuth, listagem de instalações e repositórios, vínculo do repositório ao projeto e webhook assinado com deduplicação. Snapshot por SHA, análise da base e publicação da pull request continuam como próximas fatias.
