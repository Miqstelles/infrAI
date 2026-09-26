# infrAI — Modelagem, Arquitetura, Integração e Testes

**Disciplina:** PSI3  
**Curso:** Tecnologia em Análise e Desenvolvimento de Sistemas — IFSP Campus Hortolândia  
**Integrantes:** Enzo Rodrigues, Miquéias Telles e Joaquin Esteban  
**Versão:** 1.0 — setembro de 2026

## 1. Objetivo do documento

Este documento apresenta a especificação técnica do **infrAI**, sistema web que recomenda infraestrutura em nuvem e entrega código Terraform revisável antes do provisionamento. A modelagem adota notação UML para representar a estrutura e o comportamento do sistema e cobre:

- requisitos funcionais e não funcionais;
- casos de uso e histórias de usuário;
- modelagem estrutural e comportamental;
- visão de arquitetura de software;
- mapeamento objeto-relacional e camada de persistência;
- planejamento de integração e implantação;
- gerência de configuração;
- estratégia de testes de integração e de sistema.

O vocabulário canônico do domínio está definido em [CONTEXT.md](../../CONTEXT.md). As fontes editáveis dos diagramas estão em [`uml`](uml), e a versão consolidada para entrega está disponível em [diagramas-uml.pdf](diagramas-uml.pdf).

## 2. Escopo e premissas

O infrAI recebe a descrição de uma ideia sem código ou uma cópia de uma base existente, além de carga estimada, orçamento e restrições. O sistema combina uma base curada de serviços de nuvem com uma API de modelo de linguagem para gerar alternativas arquiteturais justificadas. O custo mensal é calculado por regras determinísticas e a alternativa escolhida é convertida em um pacote Terraform validado.

### 2.1 Dentro do escopo do MVP

- cadastro, autenticação e controle de acesso;
- cadastro de projetos e perfis de demanda;
- recomendação com uma ou mais alternativas de arquitetura;
- comparação de provedores ou estratégias de hospedagem;
- estimativa mensal de custos;
- histórico versionado de recomendações;
- exportação em PDF ou compartilhamento por link;
- manutenção administrativa do catálogo de serviços e preços.
- geração de scaffold compatível via Better-T-Stack para ideias sem código;
- análise estática de uma base existente sem executar o código recebido;
- geração, formatação, validação e download de pacote Terraform;
- empacotamento da aplicação, manifesto e relatório de geração em arquivo ZIP.
- conexão seletiva de repositórios por GitHub App;
- snapshot de uma branch em commit SHA e entrega do Terraform por pull request.

### 2.2 Fora do escopo do MVP

- execução conectada de `terraform plan`, `terraform apply` ou `terraform destroy`;
- armazenamento de credenciais de provedores ou de arquivos de estado Terraform;
- alteração automática do repositório remoto do usuário;
- commit direto ou merge automático na branch principal;
- monitoramento de ambientes já implantados;
- garantia contratual do preço estimado;
- consulta em tempo real a APIs de faturamento dos provedores;
- decisão arquitetural inteiramente autônoma, sem premissas e limitações visíveis.

### 2.3 Better-T-Stack e gerador Terraform

O **Better-T-Stack** ([better-t-stack.dev](https://www.better-t-stack.dev/)) será chamado por sua API programática na jornada de ideia sem código. O infrAI construirá um payload estruturado apenas com combinações compatíveis, fará `dry-run` e gerará o scaffold em workspace isolado.

O Better-T-Stack não participa da recomendação, do cálculo de custos nem da geração do Terraform. Após o scaffold, um gerador próprio do infrAI converte o Plano de Infraestrutura validado em módulos conhecidos, executa `terraform fmt`, `terraform init -backend=false` e `terraform validate`, e então empacota o resultado. O sistema não conecta em uma conta de nuvem e não executa `apply`.

Entre as opções documentadas pela ferramenta estão Next.js, PostgreSQL, Prisma, Supabase e monorepos com Turborepo ou Nx. NestJS não consta atualmente na lista de backends gerados. Assim, a interface deve exibir somente combinações confirmadas pelo schema da versão utilizada, sem prometer NestJS na jornada automatizada.

### 2.4 Regras centrais do domínio

1. Cada Projeto pertence a exatamente um Usuário.
2. Um Perfil de Demanda é um retrato imutável dos dados usados em uma análise.
3. Alterar os dados do projeto não modifica recomendações anteriores.
4. Toda Recomendação concluída possui ao menos uma Alternativa de Arquitetura.
5. Toda alternativa possui ao menos um Item de Infraestrutura vinculado a um Serviço de Nuvem ativo.
6. O LLM propõe serviços e justificativas, mas não define preços nem calcula totais.
7. Toda Estimativa de Custo informa moeda, data e origem dos Preços de Referência.
8. Uma nova análise cria nova versão; recomendações concluídas não são sobrescritas.
9. O usuário só acessa projetos e recomendações de sua própria conta, exceto por link compartilhável válido.
10. O sistema gera Terraform, mas não provisiona recursos.
11. Recomendação, estimativa e Pacote Terraform derivam do mesmo Plano de Infraestrutura validado.
12. Uma Base de Código Existente é analisada estaticamente e nunca executada durante a geração.
13. A LLM não escreve diretamente no artefato final; sua saída estruturada passa por validação e geração determinística.
14. Uma análise originada do GitHub referencia um commit SHA imutável, mesmo que a branch avance depois.
15. Toda entrega no GitHub usa branch isolada e pull request; o infrAI não executa merge automático.

## 3. Levantamento e especificação de requisitos

### 3.1 Atores

| Ator                      | Responsabilidade                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Visitante                 | Criar conta e iniciar autenticação.                                                                          |
| Usuário                   | Manter seus projetos, gerar recomendações, comparar alternativas, consultar histórico e exportar resultados. |
| Administrador do catálogo | Manter provedores, serviços e preços de referência.                                                          |
| Supabase Auth             | Autenticar identidades e emitir sessão segura.                                                               |
| API de LLM                | Retornar alternativas estruturadas e justificadas a partir do contexto permitido.                            |

### 3.2 Requisitos funcionais

| ID    | Requisito                                                                                                         | Prioridade |
| ----- | ----------------------------------------------------------------------------------------------------------------- | ---------- |
| RF-01 | Permitir cadastro, autenticação e encerramento de sessão.                                                         | Must       |
| RF-02 | Permitir criar, consultar, editar e arquivar projetos.                                                            | Must       |
| RF-03 | Coletar tipo de produto, stack, usuários estimados, orçamento, escalabilidade e restrições por formulário guiado. | Must       |
| RF-04 | Validar campos obrigatórios, limites numéricos e consistência do perfil antes da análise.                         | Must       |
| RF-05 | Persistir uma cópia imutável do Perfil de Demanda usado em cada solicitação.                                      | Must       |
| RF-06 | Consultar apenas serviços ativos e preços de referência aplicáveis ao contexto informado.                         | Must       |
| RF-07 | Gerar uma ou mais alternativas com componentes, justificativas, premissas e limitações.                           | Must       |
| RF-08 | Validar a resposta estruturada do LLM antes de usá-la ou persistí-la.                                             | Must       |
| RF-09 | Calcular custos por item e por alternativa sem delegar cálculos ao LLM.                                           | Must       |
| RF-10 | Comparar alternativas por custo, provedor, escalabilidade, complexidade e adequação.                              | Should     |
| RF-11 | Manter histórico versionado de recomendações por projeto.                                                         | Must       |
| RF-12 | Exportar uma recomendação concluída em PDF ou disponibilizá-la por link revogável.                                | Should     |
| RF-13 | Permitir ao administrador manter catálogo, vigência, fonte e região dos preços.                                   | Must       |
| RF-14 | Registrar falhas de processamento com identificador de correlação e permitir nova tentativa.                      | Must       |
| RF-15 | Exibir a data-base, a moeda e um aviso de que valores são estimativas.                                            | Must       |
| RF-16 | Permitir escolher entre uma ideia sem código e uma base de código existente.                                      | Must       |
| RF-17 | Gerar scaffold de aplicação compatível via Better-T-Stack para uma ideia sem código.                              | Must       |
| RF-18 | Inspecionar estaticamente manifests, dependências e estrutura de uma base existente sem executar seus scripts.    | Must       |
| RF-19 | Gerar e validar um pacote Terraform coerente com a recomendação e o custo calculado.                              | Must       |
| RF-20 | Disponibilizar um Artefato de Projeto contendo aplicação, Terraform, manifesto e relatório.                       | Must       |
| RF-21 | Permitir instalar o GitHub App apenas nos repositórios selecionados pelo usuário ou organização.                  | Must       |
| RF-22 | Criar Snapshot da Base a partir de repositório, branch e commit SHA selecionados.                                 | Must       |
| RF-23 | Entregar as mudanças em branch própria e pull request, mantendo ZIP como fallback.                                | Must       |

### 3.3 Requisitos não funcionais

| ID     | Categoria            | Requisito verificável                                                                                                              |
| ------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| RNF-01 | Segurança            | Todo tráfego externo deve utilizar HTTPS/TLS; chaves do LLM devem existir apenas no backend e no cofre da plataforma.              |
| RNF-02 | Autorização          | Políticas de acesso devem impedir leitura ou alteração de dados pertencentes a outro usuário.                                      |
| RNF-03 | Privacidade          | O contexto enviado ao LLM deve conter somente dados necessários e não deve incluir credenciais ou dados pessoais não essenciais.   |
| RNF-04 | Confiabilidade       | Falha da API de LLM não pode apagar o Perfil de Demanda nem produzir recomendação parcialmente concluída.                          |
| RNF-05 | Integridade          | Recomendação, alternativas e itens devem ser gravados de forma atômica.                                                            |
| RNF-06 | Desempenho           | Operações comuns de projeto e histórico devem responder em até 2 s no percentil 95, excluindo geração por LLM.                     |
| RNF-07 | Tempo de geração     | Uma solicitação deve concluir ou retornar erro controlado em até 60 s no MVP.                                                      |
| RNF-08 | Usabilidade          | A interface deve ser responsiva, navegável por teclado e apresentar mensagens de validação junto aos campos.                       |
| RNF-09 | Acessibilidade       | Fluxos principais devem atender WCAG 2.2 nível AA nas verificações aplicáveis.                                                     |
| RNF-10 | Observabilidade      | Logs estruturados devem conter correlationId, operação, duração e resultado, sem registrar secrets ou prompts com dados sensíveis. |
| RNF-11 | Manutenibilidade     | TypeScript deve operar em modo estrito; lint, testes e build devem ser gates de integração.                                        |
| RNF-12 | Portabilidade        | Integrações externas devem ficar atrás de adaptadores, permitindo substituir o provedor de LLM sem alterar casos de uso.           |
| RNF-13 | Rastreabilidade      | Cada estimativa deve apontar os preços de referência usados e cada mudança de schema deve possuir migration versionada.            |
| RNF-14 | Recuperação          | Deve existir procedimento testado de restauração do banco e rollback da aplicação para a última versão estável.                    |
| RNF-15 | Isolamento           | Arquivos recebidos e gerados devem permanecer em workspace temporário isolado, com limites de tamanho, tempo e caminhos.           |
| RNF-16 | Código não confiável | O pipeline não deve instalar dependências nem executar scripts da Base de Código Existente.                                        |
| RNF-17 | Terraform            | O pacote só pode ser liberado após formatação e validação estática bem-sucedidas, sem backend conectado.                           |
| RNF-18 | Credenciais GitHub   | Installation tokens não devem ser persistidos e devem ser limitados por repositório, permissão e duração.                          |
| RNF-19 | Webhooks             | Toda entrega deve validar `X-Hub-Signature-256`, deduplicar `X-GitHub-Delivery` e ignorar eventos fora do escopo.                  |

## 4. Casos de uso

![Diagrama de casos de uso](uml/01-casos-de-uso.svg)

Fonte: [01-casos-de-uso.puml](uml/01-casos-de-uso.puml).

### 4.1 Resumo dos casos de uso

| ID    | Caso de uso                                 | Ator principal | Resultado esperado                                                        |
| ----- | ------------------------------------------- | -------------- | ------------------------------------------------------------------------- |
| UC-01 | Cadastrar-se                                | Visitante      | Conta criada e identidade confirmada conforme a política de autenticação. |
| UC-02 | Autenticar-se                               | Visitante      | Sessão válida iniciada.                                                   |
| UC-03 | Gerenciar projeto                           | Usuário        | Projeto criado, atualizado, consultado ou arquivado.                      |
| UC-04 | Preencher perfil de demanda                 | Usuário        | Dados consistentes prontos para análise.                                  |
| UC-05 | Gerar recomendação                          | Usuário        | Recomendação versionada com alternativas e custos.                        |
| UC-06 | Comparar alternativas                       | Usuário        | Diferenças relevantes apresentadas de forma uniforme.                     |
| UC-07 | Consultar histórico                         | Usuário        | Recomendações anteriores do projeto exibidas sem alteração.               |
| UC-08 | Exportar ou compartilhar relatório          | Usuário        | PDF gerado ou link revogável criado.                                      |
| UC-09 | Manter catálogo de nuvem                    | Administrador  | Serviços e preços atualizados com fonte e vigência.                       |
| UC-10 | Gerar projeto novo                          | Usuário        | Scaffold e Terraform compatíveis disponibilizados para download.          |
| UC-11 | Adicionar infraestrutura a código existente | Usuário        | Cópia da base devolvida com Terraform e relatório de mudanças.            |
| UC-12 | Conectar repositório GitHub                 | Usuário        | Repositório autorizado e vinculado ao projeto.                            |
| UC-13 | Abrir proposta de mudança                   | Usuário        | Branch isolada e pull request criados para revisão.                       |

### 4.2 Especificação detalhada — UC-05 Gerar recomendação

| Campo                   | Especificação                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Objetivo                | Transformar um Perfil de Demanda válido em alternativas justificadas e comparáveis.                                                    |
| Ator principal          | Usuário.                                                                                                                               |
| Atores secundários      | API de LLM e banco PostgreSQL.                                                                                                         |
| Pré-condições           | Usuário autenticado; projeto pertencente ao usuário; catálogo com ao menos um preço aplicável; formulário válido.                      |
| Gatilho                 | Usuário seleciona “Gerar recomendação”.                                                                                                |
| Pós-condição de sucesso | Perfil imutável, recomendação, alternativas, itens e preços utilizados ficam persistidos; status final `CONCLUIDA`.                    |
| Garantia mínima         | Em caso de falha, o perfil é preservado, a recomendação fica `FALHOU` e nenhum conjunto parcial de alternativas é tratado como válido. |

**Fluxo principal**

1. O usuário confirma os dados do perfil.
2. O sistema autentica o usuário, verifica a propriedade do projeto e valida a entrada.
3. O sistema persiste o Perfil de Demanda.
4. O sistema seleciona serviços ativos e preços vigentes compatíveis.
5. O Recommendation Engine monta um contexto mínimo e solicita saída estruturada à API de LLM.
6. O sistema valida o schema, os identificadores de serviços e as regras do domínio.
7. O Cost Engine calcula os custos por item e por alternativa.
8. O sistema grava o agregado da Recomendação em uma transação.
9. O sistema apresenta alternativas, justificativas, premissas, limitações e data-base dos preços.

**Fluxos alternativos e exceções**

- **A1 — entrada inválida:** o sistema não chama o LLM e devolve os erros por campo.
- **A2 — catálogo insuficiente:** o sistema informa que não há base de referência compatível e registra o evento.
- **A3 — timeout ou indisponibilidade do LLM:** o sistema marca a tentativa como falha e permite nova tentativa controlada.
- **A4 — saída fora do schema:** o sistema rejeita a resposta e não calcula custos.
- **A5 — serviço inexistente ou inativo:** o sistema rejeita a alternativa; identificadores livres não são persistidos.
- **A6 — preço ausente:** o item fica inelegível ao total; a recomendação não é concluída como se o custo fosse zero.
- **A7 — repetição da solicitação:** uma chave de idempotência evita duplicidade causada por duplo clique ou repetição de rede.

## 5. Histórias de usuário e critérios de aceitação

### US-01 — Manter projeto

**Como** usuário autenticado, **quero** cadastrar e atualizar um projeto, **para** reutilizar suas informações em análises diferentes.

- Dado que minha sessão é válida, quando eu criar um projeto com nome e descrição válidos, então ele deve aparecer somente na minha lista.
- Dado um projeto de outro usuário, quando eu tentar acessá-lo por identificador, então o sistema deve negar o acesso sem revelar seu conteúdo.

### US-02 — Informar o perfil de demanda

**Como** desenvolvedor, **quero** informar stack, carga, orçamento e restrições, **para** receber uma recomendação adequada ao meu cenário.

- Dado que estou no formulário, quando faltar um campo obrigatório, então devo ver a orientação correspondente antes de gerar a análise.
- Dado um orçamento ou número de usuários inválido, quando eu avançar, então o sistema deve impedir o envio e preservar os demais campos.

### US-03 — Gerar recomendação

**Como** usuário, **quero** gerar alternativas de infraestrutura justificadas, **para** decidir como hospedar meu produto.

- Dado um perfil válido e catálogo disponível, quando eu solicitar a análise, então devo receber ao menos uma alternativa com itens reconhecidos no catálogo.
- Dada uma resposta inválida do LLM, quando o schema for verificado, então nenhum resultado parcial deve ser apresentado como recomendação concluída.
- Dada uma recomendação concluída, então cada custo deve ser reproduzível a partir de quantidade, unidade e preço de referência.

### US-04 — Comparar alternativas

**Como** usuário, **quero** comparar alternativas pelos mesmos critérios, **para** entender seus compromissos de custo, escala e complexidade.

- Dadas duas ou mais alternativas, quando abrir a comparação, então devo ver custo total, provedor, vantagens, limitações e premissas lado a lado.
- Quando moedas forem diferentes, o sistema não deve somar ou ordenar valores sem uma taxa de conversão explicitamente datada.

### US-05 — Consultar histórico

**Como** usuário, **quero** rever recomendações anteriores, **para** acompanhar a evolução das decisões sem perder o contexto original.

- Dado um projeto com múltiplas análises, quando abrir o histórico, então devo ver versões e datas em ordem decrescente.
- Quando o catálogo for atualizado, recomendações anteriores devem continuar exibindo os valores e referências usados originalmente.

### US-06 — Exportar ou compartilhar

**Como** usuário, **quero** exportar ou compartilhar uma recomendação, **para** discuti-la com minha equipe.

- Dada uma recomendação concluída, quando solicitar PDF, então o arquivo deve conter alternativas, premissas, custos, moeda e data-base.
- Dado um link revogado ou expirado, quando ele for acessado, então o conteúdo não deve ser exibido.

### US-07 — Manter catálogo

**Como** administrador, **quero** atualizar serviços e preços com vigência e fonte, **para** manter estimativas auditáveis.

- Quando um novo preço entrar em vigor, o anterior deve permanecer registrado para rastreabilidade.
- Um preço sem moeda, unidade, região, fonte ou data de coleta não deve ser publicado.

## 6. Matriz de rastreabilidade

| História | Casos de uso | Requisitos                  | Testes principais                   |
| -------- | ------------ | --------------------------- | ----------------------------------- |
| US-01    | UC-02, UC-03 | RF-01, RF-02; RNF-02        | TI-01, TS-01, TS-02                 |
| US-02    | UC-04        | RF-03, RF-04, RF-05         | TU-01, TS-03                        |
| US-03    | UC-05        | RF-05 a RF-09, RF-14, RF-15 | TU-02, TI-02 a TI-05, TS-04 a TS-06 |
| US-04    | UC-06        | RF-10, RF-15                | TU-03, TS-07                        |
| US-05    | UC-07        | RF-11; RNF-13               | TI-06, TS-08                        |
| US-06    | UC-08        | RF-12; RNF-02               | TI-07, TS-09                        |
| US-07    | UC-09        | RF-06, RF-13; RNF-13        | TI-08, TS-10                        |

## 7. Modelagem estrutural

### 7.1 Diagrama de classes

![Diagrama de classes](uml/02-classes-dominio.svg)

Fonte: [02-classes-dominio.puml](uml/02-classes-dominio.puml).

O diagrama representa o modelo conceitual. `Recomendacao` é o agregado principal da análise; `AlternativaArquitetura` e `ItemInfraestrutura` não existem fora dele. `PerfilDemanda` é separado de `Projeto` para preservar exatamente a entrada utilizada em cada geração. `PrecoReferencia` é versionado por vigência e não é sobrescrito.

### 7.2 Diagrama de componentes

![Diagrama de componentes](uml/05-componentes.svg)

Fonte: [05-componentes.puml](uml/05-componentes.puml).

As dependências apontam para interfaces controladas pela aplicação. O domínio não conhece SDKs do Supabase nem do provedor de IA; adaptadores convertem contratos externos para tipos internos.

## 8. Modelagem comportamental

### 8.1 Diagrama de atividade

![Diagrama de atividade](uml/03-atividade-recomendacao.svg)

Fonte: [03-atividade-recomendacao.puml](uml/03-atividade-recomendacao.puml).

### 8.2 Diagrama de sequência

![Diagrama de sequência](uml/04-sequencia-recomendacao.svg)

Fonte: [04-sequencia-recomendacao.puml](uml/04-sequencia-recomendacao.puml).

O diagrama evidencia que a persistência do perfil ocorre antes da integração externa, enquanto a recomendação completa é gravada somente após validação e cálculo.

### 8.3 Máquina de estados da recomendação

![Máquina de estados](uml/07-estados-recomendacao.svg)

Fonte: [07-estados-recomendacao.puml](uml/07-estados-recomendacao.puml).

Os estados impedem que um resultado incompleto seja confundido com uma recomendação válida. Nova tentativa reutiliza o Perfil de Demanda, mas não altera uma versão concluída.

## 9. Visão de arquitetura de software

### 9.1 Estilo arquitetural

O MVP adotará um frontend Next.js e uma API NestJS no mesmo workspace pnpm. A API permanece um **monólito modular**: separar os runtimes permite hospedar OAuth, webhooks e processamentos assíncronos em um backend persistente sem introduzir microserviços prematuramente. A decisão está registrada no [ADR 0003](../adr/0003-api-nestjs-separada-do-frontend.md).

### 9.2 Camadas e responsabilidades

| Camada         | Responsabilidade                                                                | Exemplos                                                   |
| -------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Apresentação   | Coletar dados, apresentar estados e resultados, aplicar validação de interação. | Páginas Next.js, componentes React.                        |
| Aplicação      | Orquestrar casos de uso, autorização, transações e idempotência.                | Módulos NestJS, `CreateProject`, `GenerateRecommendation`. |
| Domínio        | Expressar entidades, valores, invariantes e cálculos determinísticos.           | `DemandProfile`, `Recommendation`, `CostEngine`.           |
| Infraestrutura | Implementar acesso a banco, autenticação, GitHub, LLM, storage e logs.          | Prisma, Supabase JWT, GitHub App e adaptador do LLM.       |

### 9.3 Módulos lógicos

| Módulo             | Responsabilidade                                                        |
| ------------------ | ----------------------------------------------------------------------- |
| Identity           | Sessão, identidade e papéis.                                            |
| Projects           | Projetos e perfis de demanda.                                           |
| Catalog            | Provedores, serviços e preços de referência.                            |
| Recommendations    | Pipeline de contexto, validação do LLM e ciclo de vida da recomendação. |
| Costs              | Fórmulas, unidades, arredondamento e totais.                            |
| Reports            | Consulta, comparação, PDF e links compartilháveis.                      |
| Observability      | Logs, métricas, correlação e auditoria técnica.                         |
| GitHub Integration | OAuth, instalações, repositórios, webhooks e entrega por pull request.  |

### 9.4 Decisões arquiteturais

- **LLM com saída estruturada:** o contrato JSON é validado por schema antes de alcançar o domínio.
- **Custo determinístico:** preços e fórmulas pertencem ao Cost Engine, nunca ao texto do modelo.
- **Histórico por snapshot:** perfis e preços usados ficam referenciados, preservando reprodutibilidade.
- **Persistência por repositórios:** casos de uso dependem de interfaces e não de consultas SQL diretas.
- **Transação no agregado:** recomendação, alternativas e itens são confirmados juntos.
- **Autorização em profundidade:** casos de uso verificam propriedade e o PostgreSQL aplica Row Level Security.

## 10. Mapeamento objeto-relacional

### 10.1 Tabelas e correspondência com o domínio

| Objeto de domínio         | Tabela                      | Chaves e observações                                                                                |
| ------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------- |
| Usuário                   | `profiles`                  | PK/FK `id` para `auth.users.id`; perfil público mínimo.                                             |
| Projeto                   | `projects`                  | PK `id`; FK `owner_id`; `archived_at` para arquivamento lógico.                                     |
| Perfil de Demanda         | `demand_profiles`           | PK `id`; FK `project_id`; colunas escalares e JSONB para listas/constraints. Imutável após criação. |
| Recomendação              | `recommendations`           | PK `id`; FK `demand_profile_id`; UNIQUE (`demand_profile_id`, `version`).                           |
| Alternativa               | `architecture_alternatives` | PK `id`; FK `recommendation_id`; custo total persistido após cálculo.                               |
| Item de Infraestrutura    | `infrastructure_items`      | PK `id`; FKs para alternativa, serviço e preço aplicado.                                            |
| Provedor                  | `cloud_providers`           | PK `id`; `slug` único; desativação lógica.                                                          |
| Serviço                   | `cloud_services`            | PK `id`; FK `provider_id`; categoria controlada.                                                    |
| Preço de Referência       | `service_prices`            | PK `id`; FK `cloud_service_id`; vigência, região, moeda, unidade, fonte e valor.                    |
| Compartilhamento          | `recommendation_shares`     | PK `id`; FK `recommendation_id`; somente hash do token, expiração e revogação.                      |
| Tentativa técnica         | `recommendation_attempts`   | PK `id`; FK `recommendation_id`; duração, modelo, status e erro sanitizado.                         |
| Snapshot da Base          | `source_snapshots`          | PK `id`; FK `project_id`; hash, tamanho, storage temporário e resultado da análise estática.        |
| Plano de Infraestrutura   | `infrastructure_plans`      | PK `id`; FK única `alternative_id`; documento e versões imutáveis usados pelo gerador.              |
| Geração de Artefato       | `artifact_generations`      | PK `id`; FKs para plano e snapshot opcional; tipo, status e relatório de validação.                 |
| Artefato de Projeto       | `generated_artifacts`       | PK `id`; FK única `generation_id`; hash, tamanho, chave de storage e expiração.                     |
| Instalação GitHub         | `github_installations`      | PK `id`; FK `owner_id`; identificador externo, conta, permissões e estado, sem tokens persistidos.  |
| Conexão de Repositório    | `repository_connections`    | PK `id`; FKs para projeto e instalação; repositório, branch padrão e estado da conexão.             |
| Proposta de Mudança       | `repository_deliveries`     | PK `id`; FKs para geração e conexão; SHAs, branch, pull request e estado da entrega.                |
| Estado OAuth GitHub       | `github_oauth_states`       | Hash do estado, proprietário, expiração e consumo único; acesso exclusivo da API.                   |
| Entrega de Webhook GitHub | `github_webhook_deliveries` | ID externo único, evento, estado técnico e erro sanitizado para deduplicação.                       |

### 10.2 Modelo relacional resumido

```text
auth.users 1 ── 1 profiles
profiles 1 ── N projects
projects 1 ── N source_snapshots
architecture_alternatives 1 ── 0..1 infrastructure_plans
infrastructure_plans 1 ── N artifact_generations
source_snapshots 0..1 ── N artifact_generations
artifact_generations 1 ── 0..1 generated_artifacts
profiles 1 ── N github_installations
profiles 1 ── N github_oauth_states
github_installations 1 ── N repository_connections
projects 1 ── 0..1 repository_connections
repository_connections 1 ── N source_snapshots
artifact_generations 1 ── 0..1 repository_deliveries
projects 1 ── N demand_profiles
demand_profiles 1 ── N recommendations
recommendations 1 ── N architecture_alternatives
architecture_alternatives 1 ── N infrastructure_items
cloud_providers 1 ── N cloud_services
cloud_services 1 ── N service_prices
cloud_services 1 ── N infrastructure_items
service_prices 1 ── N infrastructure_items
recommendations 1 ── N recommendation_shares
recommendations 1 ── N recommendation_attempts
```

### 10.3 Restrições de integridade

- `estimated_users >= 1` e valores monetários `>= 0`;
- código de moeda em formato ISO 4217;
- `valid_to` nulo ou posterior a `valid_from`;
- unicidade de serviço por provedor e slug;
- uma recomendação `CONCLUIDA` deve ter alternativa e itens, garantida pelo caso de uso transacional;
- `infrastructure_items.applied_price_id` registra exatamente o preço usado no cálculo;
- exclusão de catálogo é lógica quando houver referências históricas;
- valores monetários usam `numeric`, nunca ponto flutuante;
- timestamps são armazenados em UTC e convertidos apenas na apresentação.

### 10.4 Camada de persistência

Os casos de uso dependem destas portas, independentemente do ORM adotado:

```ts
interface ProjectRepository {
  findOwnedBy(id: string, userId: string): Promise<Project | null>;
  save(project: Project): Promise<void>;
}

interface CatalogRepository {
  findEligibleServices(criteria: CatalogCriteria): Promise<CloudService[]>;
  findApplicablePrices(serviceIds: string[], at: Date): Promise<ServicePrice[]>;
}

interface RecommendationRepository {
  nextVersion(demandProfileId: string): Promise<number>;
  saveCompleted(recommendation: Recommendation): Promise<void>;
  markFailed(id: string, failure: SanitizedFailure): Promise<void>;
}
```

O adaptador de persistência utiliza Prisma ORM sobre o PostgreSQL do Supabase. Os modelos Prisma mapeiam as tabelas `snake_case`, enquanto os repositórios convertem os registros para objetos do domínio, controlam as transações e traduzem erros de constraint para erros da aplicação. A configuração, os comandos e as garantias adicionais da migration estão documentados em [Prisma no infrAI](prisma.md). Consultas da interface não devem acessar tabelas sensíveis diretamente sem políticas RLS equivalentes às regras dos casos de uso.

## 11. Planejamento de integração

### 11.1 Integrações externas

| Integração          | Contrato                                          | Controles                                                                                |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Supabase Auth       | Sessão/JWT validado no servidor.                  | Expiração, rotação, verificação de papel e RLS.                                          |
| PostgreSQL/Supabase | SQL sobre TLS e migrations versionadas.           | Transação, constraints, índices, backup e menor privilégio.                              |
| API de LLM          | HTTPS com JSON estruturado.                       | Timeout, limite de tokens, schema, allowlist de serviços, redaction e métricas de custo. |
| Storage             | Upload e URL assinada para relatório, se adotado. | MIME/type, expiração, tamanho e autorização.                                             |
| GitHub App          | OAuth, REST API e webhooks.                       | Estado de uso único, tokens transitórios, permissões mínimas, assinatura e deduplicação. |

### 11.2 Ordem de integração incremental

1. Integrar autenticação e autorização com uma rota protegida mínima.
2. Integrar Projects com PostgreSQL, RLS e migrations.
3. Integrar Catalog com dados de referência e consulta por vigência.
4. Implementar Cost Engine isoladamente e validar fórmulas com fixtures.
5. Implementar Recommendation Engine inicialmente com adaptador falso determinístico.
6. Integrar a API real de LLM e executar testes de contrato em ambiente controlado.
7. Integrar persistência transacional da recomendação completa.
8. Integrar histórico, comparação e exportação.
9. Executar suíte E2E e cenários de degradação antes da implantação produtiva.

### 11.3 Resiliência e consistência

- `POST /recommendations` recebe chave de idempotência;
- retry automático ocorre apenas em falhas transitórias e com backoff limitado;
- respostas 4xx e violações de schema não são repetidas automaticamente;
- correlationId acompanha navegador, API, logs e tentativa do LLM;
- prompt, schema e modelo utilizados são versionados na tentativa técnica;
- nenhuma resposta do LLM é executada como código ou SQL;
- o catálogo enviado ao LLM é limitado aos candidatos elegíveis;
- falhas externas geram estado `FALHOU`, sem transação parcial.

## 12. Planejamento de implantação

### 12.1 Diagrama de implantação

![Diagrama de implantação](uml/06-implantacao.svg)

Fonte: [06-implantacao.puml](uml/06-implantacao.puml).

### 12.2 Ambientes

| Ambiente            | Finalidade                          | Dados e integrações                                               |
| ------------------- | ----------------------------------- | ----------------------------------------------------------------- |
| Desenvolvimento     | Implementação local.                | Banco local ou projeto de desenvolvimento; LLM falso por padrão.  |
| Preview/Homologação | Validar pull requests e integração. | Dados sintéticos; secrets próprios; API real opcional e limitada. |
| Produção            | Uso final.                          | Banco e credenciais exclusivos; logs e alertas ativos.            |

### 12.3 Pipeline de entrega

```text
Pull request
  → instalação reproduzível
  → lint
  → verificação de tipos
  → testes unitários
  → testes de integração
  → build
  → preview
  → revisão humana
  → merge em main
  → migrations compatíveis
  → deploy de produção
  → smoke tests
  → monitoramento
```

### 12.4 Estratégia de migration e rollback

- migrations são imutáveis depois de aplicadas e seguem ordem versionada;
- alterações incompatíveis usam estratégia **expandir → migrar → contrair**;
- o deploy da aplicação só ocorre após a fase de expansão compatível;
- falha em smoke test provoca rollback da aplicação para o artefato anterior;
- rollback de banco prefere migration corretiva, evitando apagar dados;
- restauração de backup é reservada para perda ou corrupção e deve ser ensaiada antes da entrega final.

### 12.5 Checklist de liberação

- gates de CI aprovados;
- migrations revisadas e testadas em cópia não produtiva;
- variáveis e secrets presentes, sem valores no repositório;
- RLS e papéis verificados;
- catálogo possui data e fonte dos preços;
- teste de geração, histórico e autorização executado;
- alertas para taxa de erro e duração do LLM ativos;
- plano de rollback e responsável pela liberação identificados.

## 13. Gerência de configuração

### 13.1 Itens de configuração

- código-fonte e lockfile;
- documentos de requisitos, arquitetura e UML;
- schemas de entrada e saída do LLM;
- prompts versionados;
- migrations e seeds sem dados pessoais;
- configuração de CI/CD;
- `.env.example` apenas com nomes e descrições;
- catálogo inicial e fontes de preços;
- casos e evidências de teste;
- artefatos de release e changelog.

### 13.2 Estratégia de versionamento

- Git como fonte única; branch `main` protegida;
- branches curtas por funcionalidade ou correção;
- pull request obrigatório com revisão de outro integrante;
- commits pequenos e descritivos, preferencialmente no padrão Conventional Commits;
- releases acadêmicas identificadas por tags SemVer (`v0.1.0`, `v1.0.0`);
- mudanças relevantes vinculadas ao RF/US correspondente no PR;
- arquivos gerados e dependências locais não são versionados, salvo artefatos exigidos para a entrega.

### 13.3 Gestão de mudanças

1. Registrar a mudança e os requisitos afetados.
2. Avaliar impacto em modelo, segurança, custo e testes.
3. Atualizar especificação e diagrama antes ou junto do código.
4. Implementar em branch curta.
5. Executar gates automatizados e revisão humana.
6. Atualizar changelog e rastreabilidade quando aplicável.
7. Integrar e observar o comportamento após o deploy.

Secrets são mantidos nos cofres da Vercel, Supabase e CI. Qualquer segredo exposto deve ser revogado e rotacionado; removê-lo do histórico não basta.

## 14. Estratégia de testes

### 14.1 Pirâmide e responsabilidades

| Nível         | Objetivo                                                            | Exemplos                                                                         | Execução                                     |
| ------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------- |
| Unitário      | Verificar regras isoladas e rápidas.                                | Validação do perfil, cálculo, moeda, arredondamento, transições de estado.       | Em todo commit/PR.                           |
| Integração    | Verificar contratos entre módulos e infraestrutura real controlada. | Repositórios + PostgreSQL, RLS, transação, adaptador do LLM falso/servidor stub. | Em todo PR.                                  |
| Contrato      | Detectar mudanças em APIs externas e schemas.                       | Resposta estruturada do LLM, autenticação, geração de URL assinada.              | PR e execução agendada para fornecedor real. |
| Sistema/E2E   | Validar jornadas completas pela interface.                          | Cadastro, projeto, geração, histórico, comparação e compartilhamento.            | PR crítico e antes de release.               |
| Não funcional | Verificar qualidades operacionais.                                  | Acessibilidade, segurança, carga, timeout, recuperação e usabilidade.            | Antes de release e periodicamente.           |

### 14.2 Casos de teste unitário

| ID    | Cenário                                 | Resultado                                                              |
| ----- | --------------------------------------- | ---------------------------------------------------------------------- |
| TU-01 | Perfil sem stack ou com carga negativa. | Rejeição com erros específicos.                                        |
| TU-02 | Item com quantidade e preço conhecidos. | Total reproduzível com regra de arredondamento definida.               |
| TU-03 | Alternativas em moedas diferentes.      | Comparação financeira bloqueada ou conversão explicitamente fornecida. |
| TU-04 | Transição `CONCLUIDA → PROCESSANDO`.    | Transição rejeitada.                                                   |
| TU-05 | Preço fora da vigência.                 | Preço não elegível.                                                    |

### 14.3 Casos de teste de integração

| ID    | Integração                | Cenário                                            | Evidência esperada                                 |
| ----- | ------------------------- | -------------------------------------------------- | -------------------------------------------------- |
| TI-01 | Auth + API + DB           | Usuário tenta ler projeto alheio.                  | HTTP 404/403 e nenhuma linha retornada.            |
| TI-02 | Recommendation + catálogo | Catálogo retorna serviços e preços vigentes.       | Somente candidatos ativos entram no contexto.      |
| TI-03 | Recommendation + LLM stub | Stub retorna JSON válido.                          | Alternativas convertidas para tipos internos.      |
| TI-04 | Recommendation + LLM stub | Stub retorna JSON inválido ou serviço inexistente. | Resposta rejeitada e status `FALHOU`.              |
| TI-05 | Aplicação + PostgreSQL    | Falha ao inserir um item no meio da gravação.      | Rollback de toda recomendação, sem dados parciais. |
| TI-06 | Histórico + DB            | Catálogo muda após recomendação concluída.         | Histórico mantém preço aplicado originalmente.     |
| TI-07 | Reports + Storage         | Gerar link e depois revogá-lo.                     | Link válido antes e negado depois da revogação.    |
| TI-08 | Catalog + DB              | Inserir nova vigência de preço.                    | Novo preço aplicável sem apagar o anterior.        |

### 14.4 Casos de teste de sistema

| ID    | Jornada                                       | Resultado esperado                                                     |
| ----- | --------------------------------------------- | ---------------------------------------------------------------------- |
| TS-01 | Cadastrar, autenticar e encerrar sessão.      | Sessão criada e invalidada corretamente.                               |
| TS-02 | Criar, editar e arquivar projeto.             | Lista e detalhes refletem cada ação.                                   |
| TS-03 | Preencher formulário com erros e corrigi-los. | Erros acessíveis, dados preservados e envio liberado após correção.    |
| TS-04 | Gerar recomendação de aplicação web pequena.  | Alternativa concluída com serviços válidos, premissas e custos.        |
| TS-05 | API de LLM excede timeout.                    | Mensagem recuperável, perfil preservado e nova tentativa disponível.   |
| TS-06 | Duplo clique em gerar.                        | Apenas uma solicitação lógica criada pela chave de idempotência.       |
| TS-07 | Comparar duas alternativas.                   | Critérios equivalentes apresentados lado a lado.                       |
| TS-08 | Consultar duas versões do mesmo projeto.      | Entradas e preços históricos permanecem distintos e corretos.          |
| TS-09 | Exportar PDF e abrir link compartilhado.      | Conteúdo corresponde à recomendação e não expõe dados extras da conta. |
| TS-10 | Administrador publica preço inválido.         | Publicação impedida com validação específica.                          |

### 14.5 Testes específicos da IA

O texto do LLM é não determinístico; portanto, os testes não devem exigir frases exatas. A validação será baseada em invariantes:

- saída atende ao schema versionado;
- todos os serviços referenciados existem na lista permitida;
- nenhuma alternativa viola orçamento ou restrição sem declarar a exceção;
- justificativas fazem referência a características presentes no perfil;
- custos retornados pelo modelo são ignorados e recalculados;
- prompts maliciosos inseridos na descrição do projeto não alteram o contrato nem expõem secrets;
- conjunto curado de cenários (“golden dataset”) é executado para detectar regressão de adequação, com revisão humana por rubrica.

### 14.6 Critérios de entrada e saída

**Entrada em homologação:** requisitos aprovados, migrations revisadas, unitários e integração verdes, build reproduzível e dados sintéticos disponíveis.

**Saída para produção:** zero defeito crítico ou alto aberto; jornadas Must aprovadas; autorização multiusuário validada; acessibilidade sem bloqueios críticos; timeout e rollback ensaiados; evidências anexadas à release.

## 15. Riscos técnicos e respostas

| Risco                             | Resposta planejada                                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| Alucinação ou serviço inexistente | Catálogo permitido, saída estruturada e validação de identificadores.               |
| Estimativa desatualizada          | Preço versionado, fonte e data-base visíveis; atualização administrativa periódica. |
| Custo excessivo do LLM            | Limite de tokens, contexto filtrado, rate limit, métricas e modelo alternativo.     |
| Vazamento entre usuários          | Verificação de propriedade, RLS e testes negativos de autorização.                  |
| Dependência do fornecedor de IA   | Porta `LlmGateway`, contrato interno estável e adaptadores substituíveis.           |
| Gravação parcial                  | Transação atômica e teste de falha intermediária.                                   |
| Deploy incompatível com o banco   | Migrations expand/contract e rollback do artefato.                                  |

## 16. Geração de código e Terraform

### 16.1 Limite do MVP

Terraform integra o MVP como **artefato gerado e validado**, não como executor de infraestrutura. O infrAI não solicita credenciais cloud, não mantém state e não executa `terraform plan` conectado, `apply` ou `destroy`.

As duas jornadas — ideia sem código e base existente — convergem para um Plano de Infraestrutura estruturado. A recomendação, a estimativa e os arquivos Terraform devem sempre derivar desse mesmo plano versionado.

### 16.2 Fluxo de geração

```text
Ideia sem código ──→ Better-T-Stack ───────┐
                                            ├─→ Plano de Infraestrutura
Base existente ────→ análise estática ─────┘
                                                → gerador Terraform
                                                → fmt + init sem backend + validate
                                                → pull request ou ZIP + manifesto + relatório
```

O LLM sugere uma saída estruturada com identificadores permitidos, mas não escreve arquivos no workspace final. A geração usa adaptadores e templates versionados, providers com restrições de versão e uma lista permitida de recursos.

### 16.3 Componentes

| Componente                    | Responsabilidade                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| Source Inspector              | Validar e resumir a Base de Código Existente sem executar scripts.                   |
| Better-T-Stack Adapter        | Planejar e gerar scaffolds compatíveis por contrato estruturado.                     |
| Infrastructure Plan Validator | Garantir que serviços, parâmetros e relações pertencem ao catálogo permitido.        |
| Terraform Module Catalog      | Manter módulos aprovados e versionados por provedor e padrão arquitetural.           |
| Terraform Generator           | Converter o Plano de Infraestrutura em configuração conhecida.                       |
| Terraform Validator           | Executar `fmt`, inicialização sem backend e `validate` com saída estruturada.        |
| Artifact Packager             | Produzir ZIP, manifesto de versões e relatório das decisões.                         |
| GitHub Adapter                | Resolver refs em SHAs, baixar archives temporários e publicar branch e pull request. |

### 16.4 Segurança da geração

- arquivos compactados terão limites de tamanho, quantidade, extensão e profundidade;
- caminhos absolutos, travessia de diretórios e links simbólicos inseguros serão rejeitados;
- dependências e scripts da base enviada não serão instalados nem executados;
- secrets conhecidos serão filtrados antes da composição do contexto da LLM;
- cada geração usará workspace temporário e isolado;
- nenhum state, credencial ou variável secreta será incluído no artefato;
- falha de validação impedirá o artefato de alcançar status concluído.
- installation tokens do GitHub serão emitidos sob demanda e nunca persistidos;
- a branch de entrega sempre partirá do SHA analisado e nunca será atualizada com force push;
- webhooks terão assinatura e identificador de entrega validados antes do processamento.

### 16.5 Modelo necessário

O modelo persistente deve evoluir para representar a origem e os artefatos sem confundir geração com implantação:

```text
Project.origin: GREENFIELD | EXISTING_CODEBASE
SourceSnapshot
InfrastructurePlan
ArtifactGeneration
GeneratedArtifact
```

`SourceSnapshot` guarda metadados e referência temporária ao arquivo recebido; `InfrastructurePlan` preserva a entrada estruturada do gerador; `ArtifactGeneration` registra versões e validações; `GeneratedArtifact` representa o download e sua expiração. Entidades de credencial, state e deployment continuam fora do MVP.

### 16.6 Evolução futura — implantação assistida

Depois que a geração estiver estável, uma capacidade separada poderá conectar uma conta cloud, executar `terraform plan`, exibir alterações e exigir aprovação explícita antes de `apply`. Essa fase exigirá identidade federada, credenciais temporárias, runner isolado, estado remoto, bloqueio de concorrência, auditoria e controles reforçados para operações destrutivas.

A primeira geração do MVP deve atender somente um provedor e um conjunto reduzido de arquiteturas. Suporte a múltiplas clouds e implantação será incremental após a validação do fluxo completo.

## 17. Conclusão

A modelagem proposta mantém limites verificáveis entre recomendação, geração e provisionamento. A persistência preserva snapshots, preços e planos aplicados, enquanto a arquitetura isola o comportamento probabilístico do LLM das regras determinísticas de custo, autorização e geração. Terraform é um artefato central do MVP; qualquer execução conectada permanece como evolução futura de Implantação Assistida.
