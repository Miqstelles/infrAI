import type {
  ArchitectureConnection,
  TerraformResource,
} from "../../src/infrastructure/agent/api-client";

const resource = (
  type: string,
  name: string,
  purpose: string,
  quantity = 1,
): TerraformResource => ({
  type,
  name,
  purpose,
  quantity,
  dependsOn: [],
});

/** Representative inventory from the reported 29-resource ECS/static-site diagram. */
export const ecsResources: TerraformResource[] = [
  resource("aws_vpc", "vpc", "Rede isolada da aplicação"),
  resource("aws_subnet", "public", "Sub-redes públicas", 2),
  resource("aws_subnet", "private", "Sub-redes privadas", 2),
  resource("aws_internet_gateway", "igw", "Saída para internet"),
  resource("aws_nat_gateway", "nat", "Saída das tarefas privadas"),
  resource("aws_route_table", "public_rt", "Rotas públicas"),
  resource("aws_route_table", "private_rt", "Rotas privadas"),
  resource("aws_lb", "alb", "Entrada HTTPS da API"),
  resource("aws_lb_target_group", "alb_tg", "Destino do balanceador"),
  resource("aws_lb_listener", "alb_listener", "Listener HTTPS"),
  resource("aws_ecs_cluster", "ecs_cluster", "Cluster ECS Fargate"),
  resource("aws_ecs_task_definition", "app_task", "Configuração do contêiner"),
  resource("aws_ecs_service", "app_service", "API da aplicação"),
  resource("aws_ecr_repository", "app_repo", "Imagens do contêiner"),
  resource("aws_s3_bucket", "static_site", "Arquivos estáticos do frontend"),
  resource("aws_cloudfront_distribution", "web", "Distribuição do frontend"),
  resource(
    "aws_cloudfront_origin_access_control",
    "site_oac",
    "Acesso privado ao S3",
  ),
  resource("aws_s3_bucket_policy", "static_policy", "Política do bucket"),
  resource("aws_acm_certificate", "cert", "Certificado TLS"),
  resource(
    "aws_acm_certificate_validation",
    "cert_validation",
    "Validação TLS",
  ),
  resource("aws_security_group", "app_sg", "Permissões da aplicação"),
  resource("aws_security_group", "alb_sg", "Permissões do balanceador"),
  resource("aws_iam_role", "execution_role", "Execução de tarefas"),
  resource("aws_iam_role", "task_role", "Permissões das tarefas"),
  resource("aws_secretsmanager_secret", "app_secrets", "Segredos da aplicação"),
  resource("aws_cloudwatch_log_group", "app_logs", "Logs da aplicação"),
  resource(
    "aws_cloudwatch_metric_alarm",
    "alb_alarms",
    "Alarmes de disponibilidade",
  ),
];

export const ecsConnections: ArchitectureConnection[] = [
  {
    from: "users",
    to: "aws_cloudfront_distribution.web",
    kind: "request",
    label: "Acesso ao frontend",
  },
  {
    from: "aws_cloudfront_distribution.web",
    to: "aws_s3_bucket.static_site",
    kind: "data",
    label: "Arquivos estáticos",
  },
  { from: "users", to: "aws_lb.alb", kind: "request", label: "HTTPS /api" },
  {
    from: "aws_lb.alb",
    to: "aws_ecs_service.app_service",
    kind: "request",
    label: "Encaminha à API",
  },
  {
    from: "aws_acm_certificate.cert",
    to: "aws_lb.alb",
    kind: "security",
    label: "TLS",
  },
  {
    from: "aws_ecs_service.app_service",
    to: "aws_cloudwatch_log_group.app_logs",
    kind: "observability",
    label: "Logs",
  },
];
