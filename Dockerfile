FROM hashicorp/terraform:1.14.5 AS terraform
FROM terraform AS terraform-provider
WORKDIR /provider
RUN printf 'terraform {\n  required_providers {\n    aws = { source = "hashicorp/aws", version = "= 6.0.0" }\n  }\n}\n' > main.tf \
  && terraform init -backend=false -input=false -no-color \
  && mkdir -p /opt/terraform-mirror \
  && cp -R .terraform/providers/registry.terraform.io /opt/terraform-mirror/ \
  && cp .terraform.lock.hcl /opt/terraform-mirror/.terraform.lock.hcl

FROM node:22.23-alpine AS build

ENV CI=true

RUN corepack enable
WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile

COPY prisma prisma
COPY apps/api apps/api
RUN pnpm exec prisma generate --generator apiClient \
  && pnpm --filter @infrai/api build
RUN pnpm --filter @infrai/api deploy --prod --legacy /opt/infrai-api

FROM node:22.23-alpine AS runtime

ENV NODE_ENV=production
ENV API_PORT=3001
ENV TERRAFORM_PROVIDER_MIRROR=/opt/terraform-mirror
WORKDIR /app

LABEL org.opencontainers.image.title="infrAI API"
LABEL org.opencontainers.image.description="NestJS API for infrAI"

COPY --chown=node:node --from=build /opt/infrai-api/node_modules ./node_modules
COPY --chown=node:node --from=build /workspace/apps/api/dist ./dist
COPY --chown=node:node --from=build /workspace/apps/api/package.json ./package.json
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=terraform-provider /opt/terraform-mirror /opt/terraform-mirror

EXPOSE 3001
USER node

CMD ["node", "dist/main.js"]
