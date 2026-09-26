**INSTITUTO FEDERAL DE SÃO PAULO – CAMPUS HORTOLÂNDIA Tecnologia em Análise e Desenvolvimento de Sistemas**

Disciplina: PSI3

Professor: Carlos Eduardo Pagani

# **infrAI — SISTEMA DE RECOMENDAÇÃO INTELIGENTE DE INFRAESTRUTURA EM NUVEM**

Integrantes: Enzo Rodrigues Miquéias Telles Joaquin Esteban

2026

Hortolândia – SP

# **infrAI — SISTEMA DE RECOMENDAÇÃO INTELIGENTE DE INFRAESTRUTURA EM NUVEM**

Planejamento do Projeto – Entrega Parcial

Trabalho apresentado à disciplina PSI3 do curso de Tecnologia em Análise e Desenvolvimento de Sistemas do Instituto Federal de São Paulo – Campus Hortolândia, como parte dos requisitos parciais para avaliação.

Professor: Carlos Eduardo Pagani

Hortolândia – SP 2026

# **1. Identificação do Projeto**

**1.1 Título do Projeto:** infrAI — Sistema de recomendação inteligente de infraestrutura em nuvem.

**1.2 Área de Aplicação:** Computação em Nuvem, Infraestrutura de TI e DevOps.

**1.3 Nome do grupo:** infrAI Team — Enzo Rodrigues, Miquéias Telles e Joaquin Esteban.

## **1.4 Resumo do Projeto:**

Escolher e codificar a infraestrutura de nuvem adequada tornou-se um problema real para desenvolvedores e pequenas equipes: apenas a AWS oferece mais de 200 serviços, e a combinação incorreta de recursos resulta em custos inesperados, baixo desempenho e retrabalho. Segundo o relatório Flexera 2026 State of the Cloud, cerca de 29% dos gastos em nuvem são desperdiçados, e 85% das organizações apontam o gerenciamento de custos como seu principal desafio. O infrAI atende dois pontos de partida: o usuário pode descrever uma ideia sem código para receber um novo projeto gerado com Better-T-Stack, ou fornecer uma base existente para análise estática. Nos dois casos, o sistema recomenda a arquitetura, estima custos e entrega um pacote com código Terraform validado, sem provisionar recursos automaticamente.

# **2. Tema, Problema e Pesquisa**

**2.1 Tema:** recomendação automatizada de infraestrutura em nuvem com apoio de inteligência artificial.

**2.2 Problema:** como auxiliar desenvolvedores e pequenas equipes, que não possuem especialistas em infraestrutura, a escolher uma arquitetura de nuvem adequada ao seu produto e à sua stack, evitando superprovisionamento, custos imprevisíveis e decisões técnicas equivocadas?

**2.3 Pesquisa realizada:** o grupo levantou dados de mercado e analisou ferramentas existentes. O desperdício de gastos em nuvem subiu para 29% em 2026, revertendo cinco anos de queda (FLEXERA, 2026), sendo a computação ociosa (35%) e o superprovisionamento de instâncias (25%) as principais causas. Também foram analisadas soluções existentes: o AWS Well-Architected Tool e o Azure Advisor avaliam arquiteturas e geram recomendações, porém atuam sobre recursos já implantados e são restritos a um único provedor. Não foi identificada uma ferramenta acessível, em português, que recomende a infraestrutura antes do

provisionamento, a partir da descrição do produto e da stack — lacuna que o infrAI pretende preencher.

# **3. Justificativa**

A adoção da computação em nuvem cresceu rapidamente, mas a complexidade cresceu junto. Plataformas como AWS, Azure e Google Cloud oferecem centenas de serviços com nomes semelhantes, modelos de cobrança distintos e configurações que exigem conhecimento especializado. Para equipes pequenas, startups e estudantes, essa complexidade se traduz em decisões erradas na origem: instâncias maiores do que o necessário, serviços redundantes e faturas imprevisíveis.

Os números confirmam a relevância do problema. De acordo com o relatório Flexera 2026 State of the Cloud, elaborado com 753 tomadores de decisão, o desperdício estimado de gastos em nuvem atingiu 29%, o primeiro aumento em cinco anos, enquanto 85% das organizações citam o gerenciamento de custos como principal desafio. Grande parte desse desperdício nasce de escolhas iniciais inadequadas: recursos ociosos e superprovisionados respondem, juntos, por cerca de 60% do desperdício total.

As ferramentas existentes não resolvem o problema para esse público. O AWS WellArchitected Tool e o Azure Advisor são voltados a arquiteturas já implantadas, exigem conhecimento prévio dos serviços e funcionam apenas dentro do ecossistema de um único provedor. O infrAI se diferencia por atuar na fase de planejamento: o usuário descreve seu produto e sua stack em linguagem natural, e o sistema devolve uma recomendação de infraestrutura fundamentada, comparável entre provedores e com estimativa de custos.

Do ponto de vista acadêmico, o projeto integra conceitos centrais do curso de ADS — desenvolvimento web, banco de dados, engenharia de requisitos, arquitetura de software e computação em nuvem — além de aplicar inteligência artificial generativa a um problema concreto. Do ponto de vista social e tecnológico, democratiza um conhecimento hoje restrito a especialistas em cloud, reduzindo a barreira de entrada para novos desenvolvedores e pequenos negócios.

# **4. Objetivos**

**4.1 Objetivo Geral:** desenvolver uma aplicação web que transforme a descrição de um produto ou uma base de código existente em uma recomendação personalizada de infraestrutura, uma estimativa de custos e um artefato baixável com código Terraform validado.

## **4.2 Objetivos Específicos:**

- Levantar e documentar os requisitos funcionais e não funcionais da aplicação, definindo as perguntas que orientarão a coleta de informações do usuário (tipo de produto, stack, público estimado, orçamento e requisitos de escalabilidade).

- Modelar e implementar o banco de dados e a base de conhecimento de serviços de nuvem (computação, banco de dados, armazenamento, rede e hospedagem) dos principais provedores.

- Desenvolver a interface web com formulário guiado de entrada e painel de visualização da infraestrutura recomendada.

- Integrar um modelo de inteligência artificial generativa para interpretar as respostas do usuário e compor a recomendação de infraestrutura com justificativas.

- Gerar projetos TypeScript compatíveis por meio da API programática do Better-T-Stack e incorporar a infraestrutura recomendada.

- Analisar estaticamente bases existentes, sem executar código enviado, e devolvê-las com uma pasta Terraform e relatório das alterações.

- Formatar e validar a configuração Terraform antes de disponibilizar o artefato, sem executar `terraform apply`.

- Realizar testes funcionais e de usabilidade, validando as recomendações geradas em cenários reais de uso.

# **5. Escopo do Projeto**

## **Inclui:**

- Aplicação web responsiva com formulário guiado para coleta das informações do produto e da stack.

- Geração de recomendação de infraestrutura com serviços sugeridos, arquitetura proposta e estimativa de custos mensais.

- Comparação entre alternativas de provedores (ex.: AWS, hospedagem gerenciada, VPS).

- Cadastro e autenticação de usuários com histórico de recomendações geradas.

- Exportação da recomendação em formato legível (PDF ou link compartilhável).

- Geração de uma nova base de aplicação com Better-T-Stack para usuários que começam sem código.

- Recebimento de uma cópia compactada de base existente para análise estática.

- Integração por GitHub App para selecionar repositório e branch sem envio manual de ZIP.

- Entrega do Terraform em branch isolada e pull request para revisão, mantendo ZIP como alternativa.

- Geração e download de pacote Terraform coerente com a recomendação e a estimativa.

## **Exclui:**

- Provisionamento automático da infraestrutura recomendada: o sistema gera o código, mas não executa `terraform apply` nem solicita credenciais cloud.

- Monitoramento de recursos em produção e otimização de infraestruturas já existentes.

- Integração com APIs de faturamento dos provedores para preços em tempo real (serão utilizadas tabelas de preços de referência).

- Aplicativo móvel nativo.

## **Evolução futura planejada:**

O código Terraform integra o MVP como artefato baixável. Após essa geração ser validada, o infrAI poderá incorporar **implantação assistida**: conexão federada com provedores, `terraform plan` conectado, apresentação das mudanças, aprovação explícita e aplicação em runner isolado. Essa evolução deverá tratar separadamente credenciais temporárias, estado remoto, bloqueio de concorrência, auditoria e proteção especial para operações destrutivas.

# **6. Cronograma de Execução**

O cronograma inicial considera o período entre a entrega parcial (agosto/2026) e a entrega final prevista para o início de novembro de 2026.

| **Semana**            | **Atividade**                                                                 | **Responsável** | **Status**      |
| --------------------- | ----------------------------------------------------------------------------- | --------------- | --------------- |
| 1–2 (24/08–<br>06/09) | Definição do tema, pesquisa de mercado e<br>elaboração do planejamento        | Grupo           | Concluído       |
| 3–4 (07/09–<br>20/09) | Levantamento de requisitos e prototipação das<br>telas                        | Enzo            | Em<br>andamento |
| 5–6 (21/09–<br>04/10) | Modelagem do banco de dados e da base de<br>conhecimento de serviços de nuvem | Miquéias        | Pendente        |
| 7–9 (05/10–<br>25/10) | Desenvolvimento do frontend, backend e<br>integração com a API de IA          | Grupo           | Pendente        |
| 10 (26/10–<br>01/11)  | Testes funcionais, testes de usabilidade e<br>correções                       | Joaquin         | Pendente        |
| 11 (02/11–<br>08/11)  | Documentação final, preparação da<br>apresentação e entrega                   | Grupo           | Pendente        |

# **7. Mapa de Stakeholders**

| **Stakeholder**                                 | **Papel**                    | **Interesse** | **Influência** | **Estratégia de**<br>**Comunicação**          |
| ----------------------------------------------- | ---------------------------- | ------------- | -------------- | --------------------------------------------- |
| Professor Carlos<br>Eduardo Pagani              | Orientador                   | Alto          | Alto           | Acompanhamento em<br>aula e entregas parciais |
| Integrantes do<br>grupo                         | Equipe de<br>desenvolvimento | Alto          | Alto           | Reuniões semanais e<br>comunicação contínua   |
| Usuários finais<br>(devs e pequenas<br>equipes) | Cliente / público-<br>alvo   | Alto          | Médio          | Testes de usabilidade e<br>coleta de feedback |

| **Stakeholder**              | **Papel**   | **Interesse** | **Influência** | **Estratégia de**<br>**Comunicação** |
| ---------------------------- | ----------- | ------------- | -------------- | ------------------------------------ |
| IFSP – Campus<br>Hortolândia | Instituição | Médio         | Médio          | Entrega formal da<br>documentação    |

# **8. Matriz RACI**

| **Atividade**               | **R**<br>**(Responsável**<br>**)** | **A**<br>**(Aprovador)** | **C**<br>**(Consultado)** | **I (Informado)** |
| --------------------------- | ---------------------------------- | ------------------------ | ------------------------- | ----------------- |
| Levantamento de requisitos  | Enzo                               | Professor                | Grupo                     | Usuários          |
| Modelagem do banco de dados | Miquéias                           | Professor                | Enzo                      | Grupo             |
| Desenvolvimento do frontend | Enzo                               | Grupo                    | Joaquin                   | Professor         |
| Integração com IA (backend) | Joaquin                            | Grupo                    | Enzo                      | Professor         |
| Testes e validação          | Joaquin                            | Professor                | Grupo                     | Usuários          |
| Documentação e apresentação | Grupo                              | Professor                | —                         | IFSP              |

# **9. Plano de Riscos**

| **Risco**                                                        | **Probabilidad**<br>**e** | **Impacto** | **Ação Preventiva**                                           | **Plano de**<br>**Contingência**                            |
| ---------------------------------------------------------------- | ------------------------- | ----------- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| Atraso nas entregas<br>por conciliação com<br>outras disciplinas | Média                     | Alto        | Cronograma com<br>folga e reuniões<br>semanais                | Redistribuição de<br>tarefas entre o grupo                  |
| Custo da API de IA<br>acima do previsto                          | Média                     | Médio       | Uso de camada<br>gratuita e limite de<br>requisições          | Troca por modelo de<br>menor custo ou cache<br>de respostas |
| Recomendações<br>imprecisas geradas<br>pela IA                   | Média                     | Alto        | Base de<br>conhecimento curada<br>e prompts validados         | Revisão manual das<br>regras e ajuste dos<br>prompts        |
| Desatualização dos<br>preços dos provedores                      | Alta                      | Médio       | Tabelas de referência<br>com data de coleta                   | Aviso de estimativa e<br>atualização periódica              |
| Indisponibilidade de<br>um integrante                            | Baixa                     | Alto        | Documentação<br>compartilhada e<br>versionamento no<br>GitHub | Reatribuição das<br>tarefas críticas                        |

# **10. Recursos Necessários**

**Hardware:** notebooks/computadores pessoais dos integrantes para desenvolvimento e testes.

**Software e ferramentas:** Visual Studio Code (editor de código); Git e GitHub (versionamento e colaboração); GitHub App (acesso seletivo a repositórios e entrega por pull request); Figma (prototipação de telas); Next.js com TypeScript (frontend); NestJS com TypeScript (API); workspace pnpm; Prisma ORM; Supabase (PostgreSQL e autenticação); API de modelo de linguagem para geração das recomendações estruturadas; API programática do Better-T-Stack para scaffolds TypeScript; Terraform CLI para formatação e validação; Vercel para o frontend e plataforma Node.js ainda a selecionar para a API.

O Better-T-Stack será o gerador de aplicação da jornada sem código, chamado por contrato estruturado e somente para combinações compatíveis. Ele não gera o Terraform: após o scaffold, o infrAI acrescenta seu próprio pacote de infraestrutura. Como NestJS não consta atualmente entre os backends suportados, essa combinação não será prometida pela jornada automatizada enquanto não houver um adaptador próprio.

**Ambientes:** ambiente de desenvolvimento local, frontend de homologação/produção na Vercel, API NestJS em plataforma Node.js com HTTPS, Supabase gerenciado e ambiente acadêmico (Moodle IFSP) para entregas.

**Recursos financeiros:** o projeto utilizará prioritariamente camadas gratuitas (Supabase Free, Vercel Hobby, créditos de API); eventual custo com API de IA será rateado entre os integrantes.

# **11. Referências**

AMAZON WEB SERVICES. AWS Well-Architected Tool. Seattle: AWS, 2026. Disponível em: https://aws.amazon.com/well-architected-tool/. Acesso em: 24 ago. 2026.

BETTER-T-STACK. Quick Start. Disponível em: https://www.better-t-stack.dev/docs. Acesso em: 21 set. 2026.

DIGITALOCEAN. Why is AWS Complicated for Devs? Understanding Major Factors. New York: DigitalOcean, 2025. Disponível em: https://www.digitalocean.com/resources/articles/aws-complicated. Acesso em: 24 ago. 2026.

FLEXERA. 2026 State of the Cloud Report. Itasca: Flexera, 2026. Disponível em: https://info.flexera.com/CM-REPORT-State-of-the-Cloud. Acesso em: 24 ago. 2026.

IFSP. Manual de Normalização de Trabalhos Acadêmicos. São Paulo: IFSP, 2024.

MICROSOFT. Azure Well-Architected Framework. Redmond: Microsoft, 2026. Disponível em: https://azure.microsoft.com/pt-br/solutions/cloud-enablement/well-architected/. Acesso em: 24 ago. 2026.

TECHINFORMED. AI workloads drive estimated cloud waste to 29%. London: TechInformed, 2026. Disponível em: https://techinformed.com/ai-workloads-drive-estimated-cloud-wasteto-29/. Acesso em: 24 ago. 2026.
