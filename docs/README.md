# Documentação do infrAI

Este diretório reúne os documentos acadêmicos e técnicos do projeto.

## Formatação do código

Execute na raiz do monorepo:

```bash
pnpm format
pnpm format:check
```

O Prettier está fixado nas dependências de desenvolvimento e usa a configuração
compartilhada `.prettierrc.json`. No editor, selecione a extensão do Prettier como
formatador e ative a formatação ao salvar. Arquivos gerados, segredos e migrations
ficam fora da formatação; os schemas Prisma continuam usando `pnpm db:format`.

## Modo demonstração

Para ver o frontend sem banco, Supabase, GitHub App ou chave de IA, execute na
raiz do monorepo:

```bash
pnpm demo
```

O comando sobe o frontend em `http://localhost:3000` e um servidor em memória
(`scripts/demo/server.mjs`, porta 3999) que imita a API e o Supabase Auth. Entre
com qualquer e-mail e senha; o login com GitHub também é simulado. Os dados
voltam ao estado inicial a cada reinício, e os dois processos escutam apenas em
`localhost`. Use `DEMO_WEB_PORT` e `DEMO_API_PORT` para trocar as portas.

O servidor de demonstração emite tokens falsos e não deve ser usado como backend
real. Ele não faz parte do build do frontend nem da API.

## Design

- [Handoff do Claude Design: protótipo navegável, design system e logos](design-system/design_handoff_infrai/README.md)

## Planejamento

- [Codebase inicial com Better-T-Stack e publicação no GitHub](github/codebase-better-t-stack.md)

- [Planejamento do projeto](planejamento/planejamento-do-projeto.md)
- [Planejamento da metodologia](planejamento/planejamento-da-metodologia.md)
- [Análise da mudança para agente de IA e recomendação inicial de LLM](planejamento/analise-mudanca-agente-ia.md)

## Modelagem e arquitetura

- [Arquitetura atual com ícones de infraestrutura — draw.io editável](diagramas/README.md)
- [Modelagem, arquitetura, integração e testes](modelagem/modelagem-e-arquitetura.md)
- [Prisma: configuração, migrations e regras de integridade](modelagem/prisma.md)
- [Repositories: organização da camada de persistência](modelagem/repositories.md)
- [Arquitetura de geração de projetos e Terraform](terraform/arquitetura-de-geracao.md)
- [ADR 0001: Terraform como artefato central](adr/0001-terraform-como-artefato-central.md)
- [ADR 0002: GitHub App e entrega por pull request](adr/0002-github-app-e-entrega-por-pull-request.md)
- [ADR 0003: API NestJS separada do frontend](adr/0003-api-nestjs-separada-do-frontend.md)
- [Configuração do GitHub App](github/configuracao-do-github-app.md)
- [Deploy da API NestJS no Railway](deploy/railway-api.md)
- [Implantação assistida na conta AWS do usuário](deploy/aws-assisted-deployments.md)
- [Conexão pelo console AWS com código temporário](deploy/aws-console-login.md)
- [Conexão por AWS IAM Identity Center (SSO)](deploy/aws-sso.md)
- [Consultor GLM: configuração, limites e testes](ia/integracao-glm.md)
- [Leitura do código, Terraform AWS e entrega por PR](ia/terraform-github.md)
- [Arquitetura AWS e Terraform sem cotação](ia/terraform-sem-cotacao.md)
- [Inspeção assíncrona: fila, cobertura e acesso ao código](ia/inspecao-assincrona.md)
- [PDF consolidado dos diagramas UML](modelagem/diagramas-uml.pdf)
- [Fontes PlantUML e SVGs](modelagem/uml)

## Vocabulário do domínio

O [CONTEXT.md](../CONTEXT.md) permanece na raiz do repositório por ser a referência canônica dos termos do domínio, utilizada tanto pela documentação quanto pela implementação.
