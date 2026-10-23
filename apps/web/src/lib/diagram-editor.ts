import type {
  DiagramEdit,
  DiagramPositions,
  TerraformResource,
} from "../infrastructure/agent/api-client";
import { NODE_HEIGHT, NODE_WIDTH, type DiagramLayout } from "./proposal";

export type DiagramService = {
  type: string;
  label: string;
  name: string;
  description: string;
};
export const DIAGRAM_SERVICES: DiagramService[] = [
  {
    type: "aws_lambda_function",
    label: "Lambda",
    name: "lambda",
    description: "Executa funções da aplicação",
  },
  {
    type: "aws_instance",
    label: "EC2",
    name: "servidor",
    description: "Servidor para executar a aplicação",
  },
  {
    type: "aws_ecs_service",
    label: "ECS / Fargate",
    name: "servico",
    description: "Executa os contêineres da aplicação",
  },
  {
    type: "aws_apprunner_service",
    label: "App Runner",
    name: "app",
    description: "Publica um serviço web gerenciado",
  },
  {
    type: "aws_apigatewayv2_api",
    label: "API Gateway",
    name: "api",
    description: "Recebe e direciona chamadas à API",
  },
  {
    type: "aws_lb",
    label: "Load Balancer",
    name: "balanceador",
    description: "Distribui requisições entre serviços",
  },
  {
    type: "aws_cloudfront_distribution",
    label: "CloudFront",
    name: "cdn",
    description: "Entrega conteúdo pela CDN",
  },
  {
    type: "aws_s3_bucket",
    label: "S3",
    name: "arquivos",
    description: "Armazena arquivos e conteúdo estático",
  },
  {
    type: "aws_db_instance",
    label: "RDS",
    name: "banco",
    description: "Banco de dados relacional",
  },
  {
    type: "aws_dynamodb_table",
    label: "DynamoDB",
    name: "tabela",
    description: "Armazena dados em uma tabela NoSQL",
  },
  {
    type: "aws_elasticache_cluster",
    label: "ElastiCache",
    name: "cache",
    description: "Cache de dados da aplicação",
  },
  {
    type: "aws_sqs_queue",
    label: "SQS",
    name: "fila",
    description: "Fila para processamento assíncrono",
  },
  {
    type: "aws_sns_topic",
    label: "SNS",
    name: "notificacoes",
    description: "Distribui notificações entre serviços",
  },
  {
    type: "aws_cloudwatch_event_bus",
    label: "EventBridge",
    name: "eventos",
    description: "Distribui eventos da aplicação",
  },
  {
    type: "aws_cognito_user_pool",
    label: "Cognito",
    name: "usuarios",
    description: "Autentica os usuários da aplicação",
  },
  {
    type: "aws_secretsmanager_secret",
    label: "Secrets Manager",
    name: "segredo",
    description: "Armazena segredos da aplicação",
  },
  {
    type: "aws_route53_record",
    label: "Route 53",
    name: "dominio",
    description: "Direciona o domínio para a aplicação",
  },
  {
    type: "aws_acm_certificate",
    label: "Certificado TLS",
    name: "certificado",
    description: "Certificado para acesso HTTPS",
  },
  {
    type: "aws_cloudwatch_log_group",
    label: "CloudWatch",
    name: "logs",
    description: "Recebe os logs da aplicação",
  },
  {
    type: "aws_vpc",
    label: "VPC",
    name: "rede",
    description: "Rede privada da infraestrutura",
  },
  {
    type: "aws_subnet",
    label: "Subnet",
    name: "subrede",
    description: "Sub-rede para hospedar os recursos",
  },
  {
    type: "aws_security_group",
    label: "Security Group",
    name: "acesso",
    description: "Controla o tráfego permitido aos recursos",
  },
  {
    type: "aws_iam_role",
    label: "IAM",
    name: "permissoes",
    description: "Permissões usadas pelos serviços",
  },
  {
    type: "aws_ecs_cluster",
    label: "Cluster ECS",
    name: "cluster",
    description: "Agrupa os serviços de contêineres",
  },
];

export function newDiagramResource(
  service: DiagramService,
  resources: TerraformResource[],
): TerraformResource {
  let suffix = 1;
  while (
    resources.some(
      (resource) =>
        resource.type === service.type &&
        resource.name === `${service.name}_${suffix}`,
    )
  )
    suffix++;
  return {
    type: service.type,
    name: `${service.name}_${suffix}`,
    quantity: 1,
    purpose: service.description,
    dependsOn: [],
  };
}

export function resourceAddress(resource: TerraformResource): string {
  return `${resource.type}.${resource.name}`;
}
export function diagramEndpoints(resources: TerraformResource[]): string[] {
  return [
    "users",
    ...resources.flatMap((resource) =>
      resource.quantity === 1
        ? [resourceAddress(resource)]
        : Array.from(
            { length: Math.min(20, resource.quantity) },
            (_, index) => `${resourceAddress(resource)}[${index}]`,
          ),
    ),
  ];
}

/** Preserve surviving instances and remove only links to deleted instances. */
export function replaceDiagramResource(
  edit: DiagramEdit,
  index: number,
  next: TerraformResource | null,
): DiagramEdit {
  const previous = edit.resources?.[index];
  if (!previous) return edit;
  const before = resourceAddress(previous);
  const after = next ? resourceAddress(next) : null;
  const remap = (address: string, overview = false): string | null => {
    if (address !== before && !address.startsWith(`${before}[`)) return address;
    if (!next || !after) return null;
    const instance = Number(address.match(/\[(\d+)\]$/)?.[1] ?? 0);
    if (!overview && instance >= next.quantity) return null;
    return overview || next.quantity === 1 ? after : `${after}[${instance}]`;
  };
  const resources = edit.resources!.flatMap((resource, current) => {
    if (current === index && !next) return [];
    const value = current === index ? next! : resource;
    return [
      {
        ...value,
        dependsOn: value.dependsOn.flatMap((dependency) =>
          dependency === before ? (after ? [after] : []) : [dependency],
        ),
      },
    ];
  });
  const layout = Object.fromEntries(
    Object.entries(edit.layout).map(([view, positions]) => [
      view,
      Object.fromEntries(
        Object.entries(positions).flatMap(([address, point]) => {
          const id = remap(address, view === "overview");
          return id ? [[id, point]] : [];
        }),
      ),
    ]),
  );
  const connections = edit.connections.flatMap((connection) => {
    const from = remap(connection.from);
    const to = remap(connection.to);
    return from && to ? [{ ...connection, from, to }] : [];
  });
  return { resources, connections, layout };
}

export function diagramEditError(edit: DiagramEdit): string | null {
  const resources = edit.resources ?? [];
  if (edit.resources && !resources.length)
    return "Mantenha pelo menos um recurso na arquitetura.";
  if (
    resources.length > 60 ||
    resources.reduce((sum, resource) => sum + resource.quantity, 0) > 100
  )
    return "Use até 60 tipos de recurso e 100 instâncias no total.";
  if (new Set(resources.map(resourceAddress)).size !== resources.length)
    return "Cada recurso precisa de um identificador único dentro do seu tipo.";
  if (
    resources.some(
      (resource) =>
        !/^aws_[a-z0-9_]{1,100}$/.test(resource.type) ||
        !/^[a-z][a-z0-9_]{0,63}$/.test(resource.name) ||
        !Number.isInteger(resource.quantity) ||
        resource.quantity < 1 ||
        resource.quantity > 20 ||
        !resource.purpose.trim() ||
        resource.purpose.length > 500,
    )
  )
    return "Revise os recursos: tipo AWS válido, identificador em minúsculas, propósito e quantidade entre 1 e 20.";
  const endpoints = new Set(diagramEndpoints(resources));
  const canonical = (endpoint: string) => {
    const base = endpoint.replace(/\[0\]$/, "");
    return endpoint !== base && endpoints.has(base) ? base : endpoint;
  };
  const connections = edit.connections.map((connection) => ({
    ...connection,
    from: canonical(connection.from),
    to: canonical(connection.to),
  }));
  if (connections.length > 200) return "Use até 200 conexões.";
  if (
    connections.some(
      (connection) =>
        !endpoints.has(connection.from) ||
        !endpoints.has(connection.to) ||
        connection.from === connection.to ||
        !connection.label.trim() ||
        connection.label.length > 100,
    )
  )
    return "Cada conexão precisa de origem e destino diferentes, existentes no diagrama, e uma descrição de até 100 caracteres.";
  if (
    new Set(
      connections.map(
        (connection) =>
          `${connection.from}:${connection.to}:${connection.kind}`,
      ),
    ).size !== connections.length
  )
    return "Já existe uma conexão desse tipo entre esses dois blocos.";
  return null;
}

/** Move the nodes and reconnect every affected edge without changing topology. */
export function positionDiagram(
  layout: DiagramLayout,
  positions: DiagramPositions = {},
): DiagramLayout {
  const nodes = layout.nodes.map((node) => {
    const point = Object.hasOwn(positions, node.id)
      ? positions[node.id]
      : undefined;
    return point && Number.isFinite(point.x) && Number.isFinite(point.y)
      ? {
          ...node,
          x: Math.max(0, Math.min(10000, point.x)),
          y: Math.max(0, Math.min(10000, point.y)),
        }
      : node;
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = layout.edges.map((edge) => {
    if (
      !Object.hasOwn(positions, edge.from) &&
      !Object.hasOwn(positions, edge.to)
    )
      return edge;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return edge;
    const start = { x: from.x + NODE_WIDTH, y: from.y + NODE_HEIGHT / 2 };
    const end = { x: to.x, y: to.y + NODE_HEIGHT / 2 };
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const curve = Math.max(64, Math.abs(end.x - start.x) / 2);
    const path = `M ${start.x} ${start.y} C ${start.x + curve} ${start.y}, ${end.x - curve} ${end.y}, ${end.x} ${end.y}`;
    return { ...edge, path, labelX: mid.x, labelY: mid.y };
  });
  return {
    ...layout,
    nodes,
    edges,
    paths: edges.map((edge) => edge.path),
    width: Math.max(
      layout.width,
      ...nodes.map((node) => node.x + NODE_WIDTH + 32),
    ),
    height: Math.max(
      layout.height,
      ...nodes.map((node) => node.y + NODE_HEIGHT + 32),
    ),
  };
}
