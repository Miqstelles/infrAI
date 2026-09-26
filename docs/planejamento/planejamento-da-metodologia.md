**INSTITUTO FEDERAL DE SÃO PAULO - CAMPUS HORTOLÂNDIA** Tecnologia em Análise e Desenvolvimento de Sistemas

Disciplina: PSI3

**infrAI - SISTEMA DE RECOMENDAÇÃO INTELIGENTE DE INFRAESTRUTURA EM NUVEM**

## **PLANEJAMENTO DA METODOLOGIA, ARQUITETURA, MODELAGEM E DESENVOLVIMENTO DE SOFTWARE COM FERRAMENTAS DE IA**

Integrantes: Enzo Rodrigues Miquéias Telles Joaquin Esteban

Hortolândia - SP 2026

1

# **infrAI - SISTEMA DE RECOMENDAÇÃO INTELIGENTE DE INFRAESTRUTURA EM NUVEM Planejamento da Metodologia e das Fases de Desenvolvimento com IA**

Trabalho apresentado à disciplina PSI3 do curso de Tecnologia em Análise e Desenvolvimento de Sistemas do Instituto Federal de São Paulo - Campus Hortolândia, como planejamento da metodologia, arquitetura, modelagem e desenvolvimento do projeto infrAI com apoio de ferramentas de inteligência artificial.

Professor: Carlos Eduardo Pagani

Hortolândia - SP 2026

2

## **1. Introdução**

O infrAI é uma aplicação web voltada à recomendação inteligente de infraestrutura em nuvem. O sistema recebe informações sobre o produto que o usuário pretende desenvolver, a stack tecnológica, o público estimado, o orçamento e os requisitos de escalabilidade, e utiliza essas informações para produzir uma recomendação de arquitetura, serviços de nuvem e estimativa de custos. O planejamento original do projeto também prevê comparação entre alternativas de provedores, autenticação, histórico de recomendações e exportação dos resultados.

Este documento define como as fases de arquitetura, modelagem, desenvolvimento, testes e revisão serão conduzidas com apoio de ferramentas de inteligência artificial. A proposta não substitui a engenharia de software tradicional por geração automática de código; a IA será utilizada como ferramenta de produtividade dentro de um processo controlado, rastreável e revisado pela equipe.

## **2. Metodologia proposta**

A metodologia adotada será híbrida, combinando Spec-Driven Development (SDD) de forma leve, desenvolvimento iterativo, testes automatizados, integração contínua e revisão humana obrigatória. A abordagem de SDD será utilizada principalmente para fornecer contexto estruturado aos agentes de IA antes da implementação.

Böckeler (2025) descreve SDD como uma abordagem em que uma especificação é elaborada antes do código e passa a orientar tanto o desenvolvedor quanto o agente de IA. A autora diferencia três níveis: spec-first, em que a especificação precede a implementação; spec-anchored, em que ela permanece e evolui junto com a funcionalidade; e spec-as-source, em que a especificação se torna o artefato primário e o código é derivado dela. Para o infrAI será adotado principalmente o modelo spec-anchored, pois ele mantém requisitos e decisões relevantes junto ao código sem transferir totalmente o controle da implementação para agentes generativos.

A estratégia também será proporcional ao tamanho da mudança. Especificações completas serão utilizadas para funcionalidades relevantes, como recomendação de infraestrutura, cálculo de custos e autenticação. Correções pequenas não deverão gerar uma cadeia extensa de documentos, evitando o excesso de formalismo apontado nas experiências com ferramentas SDD.

## **3. Estrutura de especificações**

3

As especificações serão versionadas no mesmo repositório do código para que desenvolvedores e ferramentas de IA utilizem a mesma fonte de contexto. Uma estrutura inicial sugerida é:

```
/docs
  project.md
  architecture.md
  data-model.md
  ai-guidelines.md
/specs
  /001-authentication
    requirements.md
    design.md
    tasks.md
  /002-cloud-recommendation
    requirements.md
    design.md
    tasks.md
  /003-cost-estimation
    requirements.md
    design.md
    tasks.md
```

O fluxo de referência será semelhante ao apresentado para o Kiro: Requirements -> Design -> Tasks. Cada requisito deverá ser rastreável até as tarefas de implementação. O repositório também manterá documentos de contexto global, como arquitetura, modelo de dados e regras de uso de IA.

## **4. Fase de levantamento e especificação de requisitos**

A primeira fase consolida os requisitos funcionais e não funcionais já levantados no planejamento do infrAI. O formulário de entrada deverá obter informações suficientes para que a recomendação seja tecnicamente justificável, incluindo tipo de produto, stack tecnológica, estimativa de usuários, orçamento, requisitos de escalabilidade e restrições específicas.

A IA poderá auxiliar na transformação de descrições de negócio em histórias de usuário, critérios de aceitação, cenários de erro e casos extremos. Entretanto, a aprovação final continuará sob responsabilidade da equipe. Um exemplo de especificação é:

```
US-01 - Informar características do projeto
```

```
Como desenvolvedor,
quero informar as características da aplicação que pretendo construir,
para receber uma recomendação adequada de infraestrutura.
```

```
Critérios de aceitação:
GIVEN que o usuário esteja autenticado
WHEN preencher as informações obrigatórias do projeto
AND solicitar uma recomendação
THEN o sistema deverá gerar uma recomendação de infraestrutura.
```

4

Ferramentas candidatas nesta fase incluem GitHub Spec Kit, Kiro, ChatGPT, Claude e GitHub Copilot. Elas poderão ser utilizadas para identificar ambiguidades, requisitos ausentes e critérios de aceitação incompletos, sempre com validação humana.

## **5. Fase de arquitetura de software**

Para o escopo atual do projeto, será utilizado um frontend Next.js e uma API NestJS no mesmo workspace pnpm, apoiados por Supabase/PostgreSQL. A API continuará como monólito modular; não há justificativa técnica para introduzir microserviços ou Nx no MVP, pois isso aumentaria a complexidade operacional sem benefício proporcional ao problema acadêmico. A aplicação será organizada de forma que integração GitHub, recomendação, cálculo de custos e persistência permaneçam claramente separados.

<!-- Start of picture text -->

Aplicagao Next.js<br>Interface + camada de aplicacao<br>Supabase Recommendation Enging Cost Engine<br>PostgreSQL + Auth<br>Base de conhecimentd Tabela de precos<br>Cloud Services API de LLM de referéncia<br><!-- End of picture text -->

_Figura 1 - Arquitetura lógica proposta para o infrAI._

A responsabilidade do modelo de linguagem será interpretar o contexto, selecionar alternativas e justificar recomendações. O cálculo financeiro deverá permanecer determinístico e baseado em uma tabela de preços controlada pela aplicação. Essa separação reduz o risco de valores incorretos ou inventados pelo modelo e permite testar o componente de custos independentemente do LLM.

```
Dados do usuário
      ↓
Validação
      ↓
Consulta à base de serviços
      ↓
```

5

```
Construção do contexto
      ↓
LLM -> resposta estruturada
      ↓
Validação de schema
      ↓
Cost Engine determinístico
      ↓
Persistência e apresentação
```

## **6. Arquitetura do componente de inteligência artificial**

O artigo AI Compute Architecture and Evolution Trends propõe um modelo conceitual de sete camadas para sistemas de IA: Physical Layer, Link Layer, Neural Network Layer, Context Layer, Agent Layer, Orchestrator Layer e Application Layer. O infrAI não implementará todas essas camadas diretamente, mas o modelo ajuda a organizar as responsabilidades do componente de IA.

### **6.1 Application Layer**

Corresponde às funcionalidades visíveis ao usuário: formulário guiado, painel de resultados, histórico de recomendações, comparação de alternativas e exportação. É onde as capacidades de IA são transformadas em funcionalidades concretas do produto.

### **6.2 Context Layer**

Será a camada mais importante para a qualidade das recomendações. O contexto enviado ao modelo deverá ser construído dinamicamente a partir das informações fornecidas pelo usuário, catálogo de serviços, características dos provedores, preços de referência e regras arquiteturais. A qualidade do resultado dependerá mais da seleção e estruturação dessas informações do que de um prompt genérico excessivamente longo.

```
context = {
  product,
  stack,
  expectedUsers,
  budget,
  requirements,
  availableServices,
  pricingReferences
}
```

### **6.3 Agent Layer e Orchestrator Layer**

Uma evolução futura poderia utilizar agentes especializados para consultar catálogos de provedores, analisar preços ou montar alternativas arquiteturais. Entretanto, o MVP utilizará uma pipeline controlada e previsível. A introdução prematura de múltiplos agentes aumentaria a complexidade, o custo e a superfície de falhas sem ser necessária para validar a proposta principal do projeto.

### **6.4 Evolução futura: implantação assistida com Terraform**

O MVP permanecerá limitado à recomendação, comparação e estimativa de custos, sem receber credenciais dos provedores e sem criar recursos. Após a validação dessa etapa, o projeto poderá incorporar um fluxo independente de implantação assistida com Terraform.

Nesse fluxo futuro, a saída estruturada da recomendação não será executada diretamente. Ela servirá como entrada para módulos Terraform previamente aprovados e versionados. A configuração resultante deverá passar por formatação, validação, análise de segurança e `terraform plan`. O usuário visualizará inclusões, alterações, exclusões e custos antes de autorizar explicitamente o `terraform apply`.

A execução deverá ocorrer em ambiente isolado, fora do processo web, com estado remoto e bloqueio de concorrência. A integração com AWS, Azure ou Google Cloud deverá utilizar identidade federada e credenciais temporárias de menor privilégio, evitando o armazenamento de chaves permanentes. Operações destrutivas exigirão aprovação reforçada e permanecerão desabilitadas na primeira versão dessa evolução.

Portanto, Terraform é uma direção de produto documentada, mas não compõe os requisitos, o cronograma, os testes nem os critérios de aceite da entrega atual.

6

## **7. Fase de modelagem de dados e base de conhecimento**

A modelagem deverá representar usuários, projetos, recomendações, provedores, serviços de nuvem, preços e relacionamentos entre recomendações e serviços. Uma estrutura conceitual inicial inclui as entidades User, Project, Recommendation, CloudProvider, CloudService, ServicePrice e RecommendationService.

```
User
 └── 1:N Project
       └── 1:N Recommendation
             └── N:N CloudService
                       │
                       N:1
                 CloudProvider
```

A entidade CloudService deverá armazenar atributos operacionais e também dados úteis para contexto do LLM. Além de nome, categoria, modelo de cobrança e preço mínimo, poderão ser registrados casos de uso, vantagens, limitações, perfil recomendado, características de escalabilidade, região e data de atualização do preço.

A IA poderá sugerir entidades, relacionamentos, normalização, scripts SQL e dados de teste, mas nenhuma migration gerada automaticamente será aplicada sem revisão. O fluxo obrigatório será: sugestão pela IA -> revisão do desenvolvedor -> criação da migration -> teste -> merge.

## **8. Fase de desenvolvimento**

O desenvolvimento será dividido em funcionalidades pequenas, permitindo revisão incremental e menor risco de alterações geradas por agentes. Uma decomposição inicial é:

- Autenticação e cadastro de usuários

- Cadastro e edição de projetos

- Formulário de requisitos de infraestrutura

- Catálogo e base de conhecimento de cloud services

- Recommendation Engine

- Cost Engine

- Histórico de recomendações

- Exportação em PDF ou link compartilhável

Para cada funcionalidade será seguido o ciclo: criar ou atualizar a especificação; revisar critérios de aceitação; produzir o design técnico; dividir o trabalho em tarefas; implementar; gerar e executar testes; revisar o código; executar CI; e somente então integrar a mudança.

Ferramentas como Claude Code, Cursor e GitHub Copilot poderão receber como contexto os documentos de arquitetura, modelo de dados e especificações da funcionalidade.

7

Essa abordagem evita comandos genéricos do tipo "faça a funcionalidade" e reduz a chance de decisões incoerentes com o restante do projeto.

## **9. Estratégia de testes com IA**

O projeto não adotará TDD executado cegamente por agentes como regra obrigatória. O experimento descrito por Böckeler (2026) não encontrou diferença claramente favorável ao TDD dentro do agent loop; em várias execuções as soluções sem TDD foram avaliadas ligeiramente melhor em design e qualidade dos testes, e não houve diferença significativa nos mutation scores. A própria autora destaca que a amostra é pequena e não permite uma conclusão definitiva.

Um ponto relevante do experimento foi a observação de que execuções não-TDD e test-first frequentemente estruturaram arquitetura, tipos, contratos e casos extremos antes da implementação. Por isso, o infrAI priorizará uma etapa explícita de design e utilizará testes como mecanismo de validação, regressão e qualidade, sem assumir que o simples ciclo redgreen conduz automaticamente a um melhor resultado quando o próprio agente escreve, executa e interpreta o teste.

A estratégia base será: SPEC -> DESIGN -> IMPLEMENTAÇÃO -> TESTES AUTOMATIZADOS -> REVISÃO. Para funcionalidades críticas poderá ser utilizado testfirst com critérios de aceitação antes da implementação.

A IA poderá gerar testes unitários, cenários extremos, mocks e testes E2E. As tecnologias candidatas são Vitest, React Testing Library e Playwright. As assertions, os critérios de sucesso e os cenários de segurança deverão ser revisados por um integrante do grupo.

## **10. Revisão, qualidade e integração contínua**

Código produzido com apoio de IA terá exatamente os mesmos critérios de qualidade de código escrito manualmente. O pipeline mínimo de validação será:

```
Código assistido por IA
      ↓
TypeScript strict
      ↓
ESLint
      ↓
Testes unitários / integração
      ↓
Testes E2E
      ↓
Build
      ↓
Revisão humana
      ↓
Merge
```

8

A IA poderá atuar como revisor complementar antes do pull request, procurando duplicações, violações de arquitetura, tratamento incompleto de erros, problemas de tipos e possíveis vulnerabilidades. A decisão final de merge continuará sendo humana.

## **11. Segurança e governança do uso de IA**

O projeto manterá regras explícitas para evitar que ferramentas generativas introduzam riscos de segurança ou comportamento não determinístico. Essas regras serão documentadas em ai-guidelines.md e deverão ser aplicadas em todas as funcionalidades.

- Nunca enviar secrets, chaves de API ou credenciais para modelos ou ferramentas externas.

- Manter chaves e integrações com provedores exclusivamente no backend.

- Não executar código ou migrations geradas por IA sem revisão.

- Validar todas as entradas fornecidas pelo usuário.

- Exigir saída estruturada do LLM e validá-la por schema.

- Não utilizar valores de preço inventados ou calculados livremente pelo modelo.

- Registrar a data e a origem das tabelas de preço utilizadas nas estimativas.

- Executar testes e build antes de aceitar alterações produzidas por agentes.

A saída do modelo deverá utilizar contrato estruturado. Em TypeScript, bibliotecas

como Zod poderão validar o JSON antes de qualquer persistência ou cálculo, impedindo que respostas malformadas avancem pelo sistema.

## **12. Ferramentas planejadas**

| Fase                   | Ferramentas                                    | Uso da IA                                                                 |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------- |
| Requisitos             | Kiro / Spec Kit / ChatGPT / Claude             | Refino de requisitos, critérios de<br>aceitação e casos extremos          |
| Arquitetura            | ChatGPT / Claude / Mermaid                     | Avaliação de alternativas, ADRs e<br>diagramas                            |
| Prototipação           | Figma                                          | Apoio à criação e refinamento das<br>interfaces                           |
| Modelagem              | Supabase / PostgreSQL / Mermaid                | Sugestão e revisão do modelo de<br>dados e dados de teste                 |
| Scaffolding de projeto | Better-T-Stack Stack Builder / CLI             | Geração de um modelo inicial quando a<br>stack recomendada for compatível |
| Desenvolvimento        | VS Code / Copilot / Claude Code /<br>Cursor    | Implementação assistida com<br>contexto das specs                         |
| Testes                 | Vitest / React Testing Library /<br>Playwright | Geração de cenários, mocks e testes                                       |
| Qualidade              | TypeScript / ESLint / GitHub<br>Actions        | Revisão complementar e automação<br>do pipeline                           |
| Documentação           | Markdown / Mermaid / IA                        | Atualização de documentação<br>técnica e decisões                         |
| Deploy                 | Vercel / Supabase                              | Apoio à análise de falhas e<br>configuração                               |

O Better-T-Stack poderá converter uma combinação tecnológica compatível em um scaffold inicial, reduzindo a configuração manual de projetos TypeScript. A ferramenta suporta, entre outras opções, Next.js, PostgreSQL e Supabase como configuração para PostgreSQL. NestJS não integra atualmente sua lista de backends; portanto, essa camada deverá ser criada e conectada manualmente quando fizer parte da stack recomendada. O scaffold continuará sujeito a revisão, testes e aos mesmos gates de qualidade definidos para o restante do projeto.

9

## **13. Plano de execução por fases**

O uso das ferramentas de IA será incorporado ao cronograma já definido para o projeto, sem alterar as responsabilidades principais do grupo. O planejamento por fase é apresentado a seguir:

| Período     | Fase                         | Entregáveis                                                  | Uso de IA                                                    | Validação                                        |
| ----------- | ---------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------ |
| 07/09-20/09 | Requisitos e<br>prototipação | Specs, critérios de<br>aceitação e telas                     | Refino de requisitos,<br>user stories e revisão de<br>fluxos | Revisão do grupo e<br>aderência ao escopo        |
| 21/09-04/10 | Modelagem                    | Modelo de dados e base<br>de conhecimento                    | Sugestão de schema,<br>relacionamentos e dados<br>de teste   | Revisão de migrations e<br>integridade do banco  |
| 05/10-25/10 | Desenvolvimento e IA         | Frontend, backend,<br>recommendation engine<br>e cost engine | Coding assistido,<br>documentação e geração<br>de testes     | Lint, TypeScript, testes,<br>build e code review |
| 26/10-01/11 | Testes e correções           | Relatório de testes e<br>correções                           | Geração de cenários<br>extremos e revisão de<br>falhas       | Testes funcionais e de<br>usabilidade            |
| 02/11-08/11 | Documentação e<br>entrega    | Documentação final e<br>apresentação                         | Apoio à revisão textual<br>e consolidação técnica            | Revisão final do grupo e<br>professor            |

## **14. Fluxo final da metodologia**

<!-- Start of picture text -->

Problema / Feature<br>Especificacao<br>(requisitos + critérios)<br>Design<br>(arquitetura + modelo)<br>Desenvolvimento<br>assistido por IA<br>Testes<br>automatizados<br>Revisao<br>1A + humana<br>Cl / Build<br>Deploy<br><!-- End of picture text -->

10

_Figura 2 - Fluxo de desenvolvimento assistido por IA adotado pelo projeto._

O fluxo mantém a IA dentro do ciclo de engenharia, mas não fora dos mecanismos tradicionais de controle. Especificações e arquitetura fornecem contexto; agentes aceleram implementação e documentação; testes e integração contínua verificam regressões; e a revisão humana mantém a responsabilidade técnica sobre o produto.

## **15. Conclusão**

O uso de inteligência artificial no desenvolvimento do infrAI será orientado por produtividade, rastreabilidade e controle. O SDD será empregado de forma leve e principalmente spec-anchored para preservar o contexto das funcionalidades sem gerar documentação excessiva. A arquitetura continuará simples e modular, com separação explícita entre interpretação pelo LLM, regras determinísticas, cálculo de custos e persistência.

Na etapa de testes, a equipe não assumirá que TDD automatizado por agentes é suficiente para produzir melhor design. O processo priorizará especificação e design antes da implementação, testes automatizados como mecanismo de regressão e revisão humana dos critérios verificados. Da mesma forma, a adoção de conceitos de Context Layer, Agent Layer e Orchestrator Layer será proporcional ao escopo: o MVP concentrará esforços em context engineering e em uma pipeline controlada antes de considerar arquiteturas multiagente.

Dessa forma, a IA será utilizada como ferramenta de apoio ao levantamento de requisitos, arquitetura, modelagem, implementação, testes, revisão e documentação, enquanto as decisões arquiteturais, a validação do resultado e a responsabilidade pela qualidade do software permanecem com a equipe do projeto. A implantação assistida por Terraform permanece registrada como evolução posterior à validação do MVP e deverá possuir especificação, controles de segurança e critérios de aceite próprios antes de ser implementada.

## **16. Referências**

BÖCKELER, Birgitta. Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl. Martin Fowler, 15 out. 2025. Disponível em: https://martinfowler.com/articles/exploring-gen-ai/sdd-3tools.html. Acesso em: 31 ago. 2026.

BÖCKELER, Birgitta. TDD inside the agent loop - theater or actual value? Martin Fowler, 2026. Disponível em: https://martinfowler.com/articles/exploring-gen-ai/tdd-in-the-agent-loop.html. Acesso em: 31 ago. 2026.

AI COMPUTE ARCHITECTURE AND EVOLUTION TRENDS. arXiv:2508.21394, 2025. Disponível em: https://arxiv.org/abs/2508.21394. Acesso em: 31 ago. 2026.

11
