FROM hashicorp/terraform:1.14.5 AS terraform
FROM node:20.20-alpine AS build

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

FROM node:20.20-alpine AS runtime

ENV NODE_ENV=production
ENV API_PORT=3001
WORKDIR /app

LABEL org.opencontainers.image.title="infrAI API"
LABEL org.opencontainers.image.description="NestJS API for infrAI"

COPY --chown=node:node --from=build /opt/infrai-api/node_modules ./node_modules
COPY --chown=node:node --from=build /workspace/apps/api/dist ./dist
COPY --chown=node:node --from=build /workspace/apps/api/package.json ./package.json
COPY --from=terraform /bin/terraform /usr/local/bin/terraform

EXPOSE 3001
USER node

CMD ["node", "dist/main.js"]
