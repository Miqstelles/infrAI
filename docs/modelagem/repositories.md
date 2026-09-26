# Repositories por domínio

A API tem um único repository por domínio do banco. Services e controllers
coordenam operações sem importar clientes Prisma ou executar queries.

| Domínio       | Repository                                      | Dados                                                                                 |
| ------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| Identidade    | `identity/identity.repository.ts`               | Usuários e perfis                                                                     |
| Projetos      | `projects/projects.repository.ts`               | Projetos, perfis de demanda e snapshots                                               |
| Catálogo      | `catalog/catalog.repository.ts`                 | Provedores, serviços e preços                                                         |
| Recomendações | `recommendations/recommendations.repository.ts` | Recomendações, alternativas, itens, tentativas, compartilhamentos, planos e artefatos |
| GitHub        | `github/github.repository.ts`                   | Instalações, OAuth, webhooks, conexões e entregas de repositórios                     |
| Agente        | `agent/agent.repository.ts`                     | Sessões, turnos, chamadas de ferramentas, quotas e leases                             |

Os caminhos são relativos a `apps/api/src`. O `RepositoriesModule` registra e
exporta os seis providers para os módulos consumidores.

## Transações entre domínios

O `AgentRepository` coordena a confirmação numa única transação, mantendo o lock
da sessão, a revalidação de preços, a gravação da proposta e o fechamento da sessão.
As queries de catálogo, projetos e recomendações são delegadas aos respectivos
repositories usando o mesmo cliente transacional, sem abrir transações aninhadas.

A leitura das ferramentas recebe uma fachada com métodos de domínio, nunca um
cliente Prisma. Chamadas externas ao GLM e GitHub permanecem fora das transações.

O cálculo em `agent/cost-calculator.ts` usa `Prisma.Decimal` apenas como tipo
numérico; não abre conexão nem faz queries.

## Seed e testes

O seed e as fixtures usam os mesmos repositories da API através de
`database/maintenance-context.ts`. Não há repositories duplicados para seed,
nem chamadas diretas ao cliente Prisma nesses scripts.

Os métodos `seed*` e `*ForMaintenance` são usados apenas pela manutenção local
e fixtures, não por endpoints HTTP. O seed continua bloqueando bancos fora de
localhost por padrão e preserva a ordem transacional exigida pelos triggers.

A criação e o encerramento do cliente são responsabilidades da infraestrutura:
`database/prisma.service.ts` e `database/maintenance-context.ts`.
Migrations e a configuração do Prisma CLI continuam sendo infraestrutura.
O arquivo antigo de conexão Prisma do frontend foi removido: o web usa a API.

## Verificação

```bash
pnpm check:repositories
pnpm format:check
pnpm --filter @infrai/api typecheck
pnpm --filter @infrai/web typecheck
```

`check:repositories` verifica imports e chamadas via AST nos fontes, testes e seed,
excluindo código gerado e migrations. Rejeita queries de modelos e operações raw/
transacionais fora dos repositories, além de imports de clientes fora das exceções
explícitas de infraestrutura e aritmética decimal. É uma barreira estática para o
padrão atual, não uma sandbox contra código deliberadamente ofuscado.

As suites `test:agent`, `test:github` e `test:agent:db` continuam disponíveis.
Para a última, consulte o procedimento de PostgreSQL isolado em
[Integração GLM](../ia/integracao-glm.md).
