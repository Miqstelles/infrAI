FROM hashicorp/terraform:1.14.5 AS terraform
FROM terraform AS terraform-provider
WORKDIR /provider
RUN printf 'terraform {\n  required_providers {\n    aws = { source = "hashicorp/aws", version = "= 6.0.0" }\n  }\n}\n' > main.tf \
  && terraform init -backend=false -input=false -no-color \
  && mkdir -p /opt/terraform-mirror \
  && cp -R .terraform/providers/registry.terraform.io /opt/terraform-mirror/ \
  && cp .terraform.lock.hcl /opt/terraform-mirror/.terraform.lock.hcl

FROM alpine:3.23 AS infracost
ARG TARGETARCH
ARG INFRACOST_VERSION=0.10.47
RUN apk add --no-cache ca-certificates curl tar \
  && arch="${TARGETARCH:-$(uname -m)}" \
  && case "$arch" in x86_64) arch=amd64 ;; aarch64) arch=arm64 ;; amd64|arm64) ;; *) exit 1 ;; esac \
  && url="https://github.com/infracost/infracost/releases/download/v${INFRACOST_VERSION}/infracost-linux-${arch}.tar.gz" \
  && curl -fsSL "$url" -o /tmp/infracost.tar.gz \
  && curl -fsSL "${url}.sha256" -o /tmp/infracost.sha256 \
  && printf '%s  %s\n' "$(cut -d ' ' -f1 /tmp/infracost.sha256)" /tmp/infracost.tar.gz | sha256sum -c - \
  && mkdir -p /out \
  && tar -xzf /tmp/infracost.tar.gz -C /out \
  && mv "/out/infracost-linux-${arch}" /out/infracost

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

FROM node:22.23-alpine AS deployment-runner
RUN apk add --no-cache ca-certificates
ENV NODE_ENV=production
ENV TERRAFORM_PROVIDER_MIRROR=/opt/terraform-mirror
WORKDIR /runner
COPY --chown=node:node --from=build /opt/infrai-api/node_modules ./node_modules
COPY --chown=node:node --from=build /workspace/apps/api/dist ./dist
COPY --chown=node:node --from=build /workspace/apps/api/package.json ./package.json
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=terraform-provider /opt/terraform-mirror /opt/terraform-mirror
USER node
CMD ["node", "dist/deployment-runner-main.js"]

FROM node:22.23-alpine AS runtime

ENV NODE_ENV=production
ENV API_PORT=3001
ENV TERRAFORM_PROVIDER_MIRROR=/opt/terraform-mirror
WORKDIR /app
RUN apk add --no-cache ca-certificates git

LABEL org.opencontainers.image.title="infrAI API"
LABEL org.opencontainers.image.description="NestJS API for infrAI"

COPY --chown=node:node --from=build /opt/infrai-api/node_modules ./node_modules
COPY --chown=node:node --from=build /workspace/apps/api/dist ./dist
COPY --chown=node:node --from=build /workspace/apps/api/package.json ./package.json
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=infracost /out/infracost /usr/local/bin/infracost
COPY --from=terraform-provider /opt/terraform-mirror /opt/terraform-mirror

EXPOSE 3001
USER node

CMD ["node", "dist/main.js"]
