---
status: accepted
---

# API NestJS separada do frontend

O infrAI manterá o frontend Next.js em `apps/web` e a API NestJS em `apps/api`, no mesmo workspace pnpm, com deploys independentes e PostgreSQL/Prisma compartilhados a partir da raiz. A separação adiciona um segundo runtime, mas concentra OAuth, webhooks, jobs e geração de artefatos em um backend persistente, sem transformar os módulos do domínio em microserviços nem introduzir Nx antes de a escala do repositório justificar essa camada.
