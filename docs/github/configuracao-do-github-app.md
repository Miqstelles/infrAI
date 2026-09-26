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

O `installation_id` recebido no callback não prova quem instalou o App. A API confere o acesso com o user access token obtido no OAuth e valida um `state` opaco, curto, expirável e de uso único. Somente o hash do `state` é persistido.

## Variáveis locais

Copie as chaves de `.env.example` para `.env`. Converta a chave privada PEM para base64 sem quebras de linha:

```sh
base64 < caminho/para/chave.pem | tr -d '\n'
```

Configure também `API_PUBLIC_URL`, `WEB_APP_URL` e `SUPABASE_URL`. O endpoint `GET /v1/integrations/github/status` informa variáveis ausentes e mostra as URLs finais sem expor secrets.

Nunca grave no banco a chave privada, o client secret, o webhook secret, o código OAuth, user access tokens ou installation tokens. O banco guarda apenas identificadores, permissões observadas, metadados da instalação, hash do estado OAuth e IDs de entrega de webhook.

## Fluxo esperado

1. O usuário autenticado inicia a instalação com um `state` opaco associado ao seu perfil.
2. O GitHub conclui OAuth e instalação; o backend valida o `state` e associa a instalação ao usuário correto.
3. O usuário escolhe repositório e branch dentre os recursos autorizados à instalação.
4. O backend resolve a branch para um commit SHA e analisa um arquivo temporário desse SHA.
5. O infrAI gera os arquivos, cria uma branch `infrai/*` e abre uma pull request.
6. Mudanças de acesso, suspensão, remoção e estado da PR são sincronizados por webhooks cuja assinatura é validada antes do processamento.

Não há commit direto nem merge automático na branch principal. O ZIP continua como fallback.

## Estado atual

A API NestJS já expõe health check, status de configuração, início/callback OAuth, listagem de instalações e repositórios, vínculo do repositório ao projeto e webhook assinado com deduplicação. Snapshot por SHA, análise da base e publicação da pull request continuam como próximas fatias.
