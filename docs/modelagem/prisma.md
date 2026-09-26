# Prisma no infrAI

O Prisma ORM é o adaptador de persistência PostgreSQL do infrAI. O schema foi derivado do diagrama de classes e da seção de mapeamento objeto-relacional, preservando os nomes físicos em `snake_case` definidos na documentação.

## Versões e organização

- Prisma ORM e Prisma Client `7.10.0`, versão estável compatível com Node.js 20;
- PostgreSQL/Supabase como datasource;
- schema Prisma dividido por módulo em `prisma/*.prisma`;
- migrations versionadas em `prisma/migrations`;
- Clients gerados em `prisma/generated/client` para o seed, `apps/web/src/generated/prisma` para o frontend e `apps/api/src/generated/prisma` para a API, todos não versionados;
- serviços de conexão separados em `apps/web/src/infrastructure/database/prisma.ts` e `apps/api/src/database/prisma.service.ts`.

```text
prisma/
├── schema.prisma
├── identity.prisma
├── projects.prisma
├── catalog.prisma
├── recommendations.prisma
├── integrations.prisma
├── seed.ts
└── migrations/
```

## Configuração local

1. Instale as dependências:

   ```bash
   pnpm install
   ```

2. Copie `.env.example` para `.env`. Os valores padrão apontam para o PostgreSQL local em `127.0.0.1:5432`.

3. Inicie o PostgreSQL local:

   ```bash
   pnpm db:local:up
   ```

   O Compose mantém os dados no volume `infrai_postgres_data` e cria a estrutura mínima de `auth.users` e `auth.uid()` exigida pelas migrations. `pnpm db:local:down` para o ambiente sem apagar esse volume.

4. Valide e gere o Client:

   ```bash
   pnpm db:validate
   pnpm db:generate
   ```

5. Aplique as migrations e carregue os provedores iniciais:

   ```bash
   pnpm db:migrate:deploy
   pnpm db:seed
   ```

O seed é idempotente e cria um conjunto completo para demonstração do frontend: dois usuários, três projetos, três perfis, catálogo dos três provedores, preços, recomendações concluída/falha/processando, alternativas, itens, compartilhamento, tentativas técnicas, snapshots por ZIP e GitHub, plano de infraestrutura, geração concluída, artefato ZIP, instalação GitHub, conexões de repositório e entrega por pull request. Todos os preços e identificadores externos são fictícios. Os metadados do artefato não apontam para um arquivo real e a instalação não contém token.

Por segurança, esse seed é bloqueado fora de `localhost`. Para utilizá-lo em uma base remota descartável de desenvolvimento, é necessário definir explicitamente `ALLOW_DEMO_SEED=true`; nunca use essa opção em produção.

## Primeiro deploy no Supabase

Um projeto Supabase novo já possui objetos no schema `auth`, por isso não é um banco vazio para o Prisma Migrate. Antes do primeiro deploy, configure `DIRECT_URL` com a conexão direta administrativa e registre somente o baseline externo:

```bash
pnpm db:baseline:supabase
pnpm db:migrate:deploy
pnpm db:migrate:status
```

O baseline `00000000000000_supabase_auth_baseline` não cria nem altera objetos. Ele representa apenas os objetos já mantidos pelo Supabase Auth. As migrations seguintes continuam sendo executadas normalmente e criam todas as tabelas do infrAI. Execute o comando de baseline uma única vez por banco Supabase novo; nunca marque as cinco migrations da aplicação como aplicadas sem que seus objetos existam.

## Comandos

| Comando                                  | Finalidade                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm db:format`                         | Formatar todos os arquivos do schema.                                               |
| `pnpm db:validate`                       | Validar relações, tipos e configuração.                                             |
| `pnpm db:generate`                       | Gerar o Prisma Client tipado.                                                       |
| `pnpm db:migrate --name nome_da_mudanca` | Criar e aplicar migration de desenvolvimento.                                       |
| `pnpm db:baseline:supabase`              | Registrar uma única vez o schema externo do Supabase Auth antes do primeiro deploy. |
| `pnpm db:migrate:deploy`                 | Aplicar migrations existentes em CI/produção.                                       |
| `pnpm db:migrate:status`                 | Consultar o estado das migrations.                                                  |
| `pnpm db:seed`                           | Executar o seed idempotente.                                                        |
| `pnpm db:studio`                         | Abrir o Prisma Studio.                                                              |
| `pnpm db:local:up`                       | Iniciar e aguardar o PostgreSQL local.                                              |
| `pnpm db:local:down`                     | Parar o ambiente local sem apagar o volume.                                         |
| `pnpm db:local:logs`                     | Acompanhar os logs do PostgreSQL local.                                             |
| `pnpm typecheck`                         | Gerar o Client e verificar o TypeScript.                                            |

## Supabase Auth

`auth.users` pertence ao Supabase e está declarado como tabela externa no `prisma.config.ts`. O Prisma conhece apenas seu `id`, suficiente para criar a relação `profiles.id → auth.users.id`, mas não pode criar, alterar ou excluir a tabela de autenticação.

A migration instala o trigger `on_auth_user_created`, que cria o perfil público a partir de um novo usuário autenticado. Localmente, o script `docker/postgres/init/001-supabase-auth-shim.sql` fornece a emulação necessária; em produção serão usados os objetos reais do Supabase Auth.

## Integridade adicional

Além das chaves e relações do Prisma Schema, a migration inicial implementa regras no PostgreSQL:

- perfil de demanda e preço de referência não podem ser atualizados;
- valores monetários não podem ser negativos;
- moeda deve usar três letras maiúsculas;
- fim da vigência deve ser posterior ao início;
- o preço aplicado deve pertencer ao mesmo serviço do item;
- uma recomendação concluída precisa ter alternativa e cada alternativa precisa ter item;
- recomendações concluídas, suas alternativas e seus itens não podem mais ser alterados ou removidos;
- snapshot de código só pode pertencer a projeto com origem `EXISTING_CODEBASE`, e sua identidade é imutável;
- plano de infraestrutura pertence a exatamente uma alternativa e é imutável;
- geração greenfield não aceita snapshot; geração de base existente exige snapshot do mesmo projeto;
- geração concluída exige relatório de validação e artefato correspondente;
- hashes SHA-256, tamanhos positivos e expirações futuras são validados no banco;
- conexão de repositório exige uma Instalação GitHub ativa do mesmo proprietário do projeto;
- snapshot GitHub exige conexão ativa do mesmo projeto, ref e commit SHA;
- entrega em repositório deve pertencer ao mesmo projeto da geração;
- estados de instalação e pull request validam seus timestamps e campos obrigatórios;
- estado OAuth armazena somente SHA-256, expira em dez minutos e só pode ser consumido uma vez;
- IDs de entrega de webhook são únicos e o ciclo de processamento exige estado, timestamp e erro sanitizado coerentes;
- tokens armazenados são somente hashes;
- RLS isola os dados pelo proprietário do projeto;
- catálogo ativo pode ser lido, mas sua manutenção fica restrita ao backend com privilégio administrativo.

A validação estrutural de uma recomendação concluída é uma constraint diferida. Assim, recomendação, alternativas e itens podem ser inseridos dentro da mesma transação e são verificados no `COMMIT`; as demais constraints são verificadas no momento de cada operação.

## RLS e Prisma

As políticas RLS protegem acessos feitos pelas APIs de dados do Supabase com JWT. Uma conexão Prisma configurada com usuário `BYPASSRLS` não recebe automaticamente o contexto de `auth.uid()` e ignora essas políticas. Por isso, os casos de uso do backend continuam obrigados a validar propriedade antes de executar os repositórios, conforme a arquitetura do projeto.

Em produção, migrations devem usar uma credencial administrativa separada. A aplicação deve usar uma credencial com o menor privilégio possível e um pool pequeno; o valor inicial recomendado para execução serverless está em `DATABASE_POOL_MAX=1`.

## Evolução do schema

- nunca altere uma migration que já tenha sido aplicada;
- altere primeiro os arquivos `.prisma` e gere uma migration nomeada;
- revise manualmente SQL destrutivo antes de aplicar;
- use a sequência expandir, migrar e contrair para mudanças incompatíveis;
- preços novos criam registros novos; registros históricos não são atualizados;
- execute `db:validate`, `typecheck` e testes de integração antes do deploy.
