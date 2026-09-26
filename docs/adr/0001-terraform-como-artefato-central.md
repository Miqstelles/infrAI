---
status: accepted
---

# Terraform como artefato central, sem provisionamento automático

O infrAI passa a entregar código executável de infraestrutura, e não apenas uma recomendação: para uma ideia sem código, combina um scaffold gerado pelo Better-T-Stack com um pacote Terraform próprio; para uma base existente, faz análise estática e devolve uma cópia com o pacote Terraform incorporado. O sistema gera, formata e valida esses artefatos, mas não executa `terraform plan` conectado nem `terraform apply`, preservando a revisão e as credenciais de nuvem sob controle do usuário.

## Consequências

- recomendação, estimativa de custo e Terraform devem nascer do mesmo Plano de Infraestrutura estruturado;
- a LLM não escreve arquivos diretamente no workspace final e não pode inventar serviços fora do catálogo permitido;
- código enviado pelo usuário não é executado durante a análise;
- o primeiro canal de entrada e saída será arquivo compactado; integração por pull request fica para uma etapa posterior;
- Better-T-Stack gera somente a base compatível da aplicação; o gerador Terraform pertence ao infrAI.
