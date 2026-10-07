# Arquitetura atual da infrAI

Snapshot do código e da configuração de produção verificados em **07/10/2026**.

Abra [infrAI-arquitetura.drawio](infrAI-arquitetura.drawio) no draw.io / diagrams.net. O arquivo tem duas abas, com componentes, ícones, textos e conexões editáveis:

1. **Infraestrutura em produção**: Vercel, API e worker em serviços Railway separados, rede privada, Redis/BullMQ, volume AOF, Supabase Auth, pooler/PostgreSQL, GitHub App e GLM. Inclui portas, região, réplicas e limites atuais.
2. **Fluxos internos e processors**: transação com outbox, despacho Redis, recuperação de handoffs, inspeção Source, geração dinâmica, templates controlados, validação Terraform e revisão/publicação.

Prévias exportadas pelo draw.io Desktop:

- [Infraestrutura](infrAI-infraestrutura.png)
- [Fluxos e processors](infrAI-fluxos.png)

Os ícones estão embutidos no arquivo, sem URLs externas necessárias para abrir o diagrama. As imagens PNG também contêm os dados editáveis do desenho.

## Fontes da arquitetura

- [Configuração dos workers em produção](../deploy/bullmq-workers.md)
- [AppModule](../../apps/api/src/app.module.ts) e [WorkerModule](../../apps/api/src/jobs/worker.module.ts)
- [QueueRuntime](../../apps/api/src/jobs/queue-runtime.ts), [outbox](../../apps/api/src/jobs/outbox.repository.ts) e [limite global GLM](../../apps/api/src/jobs/llm-limiter.ts)
- [Inspeção Source](../../apps/api/src/source/source.service.ts)
- [Geração Codebase](../../apps/api/src/codebase/codebase.worker.ts)
- [TerraformGenerator](../../apps/api/src/terraform/terraform.generator.ts), [DynamicValidator](../../apps/api/src/terraform/dynamic-validator.ts) e [TerraformValidator](../../apps/api/src/terraform/terraform-validator.ts)
- [TerraformService](../../apps/api/src/terraform/terraform.service.ts), incluindo o caminho de catálogo/legado validado na requisição
- Leitura ao vivo de serviços, variáveis de concorrência e modelo no Railway; nenhum valor de credencial está incluído no desenho.

## Ícones

- Marcas: [Simple Icons](https://github.com/simple-icons/simple-icons), CC0; marcas e logotipos pertencem aos seus respectivos titulares.
- Infraestrutura e fluxos: [Lucide](https://github.com/lucide-icons/lucide), ISC.
- Exportação: [draw.io Desktop](https://github.com/jgraph/drawio-desktop), versão 31.7.0.
