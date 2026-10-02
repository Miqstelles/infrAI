import type {
  AgentSession,
  ProjectDetail,
  TerraformResource,
} from "../infrastructure/agent/api-client";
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

const FAMILY_ORDER = new Map(
  [...FAMILIES, OTHER].map((family, index) => [family.id, index]),
);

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

export function diffProposals(
  previous: Proposal,
  next: Proposal,
): ProposalDiff {
  const before = new Map(previous.items.map((item) => [item.key, item]));
  const after = new Map(next.items.map((item) => [item.key, item]));
  const lines: DiffLine[] = [];
  const families: Record<string, ChangeKind> = {};
  const items: Record<string, ChangeKind> = {};
  const previousFamilies = new Set(previous.items.map((item) => item.family));
  const nextFamilies = new Set(next.items.map((item) => item.family));
  // A family that disappeared was replaced by a new one with the same role
  // (App Runner -> ECS Fargate): show the newcomer as "alterado", not "novo".
  const replacedLabels = new Set(
    previous.items
      .filter((item) => !nextFamilies.has(item.family))
      .map((item) => item.label),
  );

  for (const [key, item] of before) {
    if (!after.has(key)) {
      lines.push({ sign: "−", label: diffLabel(item), cost: costText(item) });
      if (next.items.some((other) => other.family === item.family))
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
      old.config !== item.config
    ) {
      lines.push({ sign: "−", label: diffLabel(old), cost: costText(old) });
      lines.push({ sign: "+", label: diffLabel(item), cost: costText(item) });
      items[key] = "changed";
      families[item.family] = "changed";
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

export const NODE_WIDTH = 170;
export const NODE_HEIGHT = 72;
const COLUMN_PITCH = 210;
const ROW_PITCH = 108;
const PAD_X = 30;
const PAD_Y = 70;

export type DiagramNode = {
  id: string;
  title: string;
  spec: string;
  icon: IconKey;
  x: number;
  y: number;
  neutral?: boolean;
  change?: ChangeKind;
};

export type DiagramLayout = {
  width: number;
  height: number;
  nodes: DiagramNode[];
  paths: string[];
  vpc: {
    x: number;
    y: number;
    width: number;
    height: number;
    label: string;
  } | null;
};

function nodeTitle(family: Family, items: ProposalItem[]): string {
  const text = items
    .map(
      (item) => `${item.service} ${item.address ?? ""} ${item.purpose ?? ""}`,
    )
    .join(" ");
  if (family.id === "rds") {
    if (/aurora/i.test(text)) return "Aurora";
    if (/postgres/i.test(text)) return "RDS PostgreSQL";
    if (/mysql|mariadb/i.test(text)) return "RDS MySQL";
  }
  if (family.id === "ecs" && /fargate/i.test(text)) return "ECS Fargate";
  if (family.dynamicTitle) {
    const first = items[0];
    return first?.address?.replace(/^aws_/, "") ?? first?.service ?? "Serviço";
  }
  return family.title;
}

function nodeSpec(items: ProposalItem[]): string {
  const costs = items.map((item) => item.cost);
  if (costs.every((cost) => cost !== null)) {
    const sum = costs.reduce<number>((total, cost) => total + (cost ?? 0), 0);
    return `US$ ${formatAmount(sum)}/mês`;
  }
  if (items.length > 1) return `${items.length} recursos`;
  const item = items[0];
  if (!item) return "";
  if (item.address) return item.address.split(".")[1] ?? item.address;
  return item.quantity > 1
    ? `${item.quantity} unidades`
    : item.label.toLowerCase();
}

export function buildDiagram(
  proposal: Proposal,
  changes: Record<string, ChangeKind>,
  usersSpec: string,
): DiagramLayout {
  const groups = new Map<string, ProposalItem[]>();
  for (const item of proposal.items) {
    const list = groups.get(item.family) ?? [];
    list.push(item);
    groups.set(item.family, list);
  }
  const hasNetwork = groups.has("network");
  const columns: Record<"edge" | "compute" | "data", DiagramNode[]> = {
    edge: [],
    compute: [],
    data: [],
  };
  let needsVpc = hasNetwork;
  const ordered = [...groups.entries()].sort(
    (a, b) => (FAMILY_ORDER.get(a[0]) ?? 99) - (FAMILY_ORDER.get(b[0]) ?? 99),
  );
  for (const [familyId, items] of ordered) {
    const family = familyOf(familyId);
    if (family.tier === "hidden") continue;
    if (family.vpc) needsVpc = true;
    const change = changes[familyId];
    columns[family.tier].push({
      id: familyId,
      title: nodeTitle(family, items),
      spec: nodeSpec(items),
      icon: family.icon,
      x: 0,
      y: 0,
      ...(change ? { change } : {}),
    });
  }

  const users: DiagramNode = {
    id: "users",
    title: "Usuários",
    spec: usersSpec,
    icon: "users",
    x: 0,
    y: 0,
    neutral: true,
  };
  const laid = [[users], columns.edge, columns.compute, columns.data].filter(
    (column) => column.length > 0,
  );
  const tallest = Math.max(...laid.map((column) => column.length));
  const height = Math.max(
    540,
    PAD_Y * 2 + tallest * ROW_PITCH - (ROW_PITCH - NODE_HEIGHT),
  );
  laid.forEach((column, columnIndex) => {
    const blockHeight = column.length * ROW_PITCH - (ROW_PITCH - NODE_HEIGHT);
    const top = Math.round((height - blockHeight) / 2);
    column.forEach((node, rowIndex) => {
      node.x = PAD_X + columnIndex * COLUMN_PITCH;
      node.y = top + rowIndex * ROW_PITCH;
    });
  });

  const paths: string[] = [];
  for (let index = 0; index < laid.length - 1; index++) {
    const from = laid[index]!;
    const to = laid[index + 1]!;
    const fromX = from[0]!.x + NODE_WIDTH;
    const toX = to[0]!.x;
    const spineX = Math.round((fromX + toX) / 2);
    const fromYs = from.map((node) => node.y + NODE_HEIGHT / 2);
    const toYs = to.map((node) => node.y + NODE_HEIGHT / 2);
    if (fromYs.length === 1 && toYs.length === 1 && fromYs[0] === toYs[0]) {
      paths.push(`M ${fromX} ${fromYs[0]} H ${toX}`);
      continue;
    }
    for (const y of fromYs) paths.push(`M ${fromX} ${y} H ${spineX}`);
    const all = [...fromYs, ...toYs];
    paths.push(`M ${spineX} ${Math.min(...all)} V ${Math.max(...all)}`);
    for (const y of toYs) paths.push(`M ${spineX} ${y} H ${toX}`);
  }

  let vpc: DiagramLayout["vpc"] = null;
  const inside = [...columns.compute, ...columns.data];
  if (needsVpc && inside.length) {
    const left = Math.min(...inside.map((node) => node.x)) - 20;
    const right = Math.max(...inside.map((node) => node.x)) + NODE_WIDTH + 30;
    const top = Math.min(...inside.map((node) => node.y)) - 30;
    const bottom = Math.max(...inside.map((node) => node.y)) + NODE_HEIGHT + 30;
    vpc = {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      label: proposal.region ? `VPC · ${proposal.region}` : "VPC",
    };
  }

  const nodes = laid.flat();
  const width = Math.max(...nodes.map((node) => node.x)) + NODE_WIDTH + 50;
  return { width: Math.max(width, 480), height, nodes, paths, vpc };
}
