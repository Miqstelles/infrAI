import "dotenv/config";
import { createHash } from "node:crypto";
import { createMaintenanceContext } from "../apps/api/src/database/maintenance-context.ts";
import {
  ArtifactGenerationKind,
  ArtifactGenerationStatus,
  GitHubAccountType,
  GitHubInstallationStatus,
  GitHubRepositorySelection,
  ProjectOrigin,
  RecommendationAttemptStatus,
  RecommendationStatus,
  RepositoryDeliveryStatus,
  ServiceCategory,
  SourceInspectionStatus,
  SourceSnapshotKind,
} from "./generated/client/enums.ts";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DIRECT_URL or DATABASE_URL is required to run the seed");
}

const databaseHostname = new URL(connectionString).hostname;
const isLocalDatabase = ["127.0.0.1", "localhost", "::1"].includes(
  databaseHostname,
);

if (!isLocalDatabase && process.env.ALLOW_DEMO_SEED !== "true") {
  throw new Error(
    "The demo seed is blocked outside localhost. Set ALLOW_DEMO_SEED=true only for an isolated non-production database.",
  );
}

const { repositories, disconnect } = createMaintenanceContext(connectionString);

const ids = {
  users: {
    ana: "10000000-0000-4000-8000-000000000001",
    bruno: "10000000-0000-4000-8000-000000000002",
  },
  projects: {
    store: "20000000-0000-4000-8000-000000000001",
    scheduling: "20000000-0000-4000-8000-000000000002",
    portal: "20000000-0000-4000-8000-000000000003",
  },
  demandProfiles: {
    store: "30000000-0000-4000-8000-000000000001",
    scheduling: "30000000-0000-4000-8000-000000000002",
    portal: "30000000-0000-4000-8000-000000000003",
  },
  recommendations: {
    completed: "40000000-0000-4000-8000-000000000001",
    failed: "40000000-0000-4000-8000-000000000002",
    processing: "40000000-0000-4000-8000-000000000003",
  },
  alternatives: {
    aws: "50000000-0000-4000-8000-000000000001",
    gcp: "50000000-0000-4000-8000-000000000002",
  },
  items: {
    ec2: "60000000-0000-4000-8000-000000000001",
    rds: "60000000-0000-4000-8000-000000000002",
    s3: "60000000-0000-4000-8000-000000000003",
    cloudWatch: "60000000-0000-4000-8000-000000000004",
    cloudRun: "60000000-0000-4000-8000-000000000005",
    cloudSql: "60000000-0000-4000-8000-000000000006",
    cloudStorage: "60000000-0000-4000-8000-000000000007",
  },
  share: "70000000-0000-4000-8000-000000000001",
  attempts: {
    success: "80000000-0000-4000-8000-000000000001",
    failed: "80000000-0000-4000-8000-000000000002",
    processing: "80000000-0000-4000-8000-000000000003",
  },
  correlations: {
    success: "90000000-0000-4000-8000-000000000001",
    failed: "90000000-0000-4000-8000-000000000002",
    processing: "90000000-0000-4000-8000-000000000003",
  },
  sourceSnapshots: {
    scheduling: "c1000000-0000-4000-8000-000000000001",
  },
  infrastructurePlans: {
    aws: "c2000000-0000-4000-8000-000000000001",
  },
  artifactGenerations: {
    aws: "c3000000-0000-4000-8000-000000000001",
  },
  generatedArtifacts: {
    aws: "c4000000-0000-4000-8000-000000000001",
  },
  githubInstallations: {
    ana: "d1000000-0000-4000-8000-000000000001",
  },
  repositoryConnections: {
    store: "d2000000-0000-4000-8000-000000000001",
    scheduling: "d2000000-0000-4000-8000-000000000002",
  },
  repositoryDeliveries: {
    store: "d3000000-0000-4000-8000-000000000001",
  },
} as const;

const providers = [
  { name: "Amazon Web Services", slug: "aws" },
  { name: "Microsoft Azure", slug: "azure" },
  { name: "Google Cloud", slug: "gcp" },
] as const;

type CatalogSeed = {
  id: string;
  providerSlug: (typeof providers)[number]["slug"];
  name: string;
  slug: string;
  category: ServiceCategory;
  description: string;
  useCases: string[];
  limitations: string[];
  price: {
    id: string;
    region: string;
    billingUnit: string;
    unitPrice: string;
  };
};

const catalog: CatalogSeed[] = [
  {
    id: "a1000000-0000-4000-8000-000000000001",
    providerSlug: "aws",
    name: "Amazon EC2",
    slug: "amazon-ec2",
    category: ServiceCategory.COMPUTACAO,
    description:
      "Máquina virtual para executar a aplicação web e tarefas de backend.",
    useCases: ["APIs", "aplicações web", "workers"],
    limitations: [
      "Exige administração do sistema operacional",
      "custo contínuo enquanto ligada",
    ],
    price: {
      id: "b1000000-0000-4000-8000-000000000001",
      region: "demo-sa-east-1",
      billingUnit: "instancia-mes",
      unitPrice: "34.50000000",
    },
  },
  {
    id: "a1000000-0000-4000-8000-000000000002",
    providerSlug: "aws",
    name: "Amazon RDS for PostgreSQL",
    slug: "amazon-rds-postgresql",
    category: ServiceCategory.BANCO_DE_DADOS,
    description: "PostgreSQL gerenciado com backups e manutenção automatizada.",
    useCases: ["dados transacionais", "catálogo", "pedidos"],
    limitations: [
      "Custo mínimo por instância",
      "menos controle que PostgreSQL autogerenciado",
    ],
    price: {
      id: "b1000000-0000-4000-8000-000000000002",
      region: "demo-sa-east-1",
      billingUnit: "instancia-mes",
      unitPrice: "62.00000000",
    },
  },
  {
    id: "a1000000-0000-4000-8000-000000000003",
    providerSlug: "aws",
    name: "Amazon S3",
    slug: "amazon-s3",
    category: ServiceCategory.ARMAZENAMENTO,
    description:
      "Armazenamento de objetos para imagens, documentos e arquivos exportados.",
    useCases: ["imagens de produtos", "relatórios", "backups"],
    limitations: ["Transferência e operações podem gerar custos adicionais"],
    price: {
      id: "b1000000-0000-4000-8000-000000000003",
      region: "demo-sa-east-1",
      billingUnit: "gb-mes",
      unitPrice: "0.12000000",
    },
  },
  {
    id: "a1000000-0000-4000-8000-000000000004",
    providerSlug: "aws",
    name: "Amazon CloudWatch",
    slug: "amazon-cloudwatch",
    category: ServiceCategory.OBSERVABILIDADE,
    description: "Centralização de logs, métricas e alertas operacionais.",
    useCases: ["logs da aplicação", "métricas", "alertas"],
    limitations: ["Retenção e volume de logs precisam ser controlados"],
    price: {
      id: "b1000000-0000-4000-8000-000000000004",
      region: "demo-sa-east-1",
      billingUnit: "pacote-mes",
      unitPrice: "8.50000000",
    },
  },
  {
    id: "a2000000-0000-4000-8000-000000000001",
    providerSlug: "gcp",
    name: "Google Cloud Run",
    slug: "google-cloud-run",
    category: ServiceCategory.HOSPEDAGEM,
    description: "Execução serverless de containers com escala automática.",
    useCases: ["APIs HTTP", "frontend SSR", "serviços stateless"],
    limitations: [
      "Aplicações devem ser stateless",
      "cold start em baixa utilização",
    ],
    price: {
      id: "b2000000-0000-4000-8000-000000000001",
      region: "demo-southamerica-east1",
      billingUnit: "servico-mes",
      unitPrice: "25.00000000",
    },
  },
  {
    id: "a2000000-0000-4000-8000-000000000002",
    providerSlug: "gcp",
    name: "Google Cloud SQL for PostgreSQL",
    slug: "google-cloud-sql-postgresql",
    category: ServiceCategory.BANCO_DE_DADOS,
    description: "PostgreSQL gerenciado integrado ao ecossistema Google Cloud.",
    useCases: ["dados transacionais", "histórico", "catálogo"],
    limitations: ["Instância mantém custo base mesmo com pouco tráfego"],
    price: {
      id: "b2000000-0000-4000-8000-000000000002",
      region: "demo-southamerica-east1",
      billingUnit: "instancia-mes",
      unitPrice: "59.00000000",
    },
  },
  {
    id: "a2000000-0000-4000-8000-000000000003",
    providerSlug: "gcp",
    name: "Google Cloud Storage",
    slug: "google-cloud-storage",
    category: ServiceCategory.ARMAZENAMENTO,
    description: "Armazenamento de objetos durável para conteúdo e relatórios.",
    useCases: ["mídia", "arquivos", "exports"],
    limitations: [
      "Egress e operações não estão incluídos no valor demonstrativo",
    ],
    price: {
      id: "b2000000-0000-4000-8000-000000000003",
      region: "demo-southamerica-east1",
      billingUnit: "gb-mes",
      unitPrice: "0.10000000",
    },
  },
  {
    id: "a3000000-0000-4000-8000-000000000001",
    providerSlug: "azure",
    name: "Azure App Service",
    slug: "azure-app-service",
    category: ServiceCategory.HOSPEDAGEM,
    description: "Hospedagem gerenciada de aplicações web e APIs.",
    useCases: ["aplicações web", "APIs", "deploy contínuo"],
    limitations: ["Escala e recursos variam conforme o plano"],
    price: {
      id: "b3000000-0000-4000-8000-000000000001",
      region: "demo-brazil-south",
      billingUnit: "plano-mes",
      unitPrice: "41.00000000",
    },
  },
  {
    id: "a3000000-0000-4000-8000-000000000002",
    providerSlug: "azure",
    name: "Azure Database for PostgreSQL",
    slug: "azure-database-postgresql",
    category: ServiceCategory.BANCO_DE_DADOS,
    description: "PostgreSQL gerenciado com backups automáticos.",
    useCases: ["dados transacionais", "SaaS", "aplicações corporativas"],
    limitations: ["Possui custo mínimo de capacidade provisionada"],
    price: {
      id: "b3000000-0000-4000-8000-000000000002",
      region: "demo-brazil-south",
      billingUnit: "instancia-mes",
      unitPrice: "64.00000000",
    },
  },
  {
    id: "a3000000-0000-4000-8000-000000000003",
    providerSlug: "azure",
    name: "Azure Blob Storage",
    slug: "azure-blob-storage",
    category: ServiceCategory.ARMAZENAMENTO,
    description: "Armazenamento de objetos para mídia e documentos.",
    useCases: ["uploads", "documentos", "arquivos estáticos"],
    limitations: ["Operações e transferência podem alterar o custo final"],
    price: {
      id: "b3000000-0000-4000-8000-000000000003",
      region: "demo-brazil-south",
      billingUnit: "gb-mes",
      unitPrice: "0.11000000",
    },
  },
];

async function seedUsers(): Promise<void> {
  const users = [
    {
      id: ids.users.ana,
      email: "ana@infrai.local",
      name: "Ana Desenvolvedora",
    },
    {
      id: ids.users.bruno,
      email: "bruno@infrai.local",
      name: "Bruno Fundador",
    },
  ];

  for (const user of users) {
    await repositories.identity.upsertUser(user);
  }
}

async function seedCatalog(): Promise<
  Map<string, { serviceId: string; priceId: string }>
> {
  const providerIds = new Map<string, string>();

  for (const provider of providers) {
    const savedProvider = await repositories.catalog.seedUpsertCloudProvider({
      where: { slug: provider.slug },
      update: { name: provider.name, active: true },
      create: provider,
    });
    providerIds.set(provider.slug, savedProvider.id);
  }

  const references = new Map<string, { serviceId: string; priceId: string }>();

  for (const entry of catalog) {
    const providerId = providerIds.get(entry.providerSlug);
    if (!providerId)
      throw new Error(`Provider not found for ${entry.providerSlug}`);

    const service = await repositories.catalog.seedUpsertCloudService({
      where: { providerId_slug: { providerId, slug: entry.slug } },
      update: {
        name: entry.name,
        category: entry.category,
        description: entry.description,
        useCases: entry.useCases,
        limitations: entry.limitations,
        active: true,
      },
      create: {
        id: entry.id,
        providerId,
        name: entry.name,
        slug: entry.slug,
        category: entry.category,
        description: entry.description,
        useCases: entry.useCases,
        limitations: entry.limitations,
      },
    });

    const existingPrice = await repositories.catalog.seedFindUniqueServicePrice(
      {
        where: { id: entry.price.id },
      },
    );
    const price =
      existingPrice ??
      (await repositories.catalog.seedCreateServicePrice({
        data: {
          id: entry.price.id,
          cloudServiceId: service.id,
          region: entry.price.region,
          currency: "USD",
          billingUnit: entry.price.billingUnit,
          unitPrice: entry.price.unitPrice,
          validFrom: new Date("2026-09-01T00:00:00.000Z"),
          collectedAt: new Date("2026-09-01T12:00:00.000Z"),
          sourceUrl: "https://example.invalid/infrai/demo-pricing",
        },
      }));

    references.set(entry.slug, { serviceId: service.id, priceId: price.id });
  }

  return references;
}

async function seedProjects(): Promise<void> {
  const projects = [
    {
      id: ids.projects.store,
      ownerId: ids.users.ana,
      name: "Loja Aurora",
      description:
        "E-commerce de produtos artesanais com checkout, catálogo e upload de imagens.",
      origin: ProjectOrigin.GREENFIELD,
    },
    {
      id: ids.projects.scheduling,
      ownerId: ids.users.ana,
      name: "AgendaFácil API",
      description:
        "API SaaS para agenda, confirmação de horários e notificações.",
      origin: ProjectOrigin.EXISTING_CODEBASE,
    },
    {
      id: ids.projects.portal,
      ownerId: ids.users.bruno,
      name: "Portal Norte",
      description:
        "Portal de conteúdo regional com picos de tráfego em dias de evento.",
      origin: ProjectOrigin.GREENFIELD,
    },
  ];

  for (const project of projects) {
    await repositories.projects.seedUpsertProject({
      where: { id: project.id },
      update: { ...project, archivedAt: null },
      create: project,
    });
  }

  const demandProfiles = [
    {
      id: ids.demandProfiles.store,
      projectId: ids.projects.store,
      productType: "E-commerce",
      stack: ["Next.js", "TypeScript", "PostgreSQL"],
      estimatedUsers: 5_000,
      monthlyBudget: "150.0000",
      requirements: {
        availability: "99.5%",
        scaling: "moderada",
        region: "Brasil",
        uploads: true,
      },
    },
    {
      id: ids.demandProfiles.scheduling,
      projectId: ids.projects.scheduling,
      productType: "API SaaS",
      stack: ["NestJS", "TypeScript", "PostgreSQL", "Redis"],
      estimatedUsers: 1_200,
      monthlyBudget: "80.0000",
      requirements: {
        availability: "99.9%",
        scaling: "baixa inicialmente",
        region: "Brasil",
        backgroundJobs: true,
      },
    },
    {
      id: ids.demandProfiles.portal,
      projectId: ids.projects.portal,
      productType: "Portal de conteúdo",
      stack: ["Next.js", "TypeScript", "PostgreSQL"],
      estimatedUsers: 20_000,
      monthlyBudget: "120.0000",
      requirements: {
        availability: "99.5%",
        scaling: "picos sazonais",
        region: "Brasil",
        cdn: true,
      },
    },
  ];

  for (const profile of demandProfiles) {
    const exists = await repositories.projects.seedFindUniqueDemandProfile({
      where: { id: profile.id },
      select: { id: true },
    });
    if (!exists)
      await repositories.projects.seedCreateDemandProfile({ data: profile });
  }
}

async function seedGenerationArtifacts(): Promise<void> {
  const sourceSnapshot =
    await repositories.projects.seedFindUniqueSourceSnapshot({
      where: { id: ids.sourceSnapshots.scheduling },
      select: { id: true },
    });

  if (!sourceSnapshot) {
    await repositories.projects.seedCreateSourceSnapshot({
      data: {
        id: ids.sourceSnapshots.scheduling,
        projectId: ids.projects.scheduling,
        originalFileName: "agendafacil-api.zip",
        storageKey: "demo/source/agendafacil-api.zip",
        contentSha256: createHash("sha256")
          .update("infrai-demo-agendafacil-source")
          .digest("hex"),
        sizeBytes: BigInt(248_320),
        inspectionStatus: SourceInspectionStatus.CONCLUIDA,
        detectedStack: ["NestJS", "TypeScript", "PostgreSQL", "Redis"],
        inspectionReport: {
          manifests: ["package.json", "pnpm-lock.yaml"],
          runtime: "node",
          packageManager: "pnpm",
          scriptsExecuted: false,
        },
        createdAt: new Date("2026-09-22T10:20:00.000Z"),
        inspectedAt: new Date("2026-09-22T10:20:02.000Z"),
        expiresAt: new Date("2027-09-22T10:20:00.000Z"),
      },
    });
  }

  const planDocument = {
    provider: "aws",
    region: "sa-east-1",
    application: {
      generator: "better-t-stack",
      frontend: "next",
      database: "postgres",
      orm: "prisma",
    },
    resources: [
      { service: "amazon-ec2", module: "application", quantity: 1 },
      { service: "amazon-rds-postgresql", module: "database", quantity: 1 },
      { service: "amazon-s3", module: "object-storage", quantity: 1 },
      { service: "amazon-cloudwatch", module: "observability", quantity: 1 },
    ],
  };

  const infrastructurePlan =
    await repositories.recommendations.seedFindUniqueInfrastructurePlan({
      where: { id: ids.infrastructurePlans.aws },
      select: { id: true },
    });

  if (!infrastructurePlan) {
    await repositories.recommendations.seedCreateInfrastructurePlan({
      data: {
        id: ids.infrastructurePlans.aws,
        alternativeId: ids.alternatives.aws,
        schemaVersion: "1.0.0",
        templateVersion: "aws-web-postgres-v1",
        planSha256: createHash("sha256")
          .update(JSON.stringify(planDocument))
          .digest("hex"),
        document: planDocument,
        createdAt: new Date("2026-09-20T14:06:00.000Z"),
      },
    });
  }

  const generation =
    await repositories.recommendations.seedFindUniqueArtifactGeneration({
      where: { id: ids.artifactGenerations.aws },
      select: { id: true },
    });

  if (!generation) {
    await repositories.recommendations.seedCreateArtifactGeneration({
      data: {
        id: ids.artifactGenerations.aws,
        infrastructurePlanId: ids.infrastructurePlans.aws,
        kind: ArtifactGenerationKind.SCAFFOLD_WITH_TERRAFORM,
        status: ArtifactGenerationStatus.CONCLUIDA,
        generatorVersion: "0.1.0-demo",
        terraformVersion: "1.13.3",
        validationReport: {
          format: { command: "terraform fmt -check", passed: true },
          init: { command: "terraform init -backend=false", passed: true },
          validate: { command: "terraform validate -json", passed: true },
          demo: true,
        },
        createdAt: new Date("2026-09-20T14:07:00.000Z"),
        startedAt: new Date("2026-09-20T14:07:01.000Z"),
        completedAt: new Date("2026-09-20T14:07:08.000Z"),
        artifact: {
          create: {
            id: ids.generatedArtifacts.aws,
            storageKey: "demo/artifacts/loja-aurora-aws.zip",
            fileName: "loja-aurora-aws.zip",
            sizeBytes: BigInt(512_000),
            sha256: createHash("sha256")
              .update("infrai-demo-loja-aurora-artifact")
              .digest("hex"),
            createdAt: new Date("2026-09-20T14:07:08.000Z"),
            expiresAt: new Date("2027-09-20T14:07:08.000Z"),
          },
        },
      },
    });
  }
}

async function seedGitHubIntegration(): Promise<void> {
  const installation =
    await repositories.github.seedFindUniqueGitHubInstallation({
      where: { id: ids.githubInstallations.ana },
      select: { id: true },
    });

  if (!installation) {
    await repositories.github.seedCreateGitHubInstallation({
      data: {
        id: ids.githubInstallations.ana,
        ownerId: ids.users.ana,
        githubInstallationId: BigInt(900_001),
        accountId: BigInt(800_001),
        accountLogin: "ana-demo",
        accountType: GitHubAccountType.USER,
        repositorySelection: GitHubRepositorySelection.SELECTED,
        status: GitHubInstallationStatus.ACTIVE,
        permissions: {
          metadata: "read",
          contents: "write",
          pullRequests: "write",
        },
        installedAt: new Date("2026-09-24T09:00:00.000Z"),
      },
    });
  }

  const demoRepositories = [
    {
      id: ids.repositoryConnections.store,
      projectId: ids.projects.store,
      githubRepositoryId: BigInt(700_001),
      name: "loja-aurora",
      fullName: "ana-demo/loja-aurora",
      private: false,
    },
    {
      id: ids.repositoryConnections.scheduling,
      projectId: ids.projects.scheduling,
      githubRepositoryId: BigInt(700_002),
      name: "agendafacil-api",
      fullName: "ana-demo/agendafacil-api",
      private: true,
    },
  ];

  for (const repository of demoRepositories) {
    const exists = await repositories.github.seedFindUniqueRepositoryConnection(
      {
        where: { id: repository.id },
        select: { id: true },
      },
    );

    if (!exists) {
      await repositories.github.seedCreateRepositoryConnection({
        data: {
          ...repository,
          installationId: ids.githubInstallations.ana,
          ownerLogin: "ana-demo",
          defaultBranch: "main",
          archived: false,
          connectedAt: new Date("2026-09-24T09:01:00.000Z"),
        },
      });
    }
  }

  const githubSnapshotId = "c1000000-0000-4000-8000-000000000002";
  const githubSnapshot =
    await repositories.projects.seedFindUniqueSourceSnapshot({
      where: { id: githubSnapshotId },
      select: { id: true },
    });

  if (!githubSnapshot) {
    await repositories.projects.seedCreateSourceSnapshot({
      data: {
        id: githubSnapshotId,
        projectId: ids.projects.scheduling,
        repositoryConnectionId: ids.repositoryConnections.scheduling,
        kind: SourceSnapshotKind.GITHUB_REPOSITORY,
        originalFileName: "ana-demo-agendafacil-api-4f3a2b1.zip",
        storageKey: "demo/github/agendafacil-api/4f3a2b1.zip",
        contentSha256: createHash("sha256")
          .update("infrai-demo-github-agendafacil-source")
          .digest("hex"),
        sizeBytes: BigInt(251_904),
        inspectionStatus: SourceInspectionStatus.CONCLUIDA,
        detectedStack: ["NestJS", "TypeScript", "PostgreSQL", "Redis"],
        inspectionReport: {
          manifests: ["package.json", "pnpm-lock.yaml"],
          runtime: "node",
          packageManager: "pnpm",
          scriptsExecuted: false,
          source: "github",
        },
        gitRef: "refs/heads/main",
        commitSha: "4f3a2b1c0d9e8f76543210abcdef1234567890ab",
        createdAt: new Date("2026-09-24T09:05:00.000Z"),
        inspectedAt: new Date("2026-09-24T09:05:03.000Z"),
        expiresAt: new Date("2027-09-24T09:05:00.000Z"),
      },
    });
  }
}

async function seedRepositoryDelivery(): Promise<void> {
  const delivery = await repositories.github.seedFindUniqueRepositoryDelivery({
    where: { id: ids.repositoryDeliveries.store },
    select: { id: true },
  });

  if (!delivery) {
    await repositories.github.seedCreateRepositoryDelivery({
      data: {
        id: ids.repositoryDeliveries.store,
        generationId: ids.artifactGenerations.aws,
        repositoryConnectionId: ids.repositoryConnections.store,
        status: RepositoryDeliveryStatus.PULL_REQUEST_ABERTO,
        baseBranch: "main",
        baseCommitSha: "1234567890abcdef1234567890abcdef12345678",
        headBranch: "infrai/terraform-aws-v1",
        headCommitSha: "abcdef1234567890abcdef1234567890abcdef12",
        pullRequestNumber: 12,
        pullRequestUrl: "https://github.com/ana-demo/loja-aurora/pull/12",
        createdAt: new Date("2026-09-24T09:10:00.000Z"),
        startedAt: new Date("2026-09-24T09:10:01.000Z"),
      },
    });
  }
}

function catalogReference(
  references: Map<string, { serviceId: string; priceId: string }>,
  slug: string,
): { serviceId: string; priceId: string } {
  const reference = references.get(slug);
  if (!reference) throw new Error(`Catalog reference not found for ${slug}`);
  return reference;
}

async function seedCompletedRecommendation(
  references: Map<string, { serviceId: string; priceId: string }>,
): Promise<void> {
  const exists =
    await repositories.recommendations.seedFindUniqueRecommendation({
      where: { id: ids.recommendations.completed },
      select: { id: true },
    });
  if (exists) return;

  const ec2 = catalogReference(references, "amazon-ec2");
  const rds = catalogReference(references, "amazon-rds-postgresql");
  const s3 = catalogReference(references, "amazon-s3");
  const cloudWatch = catalogReference(references, "amazon-cloudwatch");
  const cloudRun = catalogReference(references, "google-cloud-run");
  const cloudSql = catalogReference(references, "google-cloud-sql-postgresql");
  const cloudStorage = catalogReference(references, "google-cloud-storage");

  await repositories.recommendations.seedCompleted({
    recommendation: {
      data: {
        id: ids.recommendations.completed,
        demandProfileId: ids.demandProfiles.store,
        version: 1,
        status: RecommendationStatus.PROCESSANDO,
        idempotencyKey: "demo-loja-aurora-v1",
        llmModel: "demo-model-v1",
        createdAt: new Date("2026-09-20T14:00:00.000Z"),
      },
    },
    alternatives: {
      data: [
        {
          id: ids.alternatives.aws,
          recommendationId: ids.recommendations.completed,
          name: "AWS gerenciada",
          description:
            "Arquitetura tradicional e previsível, com aplicação em EC2 e serviços gerenciados.",
          estimatedMonthlyCost: "117.0000",
          currency: "USD",
          createdAt: new Date("2026-09-20T14:00:05.000Z"),
        },
        {
          id: ids.alternatives.gcp,
          recommendationId: ids.recommendations.completed,
          name: "Google Cloud serverless",
          description:
            "Alternativa com menos operação e escala automática para variações de tráfego.",
          estimatedMonthlyCost: "94.0000",
          currency: "USD",
          createdAt: new Date("2026-09-20T14:00:06.000Z"),
        },
      ],
    },
    items: {
      data: [
        {
          id: ids.items.ec2,
          alternativeId: ids.alternatives.aws,
          cloudServiceId: ec2.serviceId,
          appliedPriceId: ec2.priceId,
          quantity: "1.0000",
          configuration: { size: "small", instances: 1 },
          justification: "Hospeda o frontend Next.js e as rotas de API.",
          estimatedMonthlyCost: "34.5000",
        },
        {
          id: ids.items.rds,
          alternativeId: ids.alternatives.aws,
          cloudServiceId: rds.serviceId,
          appliedPriceId: rds.priceId,
          quantity: "1.0000",
          configuration: { engine: "postgresql", backups: true },
          justification:
            "Mantém pedidos e catálogo em banco relacional gerenciado.",
          estimatedMonthlyCost: "62.0000",
        },
        {
          id: ids.items.s3,
          alternativeId: ids.alternatives.aws,
          cloudServiceId: s3.serviceId,
          appliedPriceId: s3.priceId,
          quantity: "100.0000",
          configuration: { storageGb: 100, publicAccess: false },
          justification: "Armazena imagens sem ocupar o disco da aplicação.",
          estimatedMonthlyCost: "12.0000",
        },
        {
          id: ids.items.cloudWatch,
          alternativeId: ids.alternatives.aws,
          cloudServiceId: cloudWatch.serviceId,
          appliedPriceId: cloudWatch.priceId,
          quantity: "1.0000",
          configuration: { retentionDays: 14, alerts: 3 },
          justification: "Fornece logs e alertas mínimos para operação.",
          estimatedMonthlyCost: "8.5000",
        },
        {
          id: ids.items.cloudRun,
          alternativeId: ids.alternatives.gcp,
          cloudServiceId: cloudRun.serviceId,
          appliedPriceId: cloudRun.priceId,
          quantity: "1.0000",
          configuration: { minInstances: 0, maxInstances: 5 },
          justification:
            "Reduz a administração e escala conforme as requisições.",
          estimatedMonthlyCost: "25.0000",
        },
        {
          id: ids.items.cloudSql,
          alternativeId: ids.alternatives.gcp,
          cloudServiceId: cloudSql.serviceId,
          appliedPriceId: cloudSql.priceId,
          quantity: "1.0000",
          configuration: { engine: "postgresql", backups: true },
          justification:
            "Preserva o modelo relacional com operação gerenciada.",
          estimatedMonthlyCost: "59.0000",
        },
        {
          id: ids.items.cloudStorage,
          alternativeId: ids.alternatives.gcp,
          cloudServiceId: cloudStorage.serviceId,
          appliedPriceId: cloudStorage.priceId,
          quantity: "100.0000",
          configuration: { storageGb: 100, lifecycleDays: 90 },
          justification: "Armazena imagens e relatórios com ciclo de vida.",
          estimatedMonthlyCost: "10.0000",
        },
      ],
    },
    attempt: {
      data: {
        id: ids.attempts.success,
        recommendationId: ids.recommendations.completed,
        correlationId: ids.correlations.success,
        status: RecommendationAttemptStatus.SUCESSO,
        llmModel: "demo-model-v1",
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        durationMs: 4_820,
        startedAt: new Date("2026-09-20T14:00:00.000Z"),
        finishedAt: new Date("2026-09-20T14:00:04.820Z"),
      },
    },
    share: {
      data: {
        id: ids.share,
        recommendationId: ids.recommendations.completed,
        tokenHash: createHash("sha256")
          .update("infrai-demo-share-loja-aurora")
          .digest("hex"),
        createdAt: new Date("2026-09-20T14:05:00.000Z"),
        expiresAt: new Date("2027-12-31T23:59:59.000Z"),
      },
    },
    completion: {
      where: { id: ids.recommendations.completed },
      data: {
        status: RecommendationStatus.CONCLUIDA,
        summary:
          "Para o estágio atual da Loja Aurora, a alternativa serverless no Google Cloud apresenta menor custo demonstrativo e exige menos operação. A opção AWS oferece maior familiaridade e controle.",
        assumptions: [
          "Valores fictícios para demonstração local.",
          "Carga estimada de 5 mil usuários mensais.",
          "Impostos, suporte e transferência excedente não estão incluídos.",
        ],
        completedAt: new Date("2026-09-20T14:00:05.000Z"),
      },
    },
  });
}

async function seedOtherRecommendationStates(): Promise<void> {
  const failed =
    await repositories.recommendations.seedFindUniqueRecommendation({
      where: { id: ids.recommendations.failed },
      select: { id: true },
    });
  if (!failed) {
    await repositories.recommendations.seedCreateRecommendation({
      data: {
        id: ids.recommendations.failed,
        demandProfileId: ids.demandProfiles.scheduling,
        version: 1,
        status: RecommendationStatus.FALHOU,
        idempotencyKey: "demo-agendafacil-v1",
        llmModel: "demo-model-v1",
        createdAt: new Date("2026-09-22T10:30:00.000Z"),
        attempts: {
          create: {
            id: ids.attempts.failed,
            correlationId: ids.correlations.failed,
            status: RecommendationAttemptStatus.FALHOU,
            llmModel: "demo-model-v1",
            promptVersion: "1.0.0",
            schemaVersion: "1.0.0",
            durationMs: 60_000,
            sanitizedError: {
              code: "LLM_TIMEOUT",
              message: "O provedor de IA não respondeu no tempo esperado.",
              retryable: true,
            },
            startedAt: new Date("2026-09-22T10:30:00.000Z"),
            finishedAt: new Date("2026-09-22T10:31:00.000Z"),
          },
        },
      },
    });
  }

  const processing =
    await repositories.recommendations.seedFindUniqueRecommendation({
      where: { id: ids.recommendations.processing },
      select: { id: true },
    });
  if (!processing) {
    await repositories.recommendations.seedCreateRecommendation({
      data: {
        id: ids.recommendations.processing,
        demandProfileId: ids.demandProfiles.portal,
        version: 1,
        status: RecommendationStatus.PROCESSANDO,
        idempotencyKey: "demo-portal-norte-v1",
        llmModel: "demo-model-v1",
        createdAt: new Date("2026-09-25T11:00:00.000Z"),
        attempts: {
          create: {
            id: ids.attempts.processing,
            correlationId: ids.correlations.processing,
            status: RecommendationAttemptStatus.PROCESSANDO,
            llmModel: "demo-model-v1",
            promptVersion: "1.0.0",
            schemaVersion: "1.0.0",
            startedAt: new Date("2026-09-25T11:00:00.000Z"),
          },
        },
      },
    });
  }
}

async function printSummary(): Promise<void> {
  const counts = await Promise.all([
    repositories.identity.seedCountAuthUser(),
    repositories.identity.seedCountProfile(),
    repositories.projects.seedCountProject(),
    repositories.projects.seedCountDemandProfile(),
    repositories.catalog.seedCountCloudProvider(),
    repositories.catalog.seedCountCloudService(),
    repositories.catalog.seedCountServicePrice(),
    repositories.recommendations.seedCountRecommendation(),
    repositories.recommendations.seedCountArchitectureAlternative(),
    repositories.recommendations.seedCountInfrastructureItem(),
    repositories.recommendations.seedCountRecommendationShare(),
    repositories.recommendations.seedCountRecommendationAttempt(),
    repositories.projects.seedCountSourceSnapshot(),
    repositories.recommendations.seedCountInfrastructurePlan(),
    repositories.recommendations.seedCountArtifactGeneration(),
    repositories.recommendations.seedCountGeneratedArtifact(),
    repositories.github.seedCountGitHubInstallation(),
    repositories.github.seedCountRepositoryConnection(),
    repositories.github.seedCountRepositoryDelivery(),
  ]);

  console.table(
    Object.fromEntries(
      [
        "authUsers",
        "profiles",
        "projects",
        "demandProfiles",
        "cloudProviders",
        "cloudServices",
        "servicePrices",
        "recommendations",
        "architectureAlternatives",
        "infrastructureItems",
        "recommendationShares",
        "recommendationAttempts",
        "sourceSnapshots",
        "infrastructurePlans",
        "artifactGenerations",
        "generatedArtifacts",
        "githubInstallations",
        "repositoryConnections",
        "repositoryDeliveries",
      ].map((name, index) => [name, counts[index]]),
    ),
  );
}

async function main(): Promise<void> {
  console.log("Seeding local infrAI demo data...");
  await seedUsers();
  const references = await seedCatalog();
  await seedProjects();
  await seedGitHubIntegration();
  await seedCompletedRecommendation(references);
  await seedOtherRecommendationStates();
  await seedGenerationArtifacts();
  await seedRepositoryDelivery();
  await printSummary();
  console.log("Local demo seed completed.");
}

main()
  .then(async () => disconnect())
  .catch(async (error: unknown) => {
    console.error(error);
    await disconnect();
    process.exit(1);
  });
