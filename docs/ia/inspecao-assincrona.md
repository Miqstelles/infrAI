# Inspeção assíncrona do repositório

## O que mudou

`POST /v1/projects/:projectId/terraform/inspect` com `{ "consentToAnalyzeCode": true }` retorna **202** e o identificador do trabalho. O request só grava na fila; não espera a leitura do GitHub. A interface acompanha o trabalho, permite cancelar, mostra cobertura e oferece busca e leitura paginada dos arquivos filtrados.

A fila fica em `source_inspections` no PostgreSQL. `source_inspection_files` guarda conteúdo filtrado, sem o corte antigo de 900 bytes. Um worker embutido na API processa um trabalho por instância; réplicas coordenam a posse com `FOR UPDATE SKIP LOCKED` e lease de 120 segundos. Cada arquivo salvo renova o lease e funciona como checkpoint. Após crash, outra tentativa retoma o commit fixado, sem baixar novamente os arquivos já persistidos. Existem até três tentativas, com 60 segundos entre falhas recuperáveis e 15 minutos por tentativa. Erros não incluem mensagens brutas ou tokens do GitHub.

Requisições repetidas reutilizam o trabalho ativo do projeto. Há limite independente de **10 novas inspeções por usuário em 24 horas**, incluindo canceladas/falhas, para conter tráfego e armazenamento. Esse limite é da indexação; o consultor não aplica cotas diárias de mensagens ou tokens.

## Indexação não é análise semântica integral

O worker percorre a árvore, lê arquivos elegíveis e detecta sinais estáticos por conteúdo, como Firebase, PostgreSQL, storage, filas e pagamentos. Esses sinais são hipóteses, não conclusões de arquitetura. Ele não executa código nem chama o GLM.

O consultor recebe um resumo compacto com cobertura, módulos, evidências e o ID da inspeção. As ferramentas `buscar_codigo` e `ler_arquivo` permitem procurar no conteúdo/caminhos e ler blocos de 4.000 caracteres com continuação explícita, sempre no mesmo commit e com validação do proprietário. O agente pode seguir imports por essas ferramentas, mas não existe resolução automática de grafo de dependências.

**A conversa do GLM continua síncrona, com os limites de turno existentes.** Esta entrega torna assíncrona a ingestão/indexação da base; não cria um agente autônomo que analisa semanticamente todos os módulos em background. O prompt exige citar o código efetivamente consultado e distinguir arquivos indexados de arquivos analisados. Terraform e PR continuam dependendo das confirmações explícitas existentes.

## Cobertura e segurança

- Até 20 mil entradas na árvore. Árvores truncadas pelo GitHub são rejeitadas, não tratadas como completas.
- Até 1.000 arquivos, 256.000 bytes por arquivo e 20 MB de conteúdo original por trabalho. Excedentes são contabilizados na cobertura.
- Inclui TS/TSX, JS/JSX, services, hooks, rotas Next com grupos/parâmetros, Python, Go, Java, Ruby, PHP, Rust, C#, SQL, Prisma, configurações e workflows. A allowlist de extensões está em `source-policy.ts`.
- Exclui dependências vendorizadas, artefatos gerados, binários, symlinks, `.env`, arquivos ocultos (exceto diretório `.github`), chaves, arquivos identificados como credenciais, Terraform state/tfvars e lockfiles.
- Manifests `package.json` expõem apenas nomes de dependências. Conteúdo é filtrado antes da persistência; a filtragem não garante remover todo segredo. O consentimento cobre armazenamento e eventual envio de trechos ao provedor LLM.
- Acesso direto às novas tabelas via papéis `anon`/`authenticated` é revogado e RLS fica habilitado. Leitura é pela API autenticada. Instalação desativada, conexão alterada, projeto excluído ou trabalho expirado impedem acessar os arquivos.
- Expiração lógica em sete dias. Não há expurgo físico automático nesta entrega; planejar retenção também para trechos eventualmente registrados nos traces do consultor.
- Cancelamento invalida o lease. Uma leitura HTTP já iniciada pode terminar, mas seu resultado não será persistido. Cancelar não remove arquivos anteriormente indexados do banco; apenas os torna indisponíveis pelas ferramentas.

## Endpoints

Todos sob `/v1/projects/:projectId/terraform`, com autenticação e UUIDs validados:

- `POST /inspect`: cria/reutiliza trabalho; 202.
- `GET /inspections/latest`: último trabalho não expirado.
- `GET /inspections/:id`: status e progresso; não expõe manifest ou código.
- `POST /inspections/:id/cancel`: cancela o trabalho ativo.
- `GET /inspections/:id/files?query=&offset=0`: busca paginada por texto literal; até 20 caminhos, também limitada por bytes.
- `GET /inspections/:id/file?path=...&offset=0`: leitura paginada do conteúdo filtrado.
- `GET /inspection`: snapshot concluído correspondente ao último trabalho, não uma inspeção antiga enquanto a nova ainda roda.

## Deploy

1. Aplicar `20260926130000_async_source_inspection` com `pnpm db:migrate:deploy`, usando `DIRECT_URL` do ambiente correto.
2. Publicar API e frontend juntos; o contrato de `POST /inspect` mudou.
3. Manter ao menos uma instância da API sempre ativa com `SOURCE_WORKER_ENABLED=true` (padrão). Se todas estiverem desativadas ou suspensas, trabalhos permanecem na fila até uma instância retornar.
4. Não precisa Redis nem novas permissões GitHub: a leitura usa token restrito ao repositório, `Contents: read`.

Inspeções antigas de dois arquivos permanecem no histórico. Clique **Ler código do GitHub / Iniciar nova inspeção** para criar o novo índice.

## Testes

- `pnpm --filter @infrai/api test:source`: filtros, manifests completos, HTTP 202, worker e ferramentas, com GitHub simulado.
- `pnpm --filter @infrai/api test:source:db`: fila, concorrência, checkpoint, retomada, cancelamento, quota e isolamento. Requer o PostgreSQL descartável e a URL exata de testes documentados em [Integração GLM](integracao-glm.md).

Nenhum teste usa repositório de cliente, chave GLM real ou escrita no GitHub.
