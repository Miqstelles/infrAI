# Codebase inicial com Better-T-Stack

Projetos de origem **Ideia sem código** podem gerar uma base com `create-better-t-stack@3.44.2` e o Terraform da arquitetura aprovada, revisar o pacote, baixar o ZIP e publicar em um **novo repositório** da conta ou organização conectada. Todos os arquivos são publicados no mesmo commit.

Depois de aprovar a proposta, use **Criar codebase**. No modo **IA guia tudo**, a entrega aproveita as tecnologias da proposta confirmada e começa a geração quando há uma única conta GitHub conectada. O nome do repositório é sugerido a partir do projeto e a visibilidade inicial é privada. Quando falta uma conexão ou há várias contas, a interface solicita somente o destino necessário para continuar.

As tecnologias escolhidas ficam disponíveis em um resumo para revisão. **Alterar stack ou destino** permite fazer uma alteração explícita. No modo manual, o formulário de tecnologias continua disponível antes da geração.

Publicar exige revisar os arquivos, confirmar a entrega e autorizar a conta no GitHub. Entrar na tela de geração não cria nem publica um repositório.

O scaffold contém a estrutura e configuração da stack, não a implementação das funcionalidades descritas na ideia. O Terraform fica em `infra/terraform/`. Esta entrega não provisiona nuvem.

## Geração

A API usa `createVirtual()` com templates embarcados. A geração ocorre em memória, sem instalar dependências, executar código do projeto, criar bancos ou iniciar deploys. Opções e combinações são validadas. Os addons e workflows não são habilitados.

Novas propostas registram `codebaseStack` na arquitetura confirmada, com as escolhas de frontend, backend, runtime, banco, ORM e autenticação. Quando um projeto antigo não tem essas escolhas estruturadas, a API pede à IA uma configuração compatível usando a ideia e a proposta aprovada. Não substitui essa decisão por uma stack fixa. Projetos estáticos podem usar as opções `none` para as camadas que não precisam.

O parâmetro `stack` de `/codebase/prepare` é opcional: omiti-lo solicita a escolha guiada; enviá-lo representa uma seleção explícita do usuário. Uma retentativa da mesma entrega reutiliza as escolhas já persistidas. Um repositório publicado mantém sua stack ao receber Terraform por pull request.

Arquivos `.env` viram `.env.example`, e segredos gerados pelo Better-T-Stack são apagados dos exemplos. O README explica como copiar os exemplos, configurar o ambiente e gerar uma chave própria de autenticação.

A geração de Terraform usa a recomendação e a alternativa confirmadas pelo proprietário do projeto. O trabalho fica em uma fila persistida, com progresso e falha visíveis, e continua mesmo que a página seja fechada. Arquiteturas dinâmicas usam o gerador de IA e a política HCL existentes; arquiteturas de catálogo suportadas usam os templates controlados. Ambas passam por `terraform fmt`, inicialização sem backend e `terraform validate` antes de liberar o pacote.

O hash revisado abrange a codebase e o Terraform validado. Enquanto a geração estiver em andamento ou falhar, download e publicação do pacote completo ficam bloqueados. A API também recusa artefatos antigos que contenham apenas o scaffold.

Para uma codebase já publicada pela versão anterior, **Gerar Terraform para este repositório** prepara os arquivos usando a base persistida. Após revisão e nova autorização, a entrega abre um pull request em rascunho, sem reescrever o commit inicial nem alterar arquivos da aplicação. Uma branch modificada desde a publicação ou um diretório Terraform já existente bloqueia a entrega para evitar sobrescrita.

## GitHub

Permissões da instalação:

- **Administration: read and write** para criar o repositório.
- **Contents: read and write** para publicar os arquivos.
- **Pull requests: read and write** para adicionar Terraform a uma codebase já publicada.
- Se a instalação só acessa repositórios selecionados, **GitHub App installation repository access: write** permite incluir apenas o novo repositório. Sem essa permissão, inclua o destino manualmente nas configurações da instalação e retome a publicação.

A criação de repositório pessoal usa um **user access token** obtido no OAuth. O token é usado apenas durante a operação; não é salvo nem entregue ao frontend. O callback existente `/v1/integrations/github/callback` atende também a publicação. Não é necessário cadastrar outro callback nem adicionar uma nova chave de ambiente.

A publicação vincula proprietário, instalação, destino e hash dos arquivos revisados a um estado OAuth de uso único. Para contas pessoais, o usuário GitHub autorizado precisa ser o titular da conta conectada. Para organizações, o GitHub verifica a autorização para criar o repositório.

O destino é criado com um marcador da entrega. Um repositório preexistente com o mesmo nome não é adotado. O estado persistido permite retomar uma criação ou commit cuja resposta foi perdida. Antes de publicar, a API verifica a identidade do repositório e a branch. Não há force push ou substituição de mudanças feitas pelo usuário.

## Deploy e persistência

O Better-T-Stack exige **Node.js >= 22.12**. O Dockerfile da API usa Node 22.23; use também Node 22 na Vercel e no ambiente local.

Aplique as migrations `20261002210000_codebase_scaffolds` e `20261002223000_codebase_with_terraform` antes de iniciar a API atualizada, em um ambiente com `DIRECT_URL` apontando para o banco correto:

```sh
pnpm db:migrate:deploy
```

Ela cria `public.codebase_artifacts` e adiciona o contexto da publicação a `github_oauth_states`. A tabela nova usa RLS e não concede acesso direto às roles `anon` e `authenticated`. A API sempre verifica o proprietário do projeto.

A segunda migration adiciona a fila, o relatório de validação e o resultado do PR à tabela existente. Nenhum reset é necessário. O worker da codebase é habilitado por padrão; `CODEBASE_WORKER_ENABLED=false` o desativa e bloqueia novos pedidos. A geração dinâmica reutiliza `AGENT_ENABLED` e `GLM_API_KEY`. Publique a API atualizada e depois o frontend.

Endpoints autenticados:

| Método | Caminho                                        | Resultado                                                                                              |
| ------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| GET    | `/v1/projects/:projectId/codebase/latest`      | Arquivos, destino, estado e resultado da entrega                                                       |
| POST   | `/v1/projects/:projectId/codebase/prepare`     | Gera o scaffold e enfileira o Terraform (202), vinculando recommendationId e alternativeId confirmados |
| POST   | `/v1/projects/:projectId/codebase/:id/publish` | Confirma o hash revisado e inicia o OAuth                                                              |

Execute `pnpm --filter @infrai/api test:codebase` para validar geração, autorização, conflitos e retomada. Os testes de publicação simulam o GitHub; não criam repositórios reais.

Referências: [Better-T-Stack Programmatic API](https://www.better-t-stack.dev/docs/cli/programmatic-api), [criação de repositórios](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user) e [inclusão de repositórios na instalação](https://docs.github.com/en/rest/apps/installations#add-a-repository-to-an-app-installation).
