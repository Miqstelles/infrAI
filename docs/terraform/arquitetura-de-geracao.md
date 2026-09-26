# Geração de projetos e Terraform

## Resultado do produto

O infrAI entrega um **Artefato de Projeto** baixável, acompanhado da recomendação arquitetural e da estimativa mensal. Existem duas jornadas de entrada, mas ambas convergem para um **Plano de Infraestrutura** validado e para o mesmo gerador determinístico de Terraform.

## Jornada A — ideia sem código

1. O usuário descreve o produto, a demanda, o orçamento e as preferências de stack.
2. O Recommendation Engine propõe uma arquitetura usando apenas itens reconhecidos no Catálogo de Nuvem.
3. O Cost Engine calcula a estimativa sem delegar aritmética à LLM.
4. Um adaptador traduz as escolhas de aplicação para o payload JSON do Better-T-Stack.
5. O Better-T-Stack gera o Scaffold de Aplicação em um workspace isolado, primeiro validado com `dry-run`.
6. O Terraform Generator converte o Plano de Infraestrutura em módulos e arquivos de ambiente.
7. O Validation Pipeline executa formatação e validação estática.
8. O Artifact Packager produz um ZIP contendo aplicação, pasta `infra/terraform`, README e relatório de geração.

## Jornada B — base de código existente

1. O usuário instala o GitHub App em repositórios selecionados e escolhe repositório e branch; ZIP continua como fallback.
2. O GitHub Adapter resolve a branch para um commit SHA e baixa um archive temporário com token de instalação curto.
3. O Source Inspector valida tamanho, caminhos e tipos permitidos e extrai o conteúdo em workspace isolado.
4. A Análise Estática da Base lê manifests, lockfiles, configuração e estrutura; nenhum script do projeto é executado.
5. A LLM recebe um resumo sanitizado e propõe necessidades de infraestrutura usando o Catálogo de Nuvem permitido.
6. O Cost Engine e as validações de domínio produzem o mesmo Plano de Infraestrutura da Jornada A.
7. O Terraform Generator adiciona `infra/terraform` a uma cópia da base.
8. Após validação, o GitHub Adapter cria uma branch `infrai/*` a partir do SHA analisado e abre um pull request; sem permissão de escrita, o Artifact Packager oferece o ZIP.

## Pipeline comum

```text
Entrada
  -> normalização e análise estática
  -> recomendação estruturada
  -> validação contra o catálogo
  -> estimativa determinística
  -> Plano de Infraestrutura
  -> geração Terraform determinística
  -> terraform fmt -check
  -> terraform init -backend=false
  -> terraform validate -json
  -> pull request no GitHub ou download
```

`terraform plan` conectado e `terraform apply` ficam fora deste pipeline porque exigem credenciais e acesso a uma conta de nuvem. A geração não deve conter secrets nem arquivos de estado.

## Estrutura inicial do artefato

```text
projeto/
├── app/ ou estrutura original
├── infra/
│   └── terraform/
│       ├── environments/dev/
│       ├── modules/
│       ├── versions.tf
│       └── README.md
├── infrai.manifest.json
└── INFRAI_REPORT.md
```

O `infrai.manifest.json` registra versões do schema, catálogo, recomendação, gerador e template utilizados. Ele permite reproduzir a geração sem tratar a saída livre da LLM como fonte de verdade.

## Primeiro recorte vertical

O primeiro caminho implementável deve ser estreito: ideia sem código, aplicação web TypeScript, PostgreSQL e um único provedor de nuvem. O aceite exige geração do scaffold, geração do Terraform, `fmt`, `validate` e download do ZIP. Depois, a base existente entra por GitHub App com snapshot por SHA e entrega por pull request; upload ZIP permanece como fallback.
