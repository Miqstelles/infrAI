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

Escolher a infraestrutura de nuvem adequada tornou-se um problema real para desenvolvedores e pequenas equipes: apenas a AWS oferece mais de 200 serviços, e a combinação incorreta de recursos resulta em custos inesperados, baixo desempenho e retrabalho. Segundo o relatório Flexera 2026 State of the Cloud, cerca de 29% dos gastos em nuvem são desperdiçados, e 85% das organizações apontam o gerenciamento de custos como seu principal desafio. O infrAI propõe uma aplicação web na qual o usuário descreve o produto que deseja desenvolver e a stack tecnológica que pretende utilizar; a partir dessas informações, coletadas por meio de um formulário guiado, o sistema gera uma recomendação de infraestrutura personalizada, indicando serviços, provedores, arquitetura sugerida e estimativa de custos, ajudando o usuário a tomar decisões de infraestrutura de forma consciente antes de provisionar qualquer recurso. 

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

**4.1 Objetivo Geral:** desenvolver uma aplicação web que, a partir da descrição do produto e da stack tecnológica informadas pelo usuário, gere uma recomendação personalizada de infraestrutura em nuvem, contemplando serviços sugeridos, arquitetura e estimativa de custos. 

## **4.2 Objetivos Específicos:** 

- Levantar e documentar os requisitos funcionais e não funcionais da aplicação, definindo as perguntas que orientarão a coleta de informações do usuário (tipo de produto, stack, público estimado, orçamento e requisitos de escalabilidade). 

- Modelar e implementar o banco de dados e a base de conhecimento de serviços de nuvem (computação, banco de dados, armazenamento, rede e hospedagem) dos principais provedores. 

- Desenvolver a interface web com formulário guiado de entrada e painel de visualização da infraestrutura recomendada. 

- Integrar um modelo de inteligência artificial generativa para interpretar as respostas do usuário e compor a recomendação de infraestrutura com justificativas. 

- Realizar testes funcionais e de usabilidade, validando as recomendações geradas em cenários reais de uso. 

# **5. Escopo do Projeto** 

## **Inclui:** 

- Aplicação web responsiva com formulário guiado para coleta das informações do produto e da stack. 

- Geração de recomendação de infraestrutura com serviços sugeridos, arquitetura proposta e estimativa de custos mensais. 

- Comparação entre alternativas de provedores (ex.: AWS, hospedagem gerenciada, VPS). 

- Cadastro e autenticação de usuários com histórico de recomendações geradas. 

- Exportação da recomendação em formato legível (PDF ou link compartilhável). 

## **Exclui:** 

- Provisionamento automático da infraestrutura recomendada (a ferramenta recomenda, mas não cria recursos nos provedores). 

- Monitoramento de recursos em produção e otimização de infraestruturas já existentes. 

- Integração com APIs de faturamento dos provedores para preços em tempo real (serão utilizadas tabelas de preços de referência). 

- Aplicativo móvel nativo. 

## **Evolução futura planejada:** 

Após a validação do MVP, o infrAI poderá incorporar implantação assistida com Terraform. Nessa evolução, uma alternativa recomendada poderá ser convertida em módulos de infraestrutura como código previamente revisados. O fluxo deverá executar validação e `terraform plan`, apresentar ao usuário os recursos que serão criados, alterados ou removidos e exigir aprovação explícita antes de qualquer `terraform apply`. 

Essa capacidade não integra o escopo nem os critérios de aceite do MVP atual. A fase futura deverá tratar separadamente autenticação federada com os provedores de nuvem, credenciais temporárias, isolamento da execução, estado remoto, bloqueio de concorrência, auditoria e proteção especial para operações destrutivas. 

# **6. Cronograma de Execução** 

O cronograma inicial considera o período entre a entrega parcial (agosto/2026) e a entrega final prevista para o início de novembro de 2026. 

|**Semana**|**Atividade**|**Responsável**|**Status**|
|---|---|---|---|
|1–2 (24/08–<br>06/09)|Definição do tema, pesquisa de mercado e<br>elaboração do planejamento|Grupo|Concluído|
|3–4 (07/09–<br>20/09)|Levantamento de requisitos e prototipação das<br>telas|Enzo|Em<br>andamento|
|5–6 (21/09–<br>04/10)|Modelagem do banco de dados e da base de<br>conhecimento de serviços de nuvem|Miquéias|Pendente|
|7–9 (05/10–<br>25/10)|Desenvolvimento do frontend, backend e<br>integração com a API de IA|Grupo|Pendente|
|10 (26/10–<br>01/11)|Testes funcionais, testes de usabilidade e<br>correções|Joaquin|Pendente|
|11 (02/11–<br>08/11)|Documentação final, preparação da<br>apresentação e entrega|Grupo|Pendente|



# **7. Mapa de Stakeholders** 

|**Stakeholder**|**Papel**|**Interesse**|**Influência**|**Estratégia de**<br>**Comunicação**|
|---|---|---|---|---|
|Professor Carlos<br>Eduardo Pagani|Orientador|Alto|Alto|Acompanhamento em<br>aula e entregas parciais|
|Integrantes do<br>grupo|Equipe de<br>desenvolvimento|Alto|Alto|Reuniões semanais e<br>comunicação contínua|
|Usuários finais<br>(devs e pequenas<br>equipes)|Cliente / público-<br>alvo|Alto|Médio|Testes de usabilidade e<br>coleta de feedback|



|**Stakeholder**|**Papel**|**Interesse**|**Influência**|**Estratégia de**<br>**Comunicação**|
|---|---|---|---|---|
|IFSP – Campus<br>Hortolândia|Instituição|Médio|Médio|Entrega formal da<br>documentação|



# **8. Matriz RACI** 

|**Atividade**|**R**<br>**(Responsável**<br>**)**|**A**<br>**(Aprovador)**|**C**<br>**(Consultado)**|**I (Informado)**|
|---|---|---|---|---|
|Levantamento de requisitos|Enzo|Professor|Grupo|Usuários|
|Modelagem do banco de dados|Miquéias|Professor|Enzo|Grupo|
|Desenvolvimento do frontend|Enzo|Grupo|Joaquin|Professor|
|Integração com IA (backend)|Joaquin|Grupo|Enzo|Professor|
|Testes e validação|Joaquin|Professor|Grupo|Usuários|
|Documentação e apresentação|Grupo|Professor|—|IFSP|



# **9. Plano de Riscos** 

|**Risco**|**Probabilidad**<br>**e**|**Impacto**|**Ação Preventiva**|**Plano de**<br>**Contingência**|
|---|---|---|---|---|
|Atraso nas entregas<br>por conciliação com<br>outras disciplinas|Média|Alto|Cronograma com<br>folga e reuniões<br>semanais|Redistribuição de<br>tarefas entre o grupo|
|Custo da API de IA<br>acima do previsto|Média|Médio|Uso de camada<br>gratuita e limite de<br>requisições|Troca por modelo de<br>menor custo ou cache<br>de respostas|
|Recomendações<br>imprecisas geradas<br>pela IA|Média|Alto|Base de<br>conhecimento curada<br>e prompts validados|Revisão manual das<br>regras e ajuste dos<br>prompts|
|Desatualização dos<br>preços dos provedores|Alta|Médio|Tabelas de referência<br>com data de coleta|Aviso de estimativa e<br>atualização periódica|
|Indisponibilidade de<br>um integrante|Baixa|Alto|Documentação<br>compartilhada e<br>versionamento no<br>GitHub|Reatribuição das<br>tarefas críticas|



# **10. Recursos Necessários** 

**Hardware:** notebooks/computadores pessoais dos integrantes para desenvolvimento e testes. 

**Software e ferramentas:** Visual Studio Code (editor de código); Git e GitHub (versionamento e colaboração); Figma (prototipação de telas); Next.js com TypeScript (framework web para frontend e backend); Tailwind CSS (estilização); Supabase (banco de dados PostgreSQL, autenticação e APIs); API de modelo de linguagem (ex.: Anthropic Claude) para geração das recomendações; Better-T-Stack (Stack Builder e CLI para geração de modelos iniciais de projetos TypeScript compatíveis com a stack recomendada); Vercel (hospedagem da aplicação).

O Better-T-Stack será uma ferramenta complementar, e não um componente obrigatório de execução do infrAI. Quando houver compatibilidade, a recomendação poderá indicar uma configuração ou comando de scaffold para tecnologias como Next.js, PostgreSQL e Supabase. Como NestJS não é atualmente uma opção de backend oferecida pela ferramenta, projetos que utilizem NestJS dependerão de criação ou integração manual dessa camada.

**Ambientes:** ambiente de desenvolvimento local, ambiente de homologação/produção na Vercel e ambiente acadêmico (Moodle IFSP) para entregas. 

**Recursos financeiros:** o projeto utilizará prioritariamente camadas gratuitas (Supabase Free, Vercel Hobby, créditos de API); eventual custo com API de IA será rateado entre os integrantes. 

# **11. Referências** 

AMAZON WEB SERVICES. AWS Well-Architected Tool. Seattle: AWS, 2026. Disponível em: https://aws.amazon.com/well-architected-tool/. Acesso em: 24 ago. 2026. 

BETTER-T-STACK. Quick Start. Disponível em: https://www.better-t-stack.dev/docs. Acesso em: 21 set. 2026.

DIGITALOCEAN. Why is AWS Complicated for Devs? Understanding Major Factors. New York: DigitalOcean, 2025. Disponível em: https://www.digitalocean.com/resources/articles/aws-complicated. Acesso em: 24 ago. 2026. 

FLEXERA. 2026 State of the Cloud Report. Itasca: Flexera, 2026. Disponível em: https://info.flexera.com/CM-REPORT-State-of-the-Cloud. Acesso em: 24 ago. 2026. 

IFSP. Manual de Normalização de Trabalhos Acadêmicos. São Paulo: IFSP, 2024. 

MICROSOFT. Azure Well-Architected Framework. Redmond: Microsoft, 2026. Disponível em: https://azure.microsoft.com/pt-br/solutions/cloud-enablement/well-architected/. Acesso em: 24 ago. 2026. 

TECHINFORMED. AI workloads drive estimated cloud waste to 29%. London: TechInformed, 2026. Disponível em: https://techinformed.com/ai-workloads-drive-estimated-cloud-wasteto-29/. Acesso em: 24 ago. 2026. 
