# Edição do diagrama

Na aba Diagrama, **Editar diagrama** abre a biblioteca lateral com os ícones dos serviços AWS. Um clique no serviço adiciona um bloco com identificador e descrição iniciais. A busca filtra a biblioteca. Os blocos podem ser arrastados ou movidos com as setas do teclado; Shift aumenta o passo.

Para conectar dois blocos, clique no ponto de saída do primeiro e depois no destino, ou arraste da saída até a entrada. A conexão nasce como requisição e pode ter seu tipo e descrição ajustados pela seleção da seta ou pela lista Conexões. Esc cancela uma conexão em andamento. As propriedades opcionais do bloco permitem ajustar descrição, instâncias e identificador, ou excluir o recurso.

**Salvar diagrama** persiste recursos, conexões e posições na API. **Cancelar** descarta o que ainda não foi salvo. As posições da Visão geral e de Todos os recursos são independentes. Reorganizar esta visão remove as posições manuais apenas da visão atual.

As ligações descrevem fluxos da aplicação; não criam dependências de Terraform. Ao conectar um componente com várias réplicas, o editor pede a escolha da instância em Todos os recursos. Renomear recursos preserva suas referências; excluir um recurso ou reduzir réplicas remove as conexões que deixam de existir.

Mudanças somente de posição preservam a aprovação e os artefatos existentes. Mudanças de recursos ou conexões ficam em um novo rascunho para aprovação; quando a versão anterior já estava aprovada, uma nova sessão de revisão é criada e a recomendação anterior é preservada. Cotações antigas não são reutilizadas para uma arquitetura modificada. Salvar não chama a IA nem provisiona recursos.

O endpoint autenticado `POST /v1/agent/sessions/:id/diagram` valida limites, referências e dependências. A gravação usa transação, bloqueio da sessão e as versões `draftId` e `diagramRevision`; uma edição antiga ou uma conversa ocupada recebe conflito, sem sobrescrever a versão atual. Não há nova migration: posições e revisão ficam no JSON do rascunho e as posições são copiadas para os metadados da recomendação na aprovação. O editor usa o último rascunho disponível da conversa; propostas antigas sem um rascunho precisam de uma revisão pelo chat.

Verificações: `pnpm test:diagrams` e `pnpm --filter @infrai/api test:architecture`. Os testes do repository usam dependências simuladas; não substituem um teste com PostgreSQL real.
