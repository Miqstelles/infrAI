// Demo server: imitates the infrAI API (/v1/...) and the Supabase Auth
// endpoints (/auth/v1/...) in memory, so the web app runs with no database,
// Supabase project, GitHub App or AI key. Data resets on every restart.
// Never use it as a real backend.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { handleDemoDeployments } from "./deployments.mjs";

const REGION = "sa-east-1";
const PRICE_DATE = "2026-09-01";
const now = () => new Date().toISOString();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------------------------------------------------------- auth */

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const users = new Map();

function demoUser(email, name) {
  const key = email.toLowerCase();
  if (!users.has(key))
    users.set(key, {
      id: randomUUID(),
      aud: "authenticated",
      role: "authenticated",
      email: key,
      email_confirmed_at: now(),
      user_metadata: { full_name: name || "Enzo Rodrigues" },
      app_metadata: { provider: "email", providers: ["email"] },
      identities: [],
      created_at: now(),
      updated_at: now(),
    });
  return users.get(key);
}

const tokens = new Map();
function sessionFor(user) {
  const expiresIn = 60 * 60 * 24;
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  const accessToken = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: user.id,
    email: user.email,
    role: "authenticated",
    aud: "authenticated",
    exp: expiresAt,
  })}.demo`;
  const refreshToken = randomUUID();
  tokens.set(accessToken, user);
  tokens.set(refreshToken, user);
  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: expiresIn,
    expires_at: expiresAt,
    refresh_token: refreshToken,
    user,
  };
}

/* ------------------------------------------------------------- catalog */

function item(key, service, monthlyCost, quantity, billingUnit, justification) {
  return {
    key,
    priceId: `00000000-0000-4000-8000-${key.padStart(12, "0").slice(-12)}`,
    service,
    provider: "AWS",
    region: REGION,
    quantity,
    billingUnit,
    monthlyCost: monthlyCost.toFixed(2),
    justification,
    collectedAt: `${PRICE_DATE}T12:00:00.000Z`,
    sourceUrl: "https://aws.amazon.com/pricing/",
  };
}

function ideaItems(changes) {
  const list = [];
  list.push(
    changes.cheaper
      ? item(
          "101",
          "Amazon ECS Fargate",
          9.8,
          0.25,
          "vcpu-mes",
          "Web e API em contêineres de 0,25 vCPU, escala de 1 a 2 tarefas.",
        )
      : item(
          "100",
          "AWS App Runner",
          25,
          1,
          "servico-mes",
          "Web e API em um serviço gerenciado com escala automática.",
        ),
  );
  list.push(
    changes.backup
      ? item(
          "103",
          "Amazon RDS for PostgreSQL · backup 30 dias",
          16.9,
          1,
          "instancia-mes",
          "db.t4g.micro com 20 GB e retenção de 30 dias.",
        )
      : item(
          "102",
          "Amazon RDS for PostgreSQL",
          14.6,
          1,
          "instancia-mes",
          "db.t4g.micro com 20 GB dentro da VPC.",
        ),
  );
  list.push(
    item(
      "104",
      "Amazon S3",
      2.3,
      50,
      "gb-mes",
      "Imagens de produto e arquivos enviados.",
    ),
  );
  list.push(
    item(
      "105",
      "Amazon CloudFront",
      1.8,
      50,
      "gb-mes",
      "CDN para o frontend e as imagens.",
    ),
  );
  if (changes.staging)
    list.push(
      changes.cheaper
        ? item(
            "106",
            "Staging · Amazon ECS Fargate",
            4.9,
            0.25,
            "vcpu-mes",
            "Mesma arquitetura em tamanho reduzido, desliga à noite.",
          )
        : item(
            "107",
            "Staging · AWS App Runner",
            12.5,
            1,
            "servico-mes",
            "Mesma arquitetura em tamanho reduzido, desliga à noite.",
          ),
    );
  list.push(
    item("108", "Amazon CloudWatch Logs", 2, 5, "gb-mes", "Logs da aplicação."),
  );
  list.push(
    item(
      "109",
      "AWS Secrets Manager",
      0.8,
      4,
      "segredo-mes",
      "Credenciais do banco e do gateway de pagamento.",
    ),
  );
  list.push(
    item("110", "Amazon Route 53", 0.5, 1, "zona-mes", "Domínio da loja."),
  );
  list.push(
    item(
      "111",
      "Amazon VPC",
      0,
      2,
      "subrede-mes",
      "Sub-redes privadas para app e banco.",
    ),
  );
  return list;
}

function codeItems(changes) {
  const list = [];
  list.push(
    changes.cheaper
      ? item(
          "201",
          "Amazon API Gateway HTTP",
          3.5,
          1,
          "milhao-requisicoes",
          "Endpoint público estável para os webhooks de pagamento.",
        )
      : item(
          "200",
          "Application Load Balancer",
          18.4,
          1,
          "instancia-mes",
          "Endpoint público estável para os webhooks de pagamento.",
        ),
  );
  list.push(
    item(
      "202",
      "Amazon ECS Fargate · API",
      14.2,
      0.5,
      "vcpu-mes",
      "API Hono em contêiner.",
    ),
  );
  list.push(
    item(
      "203",
      "Amazon ECS Fargate · worker",
      7.1,
      0.25,
      "vcpu-mes",
      "Worker da fila de e-mails.",
    ),
  );
  list.push(
    changes.backup
      ? item(
          "103",
          "Amazon RDS for PostgreSQL · backup 30 dias",
          16.9,
          1,
          "instancia-mes",
          "Banco do Prisma com retenção de 30 dias.",
        )
      : item(
          "102",
          "Amazon RDS for PostgreSQL",
          14.6,
          1,
          "instancia-mes",
          "Banco do Prisma em db.t4g.micro.",
        ),
  );
  list.push(
    item(
      "204",
      "Amazon ElastiCache for Redis",
      12.4,
      1,
      "instancia-mes",
      "Fila BullMQ e cache.",
    ),
  );
  if (changes.staging)
    list.push(
      item(
        "205",
        "Staging · Amazon ECS Fargate",
        6.2,
        0.25,
        "vcpu-mes",
        "Ambiente de testes, desliga à noite.",
      ),
    );
  list.push(item("104", "Amazon S3", 2.3, 50, "gb-mes", "Upload de imagens."));
  list.push(
    item("105", "Amazon CloudFront", 1.8, 50, "gb-mes", "CDN do frontend."),
  );
  list.push(
    item(
      "108",
      "Amazon CloudWatch Logs",
      2,
      5,
      "gb-mes",
      "Logs da API e do worker.",
    ),
  );
  list.push(
    item(
      "109",
      "AWS Secrets Manager",
      0.8,
      4,
      "segredo-mes",
      "Segredos da aplicação.",
    ),
  );
  list.push(item("111", "Amazon VPC", 0, 2, "subrede-mes", "Rede privada."));
  return list;
}

function draftFor(project, changes) {
  const code = project.origin === "EXISTING_CODEBASE";
  const items = (code ? codeItems(changes) : ideaItems(changes)).map(
    ({ key: _key, ...rest }) => rest,
  );
  const total = items.reduce(
    (sum, entry) => sum + Number(entry.monthlyCost),
    0,
  );
  return {
    plan: {
      productType: code ? "API SaaS" : "E-commerce",
      stack: code
        ? ["Next.js 15", "Hono", "Prisma", "PostgreSQL", "Redis", "Turborepo"]
        : stackFromDescription(project.description),
      estimatedUsers: 5000,
      monthlyBudget: 150,
      summary: code
        ? "API em ECS Fargate com endpoint público estável, PostgreSQL e Redis dentro da VPC."
        : "Web e API em serviço gerenciado, PostgreSQL na VPC e imagens no S3 com CDN.",
      assumptions: [
        "5 mil usuários por mês no lançamento",
        "Tráfego concentrado no Brasil, região sa-east-1",
        code
          ? "Webhooks de pagamento precisam de endpoint estável"
          : "Imagens de produto até 50 GB",
      ],
      requirements: [],
    },
    quote: {
      currency: "USD",
      monthlyCost: total.toFixed(2),
      limitations:
        "Não inclui impostos nem transferência de dados acima da franquia.",
      asOf: PRICE_DATE,
      items,
    },
  };
}

function stackFromDescription(description) {
  const line = description.match(/^Stack: (.+?)\.?$/m)?.[1] ?? "";
  const defaults = {
    Frontend: "Next.js",
    Backend: "Hono",
    Runtime: "Node.js",
    "Banco de dados": "PostgreSQL",
    ORM: "Drizzle",
    Autenticação: "Better Auth",
  };
  const chosen = Object.fromEntries(
    line
      .split(";")
      .map((part) => part.split(":").map((value) => value.trim()))
      .filter(([layer, value]) => layer && value),
  );
  return Object.entries(defaults).map(([layer, fallback]) =>
    !chosen[layer] || chosen[layer] === "IA decide" ? fallback : chosen[layer],
  );
}

/* ---------------------------------------------------------------- data */

const projects = new Map();
const sessions = new Map();
const inspections = new Map();
const generations = new Map();
const codebases = new Map();
const connections = new Map();

function addProject({ name, description, origin, updatedAt = now() }) {
  const project = {
    id: randomUUID(),
    name,
    description,
    origin,
    createdAt: updatedAt,
    updatedAt,
    demandProfiles: [],
  };
  projects.set(project.id, project);
  return project;
}

function addSession(projectId) {
  const session = {
    id: randomUUID(),
    projectId,
    status: "ACTIVE",
    draft: null,
    draftId: null,
    confirmedRecommendationId: null,
    reservedTokens: 0,
    lockedUntil: null,
    turns: [],
    changes: {},
    createdAt: now(),
  };
  sessions.set(session.id, session);
  return session;
}

function turn(userMessage, answer, status = "COMPLETED") {
  return {
    id: randomUUID(),
    userMessage,
    answer,
    status,
    stopReason: status === "COMPLETED" ? "final_answer" : null,
    model: "demo",
    inputTokens: 1200,
    outputTokens: 400,
    durationMs: 4200,
    createdAt: now(),
    calls: [{ name: "propor_arquitetura_sem_custo", durationMs: 40 }],
  };
}

function confirm(session) {
  const project = projects.get(session.projectId);
  const recommendationId = randomUUID();
  const { plan, quote } = session.draft;
  project.demandProfiles = [
    {
      productType: plan.productType,
      estimatedUsers: plan.estimatedUsers,
      monthlyBudget: String(plan.monthlyBudget),
      stack: plan.stack,
      recommendations: [
        {
          id: recommendationId,
          status: "CONCLUIDA",
          version:
            (project.demandProfiles[0]?.recommendations[0]?.version ?? 0) + 1,
          createdAt: now(),
          summary: plan.summary,
          assumptions: plan.assumptions,
          attempts: [],
          alternatives: [
            {
              id: randomUUID(),
              name: "AWS",
              description: plan.summary,
              currency: "USD",
              estimatedMonthlyCost: quote?.monthlyCost ?? null,
              architectureSpec: {
                provider: "aws",
                ...(plan.services ? { services: plan.services } : {}),
                ...(plan.resources ? { resources: plan.resources } : {}),
                connections: plan.connections ?? [],
                ...(session.draft.diagramLayout
                  ? { diagramLayout: session.draft.diagramLayout }
                  : {}),
              },
              items: (quote?.items ?? []).map((entry) => ({
                id: randomUUID(),
                justification: entry.justification,
                estimatedMonthlyCost: entry.monthlyCost,
                quantity: String(entry.quantity),
                configuration: {},
                cloudService: {
                  name: entry.service,
                  slug: entry.priceId,
                  category: "COMPUTACAO",
                  provider: { name: "Amazon Web Services", slug: "aws" },
                },
                appliedPrice: {
                  billingUnit: entry.billingUnit,
                  region: entry.region,
                },
              })),
            },
          ],
        },
      ],
    },
  ];
  session.confirmedRecommendationId = recommendationId;
  session.status = "CLOSED";
  project.updatedAt = now();
}

const IDEA_KICKOFF = "Analise a ideia descrita no contexto do projeto";
const CODE_KICKOFF = "Analise os arquivos inspecionados deste repositório";

function seed() {
  const day = 24 * 60 * 60 * 1000;
  const iso = (offset) => new Date(Date.now() - offset).toISOString();

  const bot = addProject({
    name: "bot-discord",
    origin: "GREENFIELD",
    description:
      "Bot de Discord que avisa quando um jogo entra em promoção.\n\nStack: todas as camadas: IA decide.",
    updatedAt: iso(9 * day),
  });
  void bot;

  const portfolio = addProject({
    name: "portfolio-joaquin",
    origin: "GREENFIELD",
    description:
      "Portfólio pessoal com blog e formulário de contato.\n\nStack: todas as camadas: IA decide.",
    updatedAt: iso(4 * day),
  });
  const approved = addSession(portfolio.id);
  approved.draft = draftFor(portfolio, {});
  approved.draftId = randomUUID();
  approved.turns.push(
    turn(
      `${IDEA_KICKOFF} e proponha uma arquitetura AWS para revisão.`,
      `Proposta pronta para ${portfolio.name}. Um serviço gerenciado serve o site e a API do formulário, com banco PostgreSQL pequeno para os posts.`,
    ),
  );
  confirm(approved);
  portfolio.updatedAt = iso(4 * day);

  const api = addProject({
    name: "api-agendamentos",
    origin: "EXISTING_CODEBASE",
    description:
      "Repositório enzo-rodrigues/api-agendamentos importado do GitHub (branch main).",
    updatedAt: iso(day),
  });
  connections.set(api.id, {
    fullName: "enzo-rodrigues/api-agendamentos",
    defaultBranch: "main",
  });
  inspections.set(api.id, {
    ...newInspection(api.id),
    startedAt: Date.now() - 60 * 60 * 1000,
  });
  const apiSession = addSession(api.id);
  apiSession.draft = draftFor(api, {});
  apiSession.draftId = randomUUID();
  apiSession.turns.push(
    turn(
      `${CODE_KICKOFF}, cite as evidências.`,
      codeAnswer("enzo-rodrigues/api-agendamentos"),
    ),
  );

  const loja = addProject({
    name: "loja-online",
    origin: "GREENFIELD",
    description:
      "Loja virtual de produtos artesanais com catálogo, carrinho e pagamento via Pix.\n\nStack: Frontend: Next.js; Backend: Hono; Runtime: Node.js; Banco de dados: PostgreSQL; ORM: IA decide; Autenticação: Better Auth.",
    updatedAt: iso(2 * 60 * 60 * 1000),
  });
  const lojaSession = addSession(loja.id);
  lojaSession.draft = draftFor(loja, {});
  lojaSession.draftId = randomUUID();
  lojaSession.turns.push(
    turn(
      `${IDEA_KICKOFF} e proponha uma arquitetura AWS para revisão.`,
      ideaAnswer(loja),
    ),
  );
}

function ideaAnswer(project) {
  const stack = stackFromDescription(project.description);
  return `Proposta pronta para ${project.name}. Web e API ficam em um serviço gerenciado, o banco PostgreSQL fica dentro da VPC e as imagens no S3 com CDN.\n\nStack: **${stack.join(" + ")}**. Nas camadas marcadas como “IA decide”, escolhi o que tem menos atrito com o restante da stack.`;
}

function codeAnswer(repository) {
  return `Li os arquivos indexados de **${repository}**. Encontrei um webhook de pagamento em **apps/api/src/routes/pix-webhook.ts** e uma fila de e-mails com Redis em **apps/api/src/jobs/emails.ts**.\n\nProposta:\n- API em ECS Fargate atrás de um endpoint público estável\n- Worker separado para a fila\n- PostgreSQL e Redis dentro da VPC`;
}

function changeAnswer(key, changes) {
  if (key === "cheaper")
    return "Troquei o serviço da aplicação por uma opção menor, suficiente para o tráfego inicial. O desempenho é equivalente nessa fase.";
  if (key === "staging")
    return `Adicionei um ambiente de staging com a mesma arquitetura em tamanho reduzido. Ele desliga fora do horário comercial${changes.cheaper ? " e usa o mesmo tipo de contêiner" : ""}.`;
  return "Ativei backup diário do banco com retenção de 30 dias. Você consegue restaurar o banco para qualquer ponto desse período.";
}

/* ---------------------------------------------------------- inspection */

const FILES = [
  ".env.example",
  "apps/api/package.json",
  "apps/api/src/jobs/emails.ts",
  "apps/api/src/redis.ts",
  "apps/api/src/routes/pix-webhook.ts",
  "apps/web/app/page.tsx",
  "apps/web/app/upload/route.ts",
  "apps/web/next.config.ts",
  "package.json",
  "packages/db/prisma/schema.prisma",
  "tsconfig.json",
  "turbo.json",
];

function newInspection(projectId) {
  const connection = connections.get(projectId);
  return {
    id: randomUUID(),
    projectId,
    repository: connection.fullName,
    branch: connection.defaultBranch,
    startedAt: Date.now(),
    cancelled: false,
  };
}

function inspectionStatus(inspection) {
  const total = 1284;
  const elapsed = Date.now() - inspection.startedAt;
  const base = {
    id: inspection.id,
    repository: inspection.repository,
    branch: inspection.branch,
    commitSha: "a1b2c3d4e5f60718",
    attempts: 1,
    snapshotId: null,
    expiresAt: null,
  };
  if (inspection.cancelled)
    return {
      ...base,
      status: "FALHOU",
      totalFiles: total,
      processedFiles: 0,
      errorCode: "CANCELLED",
    };
  if (elapsed < 1500)
    return {
      ...base,
      status: "PENDENTE",
      totalFiles: 0,
      processedFiles: 0,
      errorCode: null,
    };
  const processed = Math.min(
    total,
    Math.round(((elapsed - 1500) / 11000) * total),
  );
  if (processed >= total)
    return {
      ...base,
      status: "CONCLUIDA",
      totalFiles: total,
      processedFiles: total,
      errorCode: null,
    };
  return {
    ...base,
    status: "PROCESSANDO",
    totalFiles: total,
    processedFiles: processed,
    errorCode: null,
  };
}

function snapshotFor(inspection) {
  return {
    id: inspection.id,
    expiresAt: null,
    report: {
      repository: inspection.repository,
      branch: inspection.branch,
      commitSha: "a1b2c3d4e5f60718",
      hasExistingTerraform: false,
      warnings: [],
      modules: [
        ["apps/api", 220],
        ["apps/web", 310],
      ],
      signals: {
        payments: { count: 2, paths: ["apps/api/src/routes/pix-webhook.ts"] },
        storage: { count: 3, paths: ["apps/web/app/upload/route.ts"] },
        queue: { count: 1, paths: ["apps/api/src/jobs/emails.ts"] },
        cache: { count: 1, paths: ["apps/api/src/redis.ts"] },
        nextjs: { count: 4, paths: ["apps/web/next.config.ts"] },
        postgres: { count: 3, paths: ["packages/db/prisma/schema.prisma"] },
      },
      coverage: {
        treeFiles: 1284,
        eligibleFiles: 640,
        indexedFiles: 640,
        excludedFiles: 644,
        deferredFiles: 0,
        unreadableFiles: 0,
        completeEligible: true,
      },
    },
  };
}

/* ----------------------------------------------------------- terraform */

function terraformFiles(project) {
  const items =
    project.demandProfiles[0]?.recommendations[0]?.alternatives[0]?.items ?? [];
  const names = items.map((entry) => entry.cloudService.name);
  const has = (pattern) => names.some((name) => pattern.test(name));
  const blocks = [];
  blocks.push('resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}');
  if (has(/App Runner/))
    blocks.push(
      'resource "aws_apprunner_service" "app" {\n  service_name = "' +
        project.name +
        '"\n}',
    );
  if (has(/Fargate/))
    blocks.push(
      'resource "aws_ecs_cluster" "main" {\n  name = "' +
        project.name +
        '"\n}\n\nresource "aws_ecs_service" "api" {\n  cluster       = aws_ecs_cluster.main.id\n  desired_count = 1\n  launch_type   = "FARGATE"\n}',
    );
  if (has(/Load Balancer/))
    blocks.push(
      'resource "aws_lb" "api" {\n  load_balancer_type = "application"\n}',
    );
  if (has(/API Gateway/))
    blocks.push(
      'resource "aws_apigatewayv2_api" "http" {\n  name          = "' +
        project.name +
        '"\n  protocol_type = "HTTP"\n}',
    );
  if (has(/RDS/))
    blocks.push(
      'resource "aws_db_instance" "main" {\n  engine                  = "postgres"\n  instance_class          = "db.t4g.micro"\n  allocated_storage       = 20\n  backup_retention_period = ' +
        (has(/30 dias/) ? 30 : 7) +
        "\n}",
    );
  if (has(/ElastiCache/))
    blocks.push(
      'resource "aws_elasticache_cluster" "redis" {\n  engine    = "redis"\n  node_type = "cache.t4g.micro"\n}',
    );
  if (has(/S3/))
    blocks.push(
      'resource "aws_s3_bucket" "assets" {\n  bucket = "' +
        project.name +
        '-assets"\n}',
    );
  if (has(/CloudFront/))
    blocks.push(
      'resource "aws_cloudfront_distribution" "cdn" {\n  enabled = true\n}',
    );
  if (has(/Secrets/))
    blocks.push(
      'resource "aws_secretsmanager_secret" "app" {\n  name = "' +
        project.name +
        '/app"\n}',
    );
  if (has(/CloudWatch/))
    blocks.push(
      'resource "aws_cloudwatch_log_group" "app" {\n  retention_in_days = 14\n}',
    );
  if (has(/Staging/))
    blocks.push(
      'module "staging" {\n  source   = "./modules/staging"\n  schedule = "business_hours"\n}',
    );
  const header = `# infrAI · ${project.name}\n# Gerado para revisão. Nada é aplicado automaticamente na sua conta.\n`;
  return [
    {
      path: "infra/main.tf",
      content: `${header}terraform {\n  required_providers {\n    aws = { source = "hashicorp/aws", version = "~> 5.0" }\n  }\n}\n\nprovider "aws" {\n  region = var.region\n}\n\n${blocks.join("\n\n")}\n`,
    },
    {
      path: "infra/variables.tf",
      content: `variable "region" {\n  type    = string\n  default = "${REGION}"\n}\n`,
    },
    {
      path: "infra/outputs.tf",
      content: 'output "vpc_id" {\n  value = aws_vpc.main.id\n}\n',
    },
    {
      path: "infra/README.md",
      content: `# Infraestrutura de ${project.name}\n\nRode \`terraform init\` e \`terraform plan\` antes de aplicar. Este pacote foi gerado no modo demonstração do infrAI.\n`,
    },
  ];
}

function generationView(generation) {
  const elapsed = Date.now() - generation.startedAt;
  const stages = [
    [1200, "QUEUED"],
    [2400, "CONTEXT"],
    [5000, "GENERATING"],
    [7000, "VALIDATING"],
  ];
  const base = {
    id: generation.id,
    recommendationId: generation.recommendationId,
    baseCommitSha: "a1b2c3d4e5f60718",
    baseBranch: "main",
    headBranch: `infrai/terraform-${generation.id.slice(0, 8)}`,
    pullRequestUrl: generation.pullRequestUrl ?? null,
    expiresAt: new Date(
      generation.startedAt + 24 * 60 * 60 * 1000,
    ).toISOString(),
  };
  const stage = stages.find(([until]) => elapsed < until);
  if (stage)
    return {
      ...base,
      valid: false,
      contentHash: "",
      files: [],
      generationStatus: elapsed < 1200 ? "PENDENTE" : "PROCESSANDO",
      stage: stage[1],
      errorCode: null,
      status: "PROCESSANDO",
    };
  return {
    ...base,
    valid: true,
    contentHash: generation.contentHash,
    files: generation.files,
    generationStatus: "CONCLUIDA",
    stage: "COMPLETED",
    errorCode: null,
    status: generation.pullRequestUrl ? "PUBLISHED" : "PREVIEW",
  };
}

/* -------------------------------------------------------------- server */

function send(res, status, body, origin) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": origin || "*",
    "access-control-allow-headers":
      "authorization, content-type, apikey, x-client-info, x-supabase-api-version",
    "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "access-control-expose-headers": "x-supabase-api-version",
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function currentUser(req) {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  return tokens.get(token) ?? null;
}

const notFound = { message: "Recurso não encontrado no modo demonstração." };

async function handleAuth(req, res, url, origin) {
  const path = url.pathname.replace(/^\/auth\/v1/, "");
  if (path === "/settings")
    return send(
      res,
      200,
      {
        external: { email: true, github: true },
        disable_signup: false,
        mailer_autoconfirm: true,
      },
      origin,
    );
  if (path === "/authorize") {
    // OAuth in demo mode: return straight to the app with a session in the hash.
    const target =
      url.searchParams.get("redirect_to") ?? "http://localhost:3000/login";
    const session = sessionFor(demoUser("enzo@github.demo", "Enzo Rodrigues"));
    const hash = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: String(session.expires_in),
      expires_at: String(session.expires_at),
      token_type: "bearer",
      provider_token: "demo",
    });
    res.writeHead(302, { location: `${target}#${hash}` });
    return res.end();
  }
  const body = req.method === "GET" ? {} : await readBody(req);
  if (path === "/token") {
    const grant = url.searchParams.get("grant_type");
    const user =
      grant === "refresh_token"
        ? tokens.get(body.refresh_token)
        : demoUser(body.email ?? "enzo@example.com");
    if (!user)
      return send(
        res,
        400,
        { error: "invalid_grant", error_description: "Invalid Refresh Token" },
        origin,
      );
    return send(res, 200, sessionFor(user), origin);
  }
  if (path === "/signup")
    return send(
      res,
      200,
      sessionFor(
        demoUser(body.email ?? "enzo@example.com", body.data?.full_name),
      ),
      origin,
    );
  if (path === "/user") {
    const user = currentUser(req);
    if (!user)
      return send(res, 401, { message: "Auth session missing" }, origin);
    if (req.method === "PUT") user.updated_at = now();
    return send(res, 200, user, origin);
  }
  if (path === "/logout") return send(res, 204, undefined, origin);
  if (path === "/recover") return send(res, 200, {}, origin);
  return send(res, 404, notFound, origin);
}

async function handleApi(req, res, url, origin) {
  if (!currentUser(req))
    return send(
      res,
      401,
      { message: "Entre na sua conta para continuar." },
      origin,
    );
  const path = url.pathname.replace(/^\/v1/, "");
  const method = req.method;
  let match;

  if ((match = path.match(/^\/projects\/([^/]+)\/deployments(?:\/|$)/))) {
    const project = projects.get(match[1]);
    if (!project)
      return send(res, 404, { message: "Projeto não encontrado." }, origin);
    const generation = generations.get(project.id);
    const codebase = codebases.get(project.id);
    const artifacts = [];
    if (generation && generationView(generation).valid)
      artifacts.push({
        id: generation.id,
        sourceKind: "terraform",
        createdAt: new Date(generation.startedAt).toISOString(),
      });
    if (
      codebase?.terraformIncluded &&
      ["READY", "PUBLISHED"].includes(codebase.status)
    )
      artifacts.push({
        id: codebase.id,
        sourceKind: "codebase",
        createdAt: new Date(codebase.startedAt).toISOString(),
      });
    if (
      await handleDemoDeployments({
        req,
        res,
        path,
        project,
        artifacts,
        origin,
        send,
        readBody,
      })
    )
      return;
  }

  if (path === "/projects" && method === "GET") {
    const list = [...projects.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    return send(res, 200, { projects: list, catalogSize: 42 }, origin);
  }
  if (path === "/projects" && method === "POST") {
    const body = await readBody(req);
    const project = addProject({
      name: body.name,
      description: body.description,
      origin: body.origin ?? "GREENFIELD",
    });
    return send(res, 201, { id: project.id, name: project.name }, origin);
  }
  if ((match = path.match(/^\/projects\/([^/]+)$/))) {
    const project = projects.get(match[1]);
    if (!project)
      return send(res, 404, { message: "Projeto não encontrado." }, origin);
    if (method === "DELETE") {
      projects.delete(project.id);
      connections.delete(project.id);
      return send(res, 200, { id: project.id, deleted: true }, origin);
    }
    return send(res, 200, project, origin);
  }

  if (path === "/agent/status")
    return send(res, 200, { enabled: true, model: "demo" }, origin);
  if ((match = path.match(/^\/agent\/projects\/([^/]+)\/sessions$/))) {
    if (method === "POST")
      return send(res, 201, { id: addSession(match[1]).id }, origin);
    const list = [...sessions.values()]
      .filter((session) => session.projectId === match[1])
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return send(
      res,
      200,
      list.map(({ id, status, createdAt }) => ({ id, status, createdAt })),
      origin,
    );
  }
  if ((match = path.match(/^\/agent\/sessions\/([^/]+)$/))) {
    const session = sessions.get(match[1]);
    if (!session)
      return send(res, 404, { message: "Conversa não encontrada." }, origin);
    const { changes: _changes, createdAt: _createdAt, ...view } = session;
    return send(res, 200, view, origin);
  }
  if (
    method === "POST" &&
    (match = path.match(/^\/agent\/sessions\/([^/]+)\/diagram$/))
  ) {
    const source = sessions.get(match[1]);
    const body = await readBody(req);
    if (!source?.draft)
      return send(res, 404, { message: "Conversa não encontrada." }, origin);
    if (
      source.draftId !== body.draftId ||
      (source.draft.diagramRevision ?? null) !== body.diagramRevision
    )
      return send(
        res,
        409,
        {
          message:
            "O diagrama mudou. Reabra a conversa antes de editar novamente.",
        },
        origin,
      );
    if (source.lockedUntil && new Date(source.lockedUntil) > new Date())
      return send(res, 409, { message: "Aguarde o turno terminar." }, origin);
    const changed =
      JSON.stringify(source.draft.plan.resources ?? []) !==
        JSON.stringify(body.resources ?? []) ||
      JSON.stringify(source.draft.plan.connections ?? []) !==
        JSON.stringify(body.connections);
    const next =
      changed && source.confirmedRecommendationId
        ? addSession(source.projectId)
        : source;
    next.draft = structuredClone(source.draft);
    next.draft.diagramLayout = body.layout;
    next.draft.diagramRevision = randomUUID();
    if (changed) {
      delete next.draft.plan.items;
      next.draft.plan.provider = "aws";
      next.draft.plan.pricingStatus = "UNESTIMATED";
      next.draft.plan.resources = body.resources;
      next.draft.plan.connections = body.connections;
      next.draft.plan.services = (body.resources ?? []).map((resource) => ({
        slug: resource.type.replaceAll("_", "-"),
        quantity: resource.quantity,
        justification: resource.purpose,
      }));
      next.draft.quote = null;
      next.draftId = randomUUID();
      next.turns.push(
        turn(
          "Editei os recursos e as conexões no diagrama.",
          "Alterações manuais salvas. Revise o diagrama e os recursos antes de aprovar a infraestrutura.",
        ),
      );
    } else if (next.confirmedRecommendationId) {
      const project = projects.get(next.projectId);
      for (const profile of project.demandProfiles)
        for (const recommendation of profile.recommendations) {
          if (recommendation.id === next.confirmedRecommendationId)
            for (const alternative of recommendation.alternatives)
              alternative.architectureSpec = {
                ...alternative.architectureSpec,
                diagramLayout: body.layout,
              };
        }
    }
    return send(res, 200, next, origin);
  }
  if ((match = path.match(/^\/agent\/sessions\/([^/]+)\/messages$/))) {
    const session = sessions.get(match[1]);
    if (!session)
      return send(res, 404, { message: "Conversa não encontrada." }, origin);
    if (session.status !== "ACTIVE")
      return send(
        res,
        409,
        { message: "Esta conversa foi encerrada." },
        origin,
      );
    const body = await readBody(req);
    const project = projects.get(session.projectId);
    const message = String(body.message ?? "").trim();
    const entry = turn(message, null, "PROCESSING");
    session.turns.push(entry);
    session.lockedUntil = new Date(Date.now() + 90_000).toISOString();
    let dropped = false;
    res.on("close", () => {
      if (!res.writableEnded) dropped = true;
    });
    const kickoff =
      message.startsWith(IDEA_KICKOFF) || message.startsWith(CODE_KICKOFF);
    await wait(session.draft ? 2500 : 500);
    session.lockedUntil = null;
    if (dropped) {
      Object.assign(entry, {
        status: "FAILED",
        stopReason: "cancelled",
        answer: "A consulta foi interrompida. Nenhuma proposta foi confirmada.",
      });
      return;
    }
    const text = message.toLowerCase();
    if (!session.draft) {
      const questions = [
        "Quantas pessoas você espera usando a aplicação ao mesmo tempo no lançamento?",
        "Você já possui um domínio para a aplicação?",
        "A infraestrutura precisa de um ambiente separado para testes?",
      ];
      session.intake ??= { answers: [] };
      if (!kickoff) {
        if (
          /^(?:não sei|nao sei|talvez|ok|pode continuar|gere logo)[.!]*$/i.test(
            message,
          )
        ) {
          entry.answer = `Podemos definir isso juntos. ${questions[session.intake.answers.length]}`;
        } else session.intake.answers.push(message);
      }
      if (session.intake.answers.length < questions.length) {
        entry.answer ??= questions[session.intake.answers.length];
        entry.calls = [
          {
            name: "perguntar_ao_usuario",
            durationMs: 0,
            result: {
              question: entry.answer,
              summary: session.intake.answers.join("; "),
            },
          },
        ];
      } else {
        session.draft = draftFor(project, session.changes);
        session.draft.plan.assumptions.push(
          ...session.intake.answers.map(
            (answer, index) => `${questions[index]} Resposta: ${answer}`,
          ),
        );
        session.draftId = randomUUID();
        entry.answer =
          project.origin === "EXISTING_CODEBASE"
            ? codeAnswer(connections.get(project.id)?.fullName ?? project.name)
            : ideaAnswer(project);
      }
    } else {
      const key = /barat|custo|econom|caro|menos|reduz/.test(text)
        ? "cheaper"
        : /staging|homolog|teste/.test(text)
          ? "staging"
          : /backup|snapshot|restaur/.test(text)
            ? "backup"
            : null;
      if (key && !session.changes[key]) {
        session.changes = { ...session.changes, [key]: true };
        session.draft = draftFor(project, session.changes);
        session.draftId = randomUUID();
        entry.answer = changeAnswer(key, session.changes);
      } else
        entry.answer = key
          ? "Essa mudança já está aplicada na proposta atual."
          : "No modo demonstração consigo ajustar ambientes e backups. Tente uma das sugestões abaixo ou descreva o ajuste com outras palavras.";
    }
    Object.assign(entry, { status: "COMPLETED", stopReason: "final_answer" });
    project.updatedAt = now();
    const { changes: _changes, createdAt: _createdAt, ...view } = session;
    return send(res, 200, view, origin);
  }
  if ((match = path.match(/^\/agent\/sessions\/([^/]+)\/confirm$/))) {
    const session = sessions.get(match[1]);
    const body = await readBody(req);
    if (!session?.draft || session.draftId !== body.draftId)
      return send(
        res,
        409,
        {
          message: "A proposta mudou. Revise a versão atual antes de aprovar.",
        },
        origin,
      );
    if (!session.confirmedRecommendationId) confirm(session);
    return send(
      res,
      200,
      { recommendationId: session.confirmedRecommendationId },
      origin,
    );
  }

  if (path === "/integrations/github/installations")
    return send(
      res,
      200,
      [
        {
          id: "11111111-2222-4333-8444-555555555555",
          accountLogin: "enzo-rodrigues",
          accountType: "USER",
          repositorySelection: "SELECTED",
          status: "ACTIVE",
        },
      ],
      origin,
    );
  if (
    path.match(/^\/integrations\/github\/installations\/[^/]+\/repositories$/)
  )
    return send(
      res,
      200,
      [
        {
          id: "101",
          name: "loja-online",
          fullName: "enzo-rodrigues/loja-online",
          private: true,
          archived: false,
          defaultBranch: "main",
          ownerLogin: "enzo-rodrigues",
        },
        {
          id: "102",
          name: "api-pagamentos",
          fullName: "enzo-rodrigues/api-pagamentos",
          private: false,
          archived: false,
          defaultBranch: "main",
          ownerLogin: "enzo-rodrigues",
        },
        {
          id: "103",
          name: "bot-discord",
          fullName: "miqueias-telles/bot-discord",
          private: false,
          archived: false,
          defaultBranch: "develop",
          ownerLogin: "miqueias-telles",
        },
      ],
      origin,
    );
  if (
    path === "/integrations/github/install" ||
    path === "/integrations/github/reconnect"
  )
    return send(
      res,
      200,
      {
        startUrl: `${origin || "http://localhost:3000"}/integracoes/github/callback?account=enzo-rodrigues`,
      },
      origin,
    );
  if (
    (match = path.match(
      /^\/integrations\/github\/projects\/([^/]+)\/repository$/,
    ))
  ) {
    const body = await readBody(req);
    const names = {
      101: ["enzo-rodrigues/loja-online", "main"],
      102: ["enzo-rodrigues/api-pagamentos", "main"],
      103: ["miqueias-telles/bot-discord", "develop"],
    };
    const [fullName, defaultBranch] = names[body.repositoryId] ?? [
      "enzo-rodrigues/projeto",
      "main",
    ];
    connections.set(match[1], { fullName, defaultBranch });
    return send(res, 200, { projectId: match[1], fullName }, origin);
  }

  // In-memory codebase fixtures let the entire chat be reviewed without GitHub or GLM.
  if ((match = path.match(/^\/projects\/([^/]+)\/codebase\/(.+)$/))) {
    const [, projectId, action] = match;
    const project = projects.get(projectId);
    if (!project) return send(res, 404, notFound, origin);
    let artifact = codebases.get(projectId);
    if (
      artifact?.status === "GENERATING" &&
      Date.now() - artifact.startedAt >= 3500
    ) {
      artifact.status = "READY";
      artifact.stage = "DONE";
      artifact.terraformIncluded = true;
    }
    if (action === "latest" && method === "GET")
      return send(res, 200, artifact ?? null, origin);
    if (action === "prepare" && method === "POST") {
      const body = await readBody(req);
      const recommendation = project.demandProfiles[0]?.recommendations[0];
      if (
        recommendation?.status !== "CONCLUIDA" ||
        body.recommendationId !== recommendation.id
      )
        return send(
          res,
          409,
          { message: "Aprove a proposta antes de gerar a entrega." },
          origin,
        );
      artifact = {
        id: randomUUID(),
        installationId: body.installationId,
        accountLogin: "enzo-rodrigues",
        repositoryName: body.repositoryName,
        private: body.private,
        stack: body.stack ?? {
          frontend: "next",
          backend: "hono",
          runtime: "node",
          database: "postgres",
          orm: "drizzle",
          auth: "better-auth",
        },
        contentHash: randomUUID().replaceAll("-", "").padEnd(64, "a"),
        files: [
          {
            path: "README.md",
            content:
              "# Demonstração do infrAI\n\nArquivos fictícios para revisar a entrega no chat. Nenhuma infraestrutura é provisionada e nenhum repositório é criado.\n",
          },
          {
            path: "package.json",
            content: JSON.stringify(
              {
                name: body.repositoryName,
                private: true,
                scripts: { dev: "next dev" },
              },
              null,
              2,
            ),
          },
          ...terraformFiles(project).map((file) => ({
            ...file,
            path: `infra/terraform/${file.path}`,
          })),
        ],
        status: "GENERATING",
        startedAt: Date.now(),
        stage: "TERRAFORM",
        terraformIncluded: false,
        terraformFileCount: terraformFiles(project).length,
        recommendationId: recommendation.id,
        deliveryMode: "INITIAL",
        errorCode: null,
        repositoryUrl: null,
        commitSha: null,
        canRetry: false,
        pullRequestUrl: null,
      };
      codebases.set(projectId, artifact);
      return send(res, 202, artifact, origin);
    }
    if (action === `${artifact?.id}/publish` && method === "POST") {
      const body = await readBody(req);
      if (
        !artifact ||
        artifact.status !== "READY" ||
        !body.confirm ||
        body.contentHash !== artifact.contentHash
      )
        return send(
          res,
          409,
          { message: "Revise os arquivos antes de publicar." },
          origin,
        );
      // Simulated publication only: no requests are made to GitHub.
      artifact.status = "PUBLISHED";
      artifact.repositoryUrl = `https://github.com/${artifact.accountLogin}/${artifact.repositoryName}`;
      artifact.commitSha = "demo";
      const query = new URLSearchParams({
        projeto: projectId,
        entrega: "codebase",
        published: "1",
      });
      return send(
        res,
        200,
        { startUrl: `${origin || "http://localhost:3000"}/?${query}` },
        origin,
      );
    }
    return send(res, 404, notFound, origin);
  }

  if ((match = path.match(/^\/projects\/([^/]+)\/terraform\/(.+)$/))) {
    const [, projectId, rest] = match;
    const inspection = inspections.get(projectId);
    if (rest === "inspect") {
      if (!connections.has(projectId))
        return send(
          res,
          404,
          { message: "Conecte um repositório ativo." },
          origin,
        );
      const created = newInspection(projectId);
      inspections.set(projectId, created);
      return send(res, 202, inspectionStatus(created), origin);
    }
    if (rest === "inspections/latest")
      return send(
        res,
        200,
        inspection ? inspectionStatus(inspection) : null,
        origin,
      );
    if (rest.match(/^inspections\/[^/]+\/cancel$/) && inspection) {
      inspection.cancelled = true;
      return send(res, 200, inspectionStatus(inspection), origin);
    }
    if (rest.match(/^inspections\/[^/]+\/files$/)) {
      const query = url.searchParams.get("query") ?? "";
      const files = FILES.filter((file) =>
        file.toLowerCase().includes(query.toLowerCase()),
      );
      return send(
        res,
        200,
        {
          inspectionId: inspection?.id,
          commitSha: "a1b2c3d4e5f60718",
          files: files.map((file) => ({ path: file, sizeBytes: 1200 })),
          total: files.length,
          nextOffset: null,
        },
        origin,
      );
    }
    if (rest === "inspection")
      return send(
        res,
        200,
        inspection && inspectionStatus(inspection).status === "CONCLUIDA"
          ? snapshotFor(inspection)
          : null,
        origin,
      );
    if (rest === "prepare") {
      const project = projects.get(projectId);
      const { recommendationId } = await readBody(req);
      const files = terraformFiles(project);
      const generation = {
        id: randomUUID(),
        recommendationId,
        startedAt: Date.now(),
        files,
        contentHash: randomUUID()
          .replace(/-/g, "")
          .padEnd(64, "a")
          .slice(0, 64),
        pullRequestUrl: null,
      };
      generations.set(projectId, generation);
      return send(res, 202, generationView(generation), origin);
    }
    if (rest === "latest") {
      const generation = generations.get(projectId);
      return send(
        res,
        200,
        generation ? generationView(generation) : null,
        origin,
      );
    }
    if (rest.match(/^[^/]+\/publish$/)) {
      const generation = generations.get(projectId);
      if (!generation) return send(res, 404, notFound, origin);
      const repository =
        connections.get(projectId)?.fullName ?? "enzo-rodrigues/projeto";
      generation.pullRequestUrl = `https://github.com/${repository}/pulls`;
      await wait(1200);
      return send(res, 200, generationView(generation), origin);
    }
  }
  return send(res, 404, notFound, origin);
}

export function startDemoServer(port = 3999) {
  seed();
  const server = createServer((req, res) => {
    const origin = req.headers.origin;
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": origin || "*",
        "access-control-allow-headers":
          req.headers["access-control-request-headers"] ??
          "authorization, content-type, apikey, x-client-info",
        "access-control-allow-methods":
          "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "access-control-max-age": "600",
      });
      return res.end();
    }
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    const handler = url.pathname.startsWith("/auth/v1")
      ? handleAuth
      : url.pathname.startsWith("/v1/")
        ? handleApi
        : null;
    if (!handler) return send(res, 404, notFound, origin);
    handler(req, res, url, origin).catch((error) => {
      console.error(error);
      if (!res.headersSent)
        send(
          res,
          500,
          { message: "Erro no servidor de demonstração." },
          origin,
        );
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "localhost", () => resolve(server));
  });
}
