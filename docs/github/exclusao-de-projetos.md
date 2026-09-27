# Exclusão de projetos e liberação do repositório

O botão **Excluir** aparece no dashboard e na página do projeto. A confirmação exige digitar o nome exato. A API usa `DELETE /v1/projects/:id`, autenticado, com UUID validado e restrição ao proprietário.

A exclusão é lógica: preenche `projects.archived_at`, desconecta o repositório e encerra sessões ativas na mesma transação. O histórico permanece no banco, mas não há restauração pela interface. Código, branches, PRs e recursos na nuvem não são apagados. Operações externas já iniciadas podem terminar.

## Aplicação da atualização

Antes de usar, aplicar a migration `20260926120000_release_archived_project_repositories` com `pnpm db:migrate:deploy` no ambiente correto, e publicar API e frontend atualizados. O comando usa `DIRECT_URL` conforme `prisma.config.ts`. Não usar reset.

A migration troca a unicidade global por unicidade apenas das conexões com `disconnected_at IS NULL`. Assim, o vínculo histórico não impede conectar o mesmo repositório em outro projeto. Conexões de projetos já arquivados também são liberadas. O schema representa esse [índice parcial](https://docs.prisma.io/docs/orm/prisma-schema/data-model/indexes) com `partialIndexes` do Prisma 7.10.

O lock do projeto serializa conexão e exclusão: uma conexão concorrente não pode reativar um projeto já excluído. Um repositório continua limitado a um projeto ativo por instalação do GitHub App.

## Validação local

`pnpm --filter @infrai/api test:projects:db` exige `AGENT_TEST_DATABASE_URL=postgresql://postgres:local_test_only@127.0.0.1:55439/infrai_agent_test`, o PostgreSQL descartável descrito em [Integração GLM](../ia/integracao-glm.md), com todas as migrations aplicadas. Usa dados independentes por cenário e não chama o GitHub real. Descartar o container de testes após executar.
