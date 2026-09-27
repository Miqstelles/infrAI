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

## Planejamento

- [Planejamento do projeto](planejamento/planejamento-do-projeto.md)
- [Planejamento da metodologia](planejamento/planejamento-da-metodologia.md)
- [Análise da mudança para agente de IA e recomendação inicial de LLM](planejamento/analise-mudanca-agente-ia.md)

## Modelagem e arquitetura

- [Modelagem, arquitetura, integração e testes](modelagem/modelagem-e-arquitetura.md)
- [Prisma: configuração, migrations e regras de integridade](modelagem/prisma.md)
- [Repositories: organização da camada de persistência](modelagem/repositories.md)
- [Arquitetura de geração de projetos e Terraform](terraform/arquitetura-de-geracao.md)
- [ADR 0001: Terraform como artefato central](adr/0001-terraform-como-artefato-central.md)
- [ADR 0002: GitHub App e entrega por pull request](adr/0002-github-app-e-entrega-por-pull-request.md)
- [ADR 0003: API NestJS separada do frontend](adr/0003-api-nestjs-separada-do-frontend.md)
- [Configuração do GitHub App](github/configuracao-do-github-app.md)
- [Deploy da API NestJS no Railway](deploy/railway-api.md)
- [Consultor GLM: configuração, limites e testes](ia/integracao-glm.md)
- [Leitura do código, Terraform AWS e entrega por PR](ia/terraform-github.md)
- [Arquitetura AWS e Terraform sem cotação](ia/terraform-sem-cotacao.md)
- [Inspeção assíncrona: fila, cobertura e acesso ao código](ia/inspecao-assincrona.md)
- [PDF consolidado dos diagramas UML](modelagem/diagramas-uml.pdf)
- [Fontes PlantUML e SVGs](modelagem/uml)

## Vocabulário do domínio

O [CONTEXT.md](../CONTEXT.md) permanece na raiz do repositório por ser a referência canônica dos termos do domínio, utilizada tanto pela documentação quanto pela implementação.
