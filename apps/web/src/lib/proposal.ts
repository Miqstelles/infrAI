import type {
  AgentSession,
  ArchitectureConnection,
  ProjectDetail,
  TerraformResource,
  DiagramLayoutSettings,
} from "../infrastructure/agent/api-client";
import dagre, {
  type EdgeLabel,
  type GraphLabel,
  type NodeLabel,
} from "@dagrejs/dagre";
import { awsResourceIcon } from "./aws-resource-icons";
import { formatAmount } from "./format";

export type Tier = "edge" | "compute" | "data" | "hidden";

export type IconKey =
  | "globe"
  | "shield"
  | "lock"
  | "webhook"
  | "network"
  | "users"
  | "server"
  | "container"
  | "cpu"
  | "database"
  | "layers"
  | "hard-drive"
  | "clock"
  | "bell"
  | "key"
  | "activity"
  | "mail"
  | "package"
  | "box";

type Family = {
  id: string;
  title: string;
  label: string;
  service: string;
  tier: Tier;
  icon: IconKey;
  match: RegExp;
  /** Generic families take the node title from the first service name. */
  dynamicTitle?: boolean;
  vpc?: boolean;
};

// Order matters: the first family whose pattern matches wins.
const FAMILIES: Family[] = [
  {
    id: "cdn",
    title: "CloudFront",
    label: "CDN",
    service: "Amazon CloudFront",
    tier: "edge",
    icon: "globe",
    match: /cloudfront/i,
  },
  {
    id: "dns",
    title: "Route 53",
    label: "DNS",
    service: "Amazon Route 53",
    tier: "edge",
    icon: "globe",
    match: /route53|route 53|route-53/i,
  },
  {
    id: "waf",
    title: "WAF",
    label: "Firewall",
    service: "AWS WAF",
    tier: "edge",
    icon: "shield",
    match: /wafv2|aws_waf|\bwaf\b/i,
  },
  {
    id: "acm",
    title: "Certificados",
    label: "Certificados",
    service: "AWS Certificate Manager",
    tier: "hidden",
    icon: "lock",
    match: /aws_acm|\bacm\b|certificate manager/i,
  },
  {
    id: "apigw",
    title: "API Gateway",
    label: "API",
    service: "Amazon API Gateway",
    tier: "edge",
    icon: "webhook",
    match: /api.?gateway|apigatewayv2|aws_api_gateway/i,
  },
  {
    id: "lb",
    title: "Load Balancer",
    label: "Balanceador",
    service: "Elastic Load Balancing",
    tier: "edge",
    icon: "network",
    match:
      /aws_lb\b|aws_lb_|aws_alb|aws_elb|load.?balanc|\balb\b|\belb\b|\bnlb\b/i,
  },
  {
    id: "cognito",
    title: "Cognito",
    label: "Autenticação",
    service: "Amazon Cognito",
    tier: "edge",
    icon: "users",
    match: /cognito/i,
  },
  {
    id: "apprunner",
    title: "App Runner",
    label: "Aplicação",
    service: "AWS App Runner",
    tier: "compute",
    icon: "server",
    match: /app.?runner|apprunner/i,
  },
  {
    id: "ecs",
    title: "ECS",
    label: "Aplicação",
    service: "Amazon ECS",
    tier: "compute",
    icon: "container",
    match: /aws_ecs|\becs\b|fargate/i,
    vpc: true,
  },
  {
    id: "eks",
    title: "EKS",
    label: "Aplicação",
    service: "Amazon EKS",
    tier: "compute",
    icon: "container",
    match: /aws_eks|\beks\b|kubernetes/i,
    vpc: true,
  },
  {
    id: "lambda",
    title: "Lambda",
    label: "Funções",
    service: "AWS Lambda",
    tier: "compute",
    icon: "cpu",
    match: /lambda/i,
  },
  {
    id: "beanstalk",
    title: "Elastic Beanstalk",
    label: "Aplicação",
    service: "AWS Elastic Beanstalk",
    tier: "compute",
    icon: "server",
    match: /beanstalk/i,
  },
  {
    id: "lightsail",
    title: "Lightsail",
    label: "Aplicação",
    service: "Amazon Lightsail",
    tier: "compute",
    icon: "server",
    match: /lightsail/i,
  },
  {
    id: "amplify",
    title: "Amplify",
    label: "Frontend",
    service: "AWS Amplify",
    tier: "compute",
    icon: "globe",
    match: /amplify/i,
  },
  {
    id: "scaling",
    title: "Auto Scaling",
    label: "Escala",
    service: "Application Auto Scaling",
    tier: "hidden",
    icon: "activity",
    match: /appautoscaling|autoscaling_policy/i,
  },
  {
    id: "ec2",
    title: "EC2",
    label: "Servidores",
    service: "Amazon EC2",
    tier: "compute",
    icon: "server",
    match: /aws_instance|aws_launch_template|aws_autoscaling_group|\bec2\b/i,
    vpc: true,
  },
  {
    id: "ecr",
    title: "ECR",
    label: "Imagens",
    service: "Amazon ECR",
    tier: "data",
    icon: "package",
    match: /aws_ecr|\becr\b|container registry/i,
  },
  {
    id: "rds",
    title: "RDS",
    label: "Banco de dados",
    service: "Amazon RDS",
    tier: "data",
    icon: "database",
    match: /aws_db_|aws_rds|\brds\b|aurora|postgres|mysql|mariadb/i,
    vpc: true,
  },
  {
    id: "dynamodb",
    title: "DynamoDB",
    label: "Banco de dados",
    service: "Amazon DynamoDB",
    tier: "data",
    icon: "database",
    match: /dynamo/i,
  },
  {
    id: "cache",
    title: "ElastiCache",
    label: "Cache",
    service: "Amazon ElastiCache",
    tier: "data",
    icon: "layers",
    match: /elasticache|redis|memcache|valkey/i,
    vpc: true,
  },
  {
    id: "efs",
    title: "EFS",
    label: "Arquivos",
    service: "Amazon EFS",
    tier: "data",
    icon: "hard-drive",
    match: /aws_efs|\befs\b|elastic file/i,
    vpc: true,
  },
  {
    id: "s3",
    title: "S3",
    label: "Arquivos",
    service: "Amazon S3",
    tier: "data",
    icon: "hard-drive",
    match: /aws_s3|\bs3\b|simple storage|bucket/i,
  },
  {
    id: "events",
    title: "EventBridge",
    label: "Agendamentos",
    service: "Amazon EventBridge",
    tier: "data",
    icon: "clock",
    match: /eventbridge|cloudwatch_event|aws_scheduler|scheduler/i,
  },
  {
    id: "queue",
    title: "SQS",
    label: "Fila",
    service: "Amazon SQS",
    tier: "data",
    icon: "clock",
    match: /aws_sqs|\bsqs\b|queue/i,
  },
  {
    id: "sns",
    title: "SNS",
    label: "Notificações",
    service: "Amazon SNS",
    tier: "data",
    icon: "bell",
    match: /aws_sns|\bsns\b|notification service/i,
  },
  {
    id: "secrets",
    title: "Secrets Manager",
    label: "Segredos",
    service: "AWS Secrets Manager",
    tier: "data",
    icon: "key",
    match: /secretsmanager|secrets.?manager|aws_ssm_parameter|parameter store/i,
  },
  {
    id: "kms",
    title: "KMS",
    label: "Criptografia",
    service: "AWS KMS",
    tier: "hidden",
    icon: "lock",
    match: /aws_kms|\bkms\b/i,
  },
  {
    id: "logs",
    title: "CloudWatch",
    label: "Logs",
    service: "Amazon CloudWatch",
    tier: "data",
    icon: "activity",
    match: /cloudwatch|\blogs?\b/i,
  },
  {
    id: "ses",
    title: "SES",
    label: "E-mail",
    service: "Amazon SES",
    tier: "data",
    icon: "mail",
    match: /aws_ses|\bses\b|simple email/i,
  },
  {
    id: "iam",
    title: "IAM",
    label: "Permissões",
    service: "AWS IAM",
    tier: "hidden",
    icon: "key",
    match: /aws_iam|\biam\b/i,
  },
  {
    id: "network",
    title: "Rede",
    label: "Rede",
    service: "Amazon VPC",
    tier: "hidden",
    icon: "network",
    match:
      /aws_vpc|aws_subnet|aws_security_group|aws_route_table|aws_route\b|aws_internet_gateway|aws_nat_gateway|aws_eip|aws_network|\bvpc\b|subnet|nat gateway/i,
  },
  {
    id: "compute",
    title: "",
    label: "Aplicação",
    service: "",
    tier: "compute",
    icon: "server",
    match:
      /cloud run|app service|container apps|compute engine|virtual machine|\bvm\b|servidor|server/i,
    dynamicTitle: true,
  },
  {
    id: "database",
    title: "",
    label: "Banco de dados",
    service: "",
    tier: "data",
    icon: "database",
    match: /cloud sql|azure sql|database|banco/i,
    dynamicTitle: true,
  },
  {
    id: "storage",
    title: "",
    label: "Arquivos",
    service: "",
    tier: "data",
    icon: "hard-drive",
    match: /storage|blob/i,
    dynamicTitle: true,
  },
];

const OTHER: Family = {
  id: "other",
  title: "",
  label: "Outros",
  service: "",
  tier: "data",
  icon: "box",
  match: /$^/,
  dynamicTitle: true,
};

export function familyOf(id: string): Family {
  return FAMILIES.find((family) => family.id === id) ?? OTHER;
}

function classify(text: string): Family {
  return FAMILIES.find((family) => family.match.test(text)) ?? OTHER;
}

export type ProposalItem = {
  key: string;
  family: string;
  label: string;
  service: string;
  config: string;
  cost: number | null;
  quantity: number;
  address?: string;
  dependsOn?: string[];
  purpose?: string;
  region?: string;
};

export type Proposal = {
  source: "draft" | "recommendation";
  priced: boolean;
  total: number | null;
  region: string | null;
  priceDate: string | null;
  limitations: string | null;
  items: ProposalItem[];
  /** Physical Terraform inventory, kept separately from metered cost items. */
  resources?: TerraformResource[];
  connections?: ArchitectureConnection[];
  diagramLayout?: DiagramLayoutSettings;
  stack: string[];
  summary: string;
  assumptions: string[];
  estimatedUsers: number | null;
  budget: number | null;
};

type Draft = NonNullable<AgentSession["draft"]>;

function quantityText(quantity: number): string {
  return Number.isInteger(quantity)
    ? String(quantity)
    : quantity.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}

const UNIT_WORDS: Record<string, string> = {
  instancia: "instância",
  servico: "serviço",
  mes: "mês",
  gb: "GB",
  tb: "TB",
  mb: "MB",
  requisicao: "requisição",
  requisicoes: "requisições",
  milhao: "milhão",
  milhoes: "milhões",
  vcpu: "vCPU",
};

/** "instancia-mes" -> "instância/mês", "gb-mes" -> "GB/mês". */
export function humanizeUnit(unit: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(unit)) return unit;
  return unit
    .split("-")
    .map((word) => UNIT_WORDS[word] ?? word)
    .join("/");
}

function fromResources(resources: TerraformResource[]): ProposalItem[] {
  return resources.map((resource) => {
    const family = classify(resource.type);
    const address = `${resource.type}.${resource.name}`;
    return {
      key: `tf:${address}`,
      family: family.id,
      label: family.label,
      service: family.service || resource.type,
      config: resource.purpose,
      cost: null,
      quantity: resource.quantity,
      address,
      dependsOn: resource.dependsOn,
      purpose: resource.purpose,
    };
  });
}

function fromServices(
  services: Array<{ slug: string; quantity: number; justification: string }>,
): ProposalItem[] {
  return services.map((service) => {
    const family = classify(service.slug.replace(/-/g, " "));
    return {
      key: `svc:${service.slug}`,
      family: family.id,
      label: family.label,
      service: family.service || service.slug,
      config: service.justification,
      cost: null,
      quantity: service.quantity,
      purpose: service.justification,
    };
  });
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function proposalFromDraft(draft: Draft): Proposal {
  const { plan, quote } = draft;
  const base = {
    source: "draft" as const,
    stack: plan.stack,
    summary: plan.summary,
    assumptions: plan.assumptions,
    estimatedUsers: plan.estimatedUsers,
    budget: plan.monthlyBudget,
    resources: plan.resources ?? [],
    connections: plan.connections ?? [],
    ...(draft.diagramLayout ? { diagramLayout: draft.diagramLayout } : {}),
  };
  if (quote) {
    const items = quote.items.map((item) => {
      const family = classify(item.service);
      return {
        key: `price:${item.priceId}`,
        family: family.id,
        label: family.label,
        service: item.service,
        config: `${quantityText(item.quantity)} ${humanizeUnit(item.billingUnit)}${item.region ? ` · ${item.region}` : ""}`,
        cost: Number(item.monthlyCost),
        quantity: item.quantity,
        purpose: item.justification,
        region: item.region,
      };
    });
    return {
      ...base,
      priced: true,
      total: Number(quote.monthlyCost),
      region: quote.items[0]?.region ?? null,
      priceDate: quote.asOf,
      limitations: quote.limitations,
      items,
    };
  }
  const items = plan.resources?.length
    ? fromResources(plan.resources)
    : fromServices(plan.services ?? []);
  return {
    ...base,
    priced: false,
    total: null,
    region: null,
    priceDate: null,
    limitations: null,
    items,
  };
}

type Recommendation =
  ProjectDetail["demandProfiles"][number]["recommendations"][number];

export function latestRecommendation(
  project: ProjectDetail | null,
): Recommendation | null {
  return project?.demandProfiles[0]?.recommendations[0] ?? null;
}

export function proposalFromRecommendation(
  project: ProjectDetail,
): Proposal | null {
  const profile = project.demandProfiles[0];
  const recommendation = profile?.recommendations[0];
  const alternative = recommendation?.alternatives[0];
  if (
    !profile ||
    !recommendation ||
    recommendation.status !== "CONCLUIDA" ||
    !alternative
  )
    return null;
  const priced =
    alternative.estimatedMonthlyCost !== null && alternative.items.length > 0;
  const spec = alternative.architectureSpec;
  const items: ProposalItem[] = priced
    ? alternative.items.map((item) => {
        const family = classify(item.cloudService.name);
        const unit = item.appliedPrice?.billingUnit;
        const quantity = Number(item.quantity ?? 1);
        return {
          key: `item:${item.id}`,
          family: family.id,
          label: family.label,
          service: item.cloudService.name,
          config: unit
            ? `${quantityText(quantity)} ${humanizeUnit(unit)}${item.appliedPrice?.region ? ` · ${item.appliedPrice.region}` : ""}`
            : item.justification,
          cost: Number(item.estimatedMonthlyCost),
          quantity,
          purpose: item.justification,
          ...(item.appliedPrice?.region
            ? { region: item.appliedPrice.region }
            : {}),
        };
      })
    : spec?.resources?.length
      ? fromResources(spec.resources)
      : fromServices(spec?.services ?? []);
  const budget = Number(profile.monthlyBudget);
  return {
    source: "recommendation",
    priced,
    total: priced ? Number(alternative.estimatedMonthlyCost) : null,
    region: items.find((item) => item.region)?.region ?? null,
    priceDate: null,
    limitations: null,
    items,
    resources: spec?.resources ?? [],
    connections: spec?.connections ?? [],
    ...(spec?.diagramLayout ? { diagramLayout: spec.diagramLayout } : {}),
    stack: strings(profile.stack),
    summary: recommendation.summary ?? alternative.description,
    assumptions: strings(recommendation.assumptions),
    estimatedUsers: profile.estimatedUsers,
    budget: Number.isFinite(budget) ? budget : null,
  };
}

/* ---------- Changes between two proposals ---------- */

export type ChangeKind = "changed" | "new";

export type DiffLine = { sign: "+" | "−"; label: string; cost: string };

export type ProposalDiff = {
  lines: DiffLine[];
  hiddenLines: number;
  delta: number | null;
  families: Record<string, ChangeKind>;
  items: Record<string, ChangeKind>;
};

function diffLabel(item: ProposalItem): string {
  return item.address ?? item.service;
}

function costText(item: ProposalItem): string {
  return item.cost === null ? "" : formatAmount(item.cost);
}

function diffItems(proposal: Proposal): ProposalItem[] {
  const items = new Map(proposal.items.map((item) => [item.key, item]));
  for (const resource of fromResources(physicalResources(proposal))) {
    if (!items.has(resource.key)) items.set(resource.key, resource);
  }
  return [...items.values()];
}

function connectionKey(connection: ArchitectureConnection): string {
  return JSON.stringify([
    connection.from,
    connection.to,
    connection.kind,
    connection.label,
  ]);
}

export function diffProposals(
  previous: Proposal,
  next: Proposal,
): ProposalDiff {
  const previousItems = diffItems(previous);
  const nextItems = diffItems(next);
  const before = new Map(previousItems.map((item) => [item.key, item]));
  const after = new Map(nextItems.map((item) => [item.key, item]));
  const lines: DiffLine[] = [];
  const families: Record<string, ChangeKind> = {};
  const items: Record<string, ChangeKind> = {};
  const previousFamilies = new Set(previousItems.map((item) => item.family));
  const nextFamilies = new Set(nextItems.map((item) => item.family));
  // A family that disappeared was replaced by a new one with the same role
  // (App Runner -> ECS Fargate): show the newcomer as "alterado", not "novo".
  const replacedLabels = new Set(
    previousItems
      .filter((item) => !nextFamilies.has(item.family))
      .map((item) => item.label),
  );

  for (const [key, item] of before) {
    if (!after.has(key)) {
      lines.push({ sign: "−", label: diffLabel(item), cost: costText(item) });
      if (nextItems.some((other) => other.family === item.family))
        families[item.family] = "changed";
    }
  }
  for (const [key, item] of after) {
    const old = before.get(key);
    if (!old) {
      lines.push({ sign: "+", label: diffLabel(item), cost: costText(item) });
      const replaces = replacedLabels.has(item.label);
      items[key] = replaces ? "changed" : "new";
      families[item.family] =
        previousFamilies.has(item.family) || replaces ? "changed" : "new";
    } else if (
      old.cost !== item.cost ||
      old.quantity !== item.quantity ||
      old.config !== item.config ||
      JSON.stringify([...(old.dependsOn ?? [])].sort()) !==
        JSON.stringify([...(item.dependsOn ?? [])].sort())
    ) {
      lines.push({ sign: "−", label: diffLabel(old), cost: costText(old) });
      lines.push({ sign: "+", label: diffLabel(item), cost: costText(item) });
      items[key] = "changed";
      families[item.family] = "changed";
    }
  }

  const beforeConnections = new Map(
    (previous.connections ?? []).map((connection) => [
      connectionKey(connection),
      connection,
    ]),
  );
  const afterConnections = new Map(
    (next.connections ?? []).map((connection) => [
      connectionKey(connection),
      connection,
    ]),
  );
  for (const [key, connection] of beforeConnections) {
    if (!afterConnections.has(key))
      lines.push({
        sign: "−",
        label: `${connection.from} → ${connection.to} · ${connection.label}`,
        cost: "",
      });
  }
  for (const [key, connection] of afterConnections) {
    if (!beforeConnections.has(key)) {
      lines.push({
        sign: "+",
        label: `${connection.from} → ${connection.to} · ${connection.label}`,
        cost: "",
      });
      items[connection.from] = "changed";
      items[connection.to] = "changed";
    }
  }

  const delta =
    previous.total !== null && next.total !== null
      ? next.total - previous.total
      : null;
  const visible = lines.slice(0, 6);
  return {
    lines: visible,
    hiddenLines: lines.length - visible.length,
    delta,
    families,
    items,
  };
}

export function sameProposal(a: Proposal, b: Proposal): boolean {
  const diff = diffProposals(a, b);
  return (
    diff.lines.length === 0 &&
    (diff.delta === null || Math.abs(diff.delta) < 0.005)
  );
}

/* ---------- Diagram ---------- */

export const NODE_WIDTH = 230;
export const NODE_HEIGHT = 100;
export type DiagramView = "overview" | "flow" | "resources";

export type DiagramNode = {
  id: string;
  title: string;
  service: string;
  spec: string;
  purpose: string;
  address?: string;
  /** Physical instances represented by a component in the overview. */
  addresses?: string[];
  dependsOn?: string[];
  icon: IconKey;
  awsIcon?: string;
  x: number;
  y: number;
  neutral?: boolean;
  change?: ChangeKind;
};

export type DiagramEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  kind: ArchitectureConnection["kind"] | "dependency";
  path: string;
  labelX: number;
  labelY: number;
};

export type DiagramLayout = {
  width: number;
  height: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  paths?: string[];
  /** A VPC boundary requires explicit membership; service families cannot prove it. */
  vpc: null;
  totalResources: number;
  hasExplicitFlow: boolean;
  hasPhysicalResources: boolean;
  view: DiagramView;
  omittedEdges?: number;
};

type UnroutedEdge = Omit<DiagramEdge, "path" | "labelX" | "labelY">;
const MAX_DIAGRAM_EDGES = 360;
const LAYOUT_PADDING = 32;
const COMPONENT_GAP = 64;

/** Legacy billing quantities never become Terraform instance counts. */
function physicalResources(proposal: Proposal): TerraformResource[] {
  if (proposal.resources?.length) return proposal.resources;
  if (proposal.priced) return [];
  return proposal.items.flatMap((item) => {
    if (!item.address) return [];
    const split = item.address.indexOf(".");
    if (split < 0) return [];
    return [
      {
        type: item.address.slice(0, split),
        name: item.address.slice(split + 1),
        quantity: item.quantity,
        purpose: item.purpose ?? item.config,
        dependsOn: item.dependsOn ?? [],
      },
    ];
  });
}

function instanceAddresses(resource: TerraformResource): string[] {
  const address = `${resource.type}.${resource.name}`;
  const count =
    Number.isInteger(resource.quantity) && resource.quantity > 0
      ? resource.quantity
      : 0;
  return Array.from({ length: count }, (_, index) =>
    count === 1 ? address : `${address}[${index}]`,
  );
}

/** Supporting Terraform records remain available in the complete inventory view. */
function primaryResource(type: string): boolean {
  return /^(?:aws_lambda_function|aws_instance|aws_ecs_service|aws_eks_cluster|aws_apprunner_service|aws_elastic_beanstalk_environment|aws_lightsail_instance|aws_amplify_app|aws_s3_bucket|aws_sqs_queue|aws_sns_topic|aws_dynamodb_table|aws_db_instance|aws_rds_cluster|aws_db_proxy|aws_elasticache_cluster|aws_elasticache_replication_group|aws_efs_file_system|aws_cloudfront_distribution|aws_apigatewayv2_api|aws_api_gateway_rest_api|aws_lb|aws_alb|aws_elb|aws_cognito_user_pool|aws_route53_record|aws_acm_certificate|aws_cloudwatch_log_group|aws_cloudwatch_metric_alarm|aws_cloudwatch_event_rule|aws_scheduler_schedule|aws_secretsmanager_secret|aws_ssm_parameter|aws_ecr_repository|aws_ses_email_identity|aws_ses_domain_identity|aws_wafv2_web_acl)$/.test(
    type,
  );
}

function resourceNodes(
  resources: TerraformResource[],
  changes: Record<string, ChangeKind>,
): DiagramNode[] {
  return resources.flatMap((resource) => {
    const family = classify(resource.type);
    const base = `${resource.type}.${resource.name}`;
    const awsIcon = awsResourceIcon(resource.type, family.id);
    return instanceAddresses(resource).map((address) => {
      const change =
        changes[address] ??
        changes[`tf:${address}`] ??
        changes[base] ??
        changes[`tf:${base}`];
      const suffix = address.slice(base.length);
      return {
        id: address,
        address,
        title: `${resource.name.replace(/_/g, " ")}${suffix}`,
        service: family.service || resource.type,
        spec: resource.type.replace(/^aws_/, "").replace(/_/g, " "),
        purpose: resource.purpose,
        dependsOn: resource.dependsOn,
        icon: family.icon,
        ...(awsIcon ? { awsIcon } : {}),
        x: 0,
        y: 0,
        ...(change ? { change } : {}),
      };
    });
  });
}

/** The overview describes application components, not Terraform plumbing. */
function overviewResource(type: string): boolean {
  return (
    primaryResource(type) &&
    !/^(?:aws_acm_|aws_cloudwatch_|aws_scheduler_|aws_secretsmanager_|aws_ssm_|aws_ecr_|aws_route53_)/.test(
      type,
    )
  );
}

function overviewGraph(
  resources: TerraformResource[],
  allNodes: DiagramNode[],
  users: DiagramNode,
  explicit: UnroutedEdge[],
): { nodes: DiagramNode[]; edges: UnroutedEdge[] } {
  const byAddress = new Map(allNodes.map((node) => [node.id, node]));
  const groups = new Map<string, string>();
  const nodes: DiagramNode[] = [users];
  groups.set(users.id, users.id);
  for (const resource of resources.filter((item) =>
    overviewResource(item.type),
  )) {
    const addresses = instanceAddresses(resource);
    const instances = addresses.flatMap((address) => {
      const node = byAddress.get(address);
      return node ? [node] : [];
    });
    const first = instances[0];
    if (!first) continue;
    const id = `${resource.type}.${resource.name}`;
    for (const address of addresses) groups.set(address, id);
    const change = instances.some((node) => node.change === "changed")
      ? "changed"
      : instances.some((node) => node.change === "new")
        ? "new"
        : undefined;
    const {
      address: _address,
      dependsOn: _dependsOn,
      change: _change,
      ...component
    } = first;
    nodes.push({
      ...component,
      id,
      addresses,
      title: resource.name.replace(/_/g, " "),
      ...(change ? { change } : {}),
    });
  }
  // Walk only declared application traffic. A hidden listener/integration can
  // sit between components; compress that path without inventing a connection
  // from Terraform dependencies, service families or resource names.
  const outgoing = new Map<string, UnroutedEdge[]>();
  for (const edge of explicit) {
    if (!["request", "event", "data"].includes(edge.kind)) continue;
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge]);
  }
  const edges = new Map<string, UnroutedEdge>();
  const projectedLabels = new Map<string, Set<string>>();
  for (const [address, from] of groups) {
    const queue = (outgoing.get(address) ?? []).map((edge) => ({
      edge,
      labels: [edge.label],
    }));
    const visited = new Set<string>();
    for (let index = 0; index < queue.length; index++) {
      const { edge, labels } = queue[index]!;
      const to = groups.get(edge.to);
      if (to) {
        if (from === to) continue;
        const id = `overview:${from}:${to}:${edge.kind}`;
        const combined = projectedLabels.get(id) ?? new Set<string>();
        for (const label of labels) combined.add(label);
        projectedLabels.set(id, combined);
        edges.set(id, {
          id,
          from,
          to,
          kind: edge.kind,
          label: [...combined].join(" · "),
        });
        continue;
      }
      if (visited.has(edge.to)) continue;
      visited.add(edge.to);
      for (const next of outgoing.get(edge.to) ?? [])
        queue.push({ edge: next, labels: [...labels, next.label] });
    }
  }
  return { nodes, edges: [...edges.values()] };
}

function legacyNodes(
  proposal: Proposal,
  changes: Record<string, ChangeKind>,
): DiagramNode[] {
  // Several price rows can meter the same service. Neither their quantity nor
  // their number is evidence for a physical resource count.
  const groups = new Map<string, ProposalItem[]>();
  for (const item of proposal.items) {
    const key = `${item.family}:${item.service}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()].map(([id, items]) => {
    const item = items[0]!;
    const family = familyOf(item.family);
    const awsIcon = awsResourceIcon(undefined, family.id);
    const change = changes[item.key] ?? changes[item.family];
    return {
      id: `service:${id}`,
      title: family.title || item.service,
      service: item.service,
      spec: "Quantidade física não informada",
      purpose: [...new Set(items.map((row) => row.purpose ?? row.config))].join(
        " · ",
      ),
      icon: family.icon,
      ...(awsIcon ? { awsIcon } : {}),
      x: 0,
      y: 0,
      ...(change ? { change } : {}),
    };
  });
}

function explicitEdges(
  connections: ArchitectureConnection[],
  nodes: DiagramNode[],
): UnroutedEdge[] {
  const valid = new Set(nodes.map((node) => node.id));
  const singletonAddresses = new Set(
    nodes
      .filter((node) => node.address && !/\[\d+\]$/.test(node.address))
      .map((node) => node.id),
  );
  const unique = new Set<string>();
  return connections.flatMap((connection) => {
    // Terraform count=1 may be addressed either by its base or [0]. The
    // backend treats both as the same instance; larger counts remain indexed.
    const canonical = (endpoint: string): string => {
      if (valid.has(endpoint)) return endpoint;
      const base = endpoint.replace(/\[0\]$/, "");
      return singletonAddresses.has(base) ? base : endpoint;
    };
    const from = canonical(connection.from);
    const to = canonical(connection.to);
    // A count-level endpoint is ambiguous: do not expand an invented fan-out.
    if (!valid.has(from) || !valid.has(to)) return [];
    const id = `flow:${from}:${to}:${connection.kind}:${connection.label}`;
    if (unique.has(id)) return [];
    unique.add(id);
    return [{ ...connection, id, from, to }];
  });
}

function dependencyEdges(
  resources: TerraformResource[],
  nodes: DiagramNode[],
): UnroutedEdge[] {
  const valid = new Set(nodes.map((node) => node.id));
  const addresses = new Map(
    resources.map((resource) => [
      `${resource.type}.${resource.name}`,
      instanceAddresses(resource),
    ]),
  );
  const unique = new Set<string>();
  const edges: UnroutedEdge[] = [];
  for (const resource of resources) {
    for (const address of instanceAddresses(resource)) {
      if (!valid.has(address)) continue;
      for (const dependency of resource.dependsOn) {
        // A whole-resource depends_on waits for all instances. Indexed
        // dependencies identify exactly one instance rather than every sibling.
        const dependencies = valid.has(dependency)
          ? [dependency]
          : (addresses.get(dependency) ?? []);
        for (const target of dependencies) {
          if (!valid.has(target) || target === address) continue;
          const id = `dependency:${address}:${target}`;
          if (unique.has(id)) continue;
          unique.add(id);
          edges.push({
            id,
            from: address,
            to: target,
            label: "depende de",
            kind: "dependency",
          });
        }
      }
    }
  }
  return edges;
}

function routeDiagram(
  nodes: DiagramNode[],
  edges: UnroutedEdge[],
  horizontal = false,
): {
  width: number;
  height: number;
  edges: DiagramEdge[];
} {
  if (!nodes.length) return { width: 480, height: 240, edges: [] };
  // Layout independent components separately so disconnected functions and
  // permission records do not stretch a single Dagre rank across the screen.
  const topology = new dagre.graphlib.Graph({ multigraph: true });
  for (const node of nodes) topology.setNode(node.id, {});
  for (const edge of edges) topology.setEdge(edge.from, edge.to, {}, edge.id);
  const components = dagre.graphlib.alg
    .components(topology)
    .sort((a, b) => b.length - a.length);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const routed: DiagramEdge[] = [];
  let cursorX = LAYOUT_PADDING;
  let cursorY = LAYOUT_PADDING;
  let rowHeight = 0;
  let maxX = 0;
  const rowWidth = Math.max(
    1100,
    Math.min(1600, Math.ceil(Math.sqrt(nodes.length)) * (NODE_WIDTH + 40)),
  );

  for (const component of components) {
    const included = new Set(component);
    const links = edges.filter(
      (edge) => included.has(edge.from) && included.has(edge.to),
    );
    const graph = new dagre.graphlib.Graph<GraphLabel, NodeLabel, EdgeLabel>({
      multigraph: true,
    });
    graph.setGraph({
      rankdir: horizontal ? "LR" : "TB",
      nodesep: 44,
      ranksep: 84,
      edgesep: 24,
      marginx: 12,
      marginy: 12,
    });
    graph.setDefaultEdgeLabel(() => ({}));
    for (const id of component)
      graph.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT });
    for (const edge of links)
      graph.setEdge(
        edge.from,
        edge.to,
        {
          width: Math.min(220, Math.max(80, edge.label.length * 6.3)),
          height: 26,
          labelpos: "c",
          weight: edge.kind === "dependency" ? 1 : 3,
        },
        edge.id,
      );
    dagre.layout(graph);
    const width = graph.graph().width ?? NODE_WIDTH;
    const height = graph.graph().height ?? NODE_HEIGHT;
    if (cursorX > LAYOUT_PADDING && cursorX + width > rowWidth) {
      cursorX = LAYOUT_PADDING;
      cursorY += rowHeight + COMPONENT_GAP;
      rowHeight = 0;
    }
    for (const id of component) {
      const placed = graph.node(id);
      const node = byId.get(id)!;
      node.x = (placed.x ?? NODE_WIDTH / 2) - NODE_WIDTH / 2 + cursorX;
      node.y = (placed.y ?? NODE_HEIGHT / 2) - NODE_HEIGHT / 2 + cursorY;
    }
    for (const edge of links) {
      const placed = graph.edge({ v: edge.from, w: edge.to, name: edge.id });
      const points = placed.points ?? [];
      const middle = points[Math.floor(points.length / 2)];
      routed.push({
        ...edge,
        path: points
          .map(
            (point, index) =>
              `${index === 0 ? "M" : "L"} ${point.x + cursorX} ${point.y + cursorY}`,
          )
          .join(" "),
        labelX: (placed.x ?? middle?.x ?? 0) + cursorX,
        labelY: (placed.y ?? middle?.y ?? 0) + cursorY,
      });
    }
    maxX = Math.max(maxX, cursorX + width);
    cursorX += width + COMPONENT_GAP;
    rowHeight = Math.max(rowHeight, height);
  }
  return {
    width: Math.max(480, maxX + LAYOUT_PADDING),
    height: Math.max(240, cursorY + rowHeight + LAYOUT_PADDING),
    edges: routed,
  };
}

export function buildDiagram(
  proposal: Proposal,
  changes: Record<string, ChangeKind>,
  usersSpec: string,
  view: DiagramView = "flow",
): DiagramLayout {
  const resources = physicalResources(proposal);
  const hasPhysicalResources = resources.length > 0;
  const users: DiagramNode = {
    id: "users",
    title: "Usuários",
    service: "Clientes",
    spec: usersSpec,
    purpose: "Pessoas que acessam a aplicação.",
    icon: "users",
    neutral: true,
    x: 0,
    y: 0,
  };
  const allNodes = hasPhysicalResources
    ? resourceNodes(resources, changes)
    : legacyNodes(proposal, changes);
  const explicit = explicitEdges(proposal.connections ?? [], [
    users,
    ...allNodes,
  ]);
  const hasExplicitFlow = explicit.length > 0;
  const endpoints = new Set(explicit.flatMap((edge) => [edge.from, edge.to]));
  const primaryAddresses = new Set(
    resources
      .filter((resource) => primaryResource(resource.type))
      .flatMap(instanceAddresses),
  );
  let nodes = [
    users,
    ...allNodes.filter(
      (node) =>
        view === "resources" ||
        !hasPhysicalResources ||
        primaryAddresses.has(node.id) ||
        endpoints.has(node.id),
    ),
  ];
  const dependencies =
    view === "resources" || !hasExplicitFlow
      ? dependencyEdges(resources, nodes)
      : [];
  let candidates = [...explicit, ...dependencies];
  if (view === "overview") {
    if (hasPhysicalResources) {
      const overview = overviewGraph(resources, allNodes, users, explicit);
      nodes = overview.nodes;
      candidates = overview.edges;
    } else {
      // Billing-only legacy proposals have no evidence for physical instances.
      nodes = [users, ...allNodes];
      candidates = [];
    }
  }
  const omittedEdges = Math.max(0, candidates.length - MAX_DIAGRAM_EDGES);
  const layout = routeDiagram(
    nodes,
    candidates.slice(0, MAX_DIAGRAM_EDGES),
    view === "overview",
  );
  return {
    ...layout,
    nodes,
    paths: layout.edges.map((edge) => edge.path),
    vpc: null,
    totalResources: resources.reduce(
      (total, resource) => total + instanceAddresses(resource).length,
      0,
    ),
    hasExplicitFlow,
    hasPhysicalResources,
    view,
    ...(omittedEdges ? { omittedEdges } : {}),
  };
}
