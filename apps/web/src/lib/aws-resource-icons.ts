/** Official AWS architecture assets; provenance is in public/aws-icons/README.md. */
const ICONS = {
  lambda: "/aws-icons/lambda.svg",
  lambdaFunction: "/aws-icons/lambda-function.svg",
  s3: "/aws-icons/s3.svg",
  cloudfront: "/aws-icons/cloudfront.svg",
  apiGateway: "/aws-icons/api-gateway.svg",
  rds: "/aws-icons/rds.svg",
  aurora: "/aws-icons/aurora.svg",
  sqs: "/aws-icons/sqs.svg",
  route53: "/aws-icons/route53.svg",
  acm: "/aws-icons/acm.svg",
  cloudwatch: "/aws-icons/cloudwatch.svg",
  cloudwatchLogs: "/aws-icons/cloudwatch-logs.svg",
  cloudwatchAlarm: "/aws-icons/cloudwatch-alarm.svg",
  iam: "/aws-icons/iam.svg",
  iamRole: "/aws-icons/iam-role.svg",
  iamPermissions: "/aws-icons/iam-permissions.svg",
  vpc: "/aws-icons/vpc.svg",
  subnet: "/aws-icons/subnet.svg",
  publicSubnet: "/aws-icons/public-subnet.svg",
  internetGateway: "/aws-icons/internet-gateway.svg",
  natGateway: "/aws-icons/nat-gateway.svg",
  routeTable: "/aws-icons/route-table.svg",
  ecs: "/aws-icons/ecs.svg",
  eks: "/aws-icons/eks.svg",
  ec2: "/aws-icons/ec2.svg",
  loadBalancer: "/aws-icons/load-balancer.svg",
  applicationLoadBalancer: "/aws-icons/application-load-balancer.svg",
  dynamodb: "/aws-icons/dynamodb.svg",
  elasticache: "/aws-icons/elasticache.svg",
  secretsManager: "/aws-icons/secrets-manager.svg",
  systemsManager: "/aws-icons/systems-manager.svg",
  cognito: "/aws-icons/cognito.svg",
  eventbridge: "/aws-icons/eventbridge.svg",
  sns: "/aws-icons/sns.svg",
  ses: "/aws-icons/ses.svg",
  waf: "/aws-icons/waf.svg",
  appRunner: "/aws-icons/app-runner.svg",
  beanstalk: "/aws-icons/beanstalk.svg",
  lightsail: "/aws-icons/lightsail.svg",
  efs: "/aws-icons/efs.svg",
  amplify: "/aws-icons/amplify.svg",
  autoscaling: "/aws-icons/autoscaling.svg",
  ecr: "/aws-icons/ecr.svg",
  kms: "/aws-icons/kms.svg",
  aws: "/aws-icons/aws-cloud.svg",
} as const;

type Icon = (typeof ICONS)[keyof typeof ICONS];

const RESOURCE_ICONS: ReadonlyArray<readonly [RegExp, Icon]> = [
  [/^aws_lambda_function\b/, ICONS.lambdaFunction],
  [/^aws_lambda_/, ICONS.lambda],
  [/^aws_s3_/, ICONS.s3],
  [/^aws_cloudfront_/, ICONS.cloudfront],
  [/^aws_api_gateway|^aws_apigatewayv2_/, ICONS.apiGateway],
  [/^aws_db_subnet_group\b/, ICONS.vpc],
  [/^aws_db_|^aws_rds_/, ICONS.rds],
  [/^aws_sqs_/, ICONS.sqs],
  [/^aws_route53_/, ICONS.route53],
  [/^aws_acm_/, ICONS.acm],
  [/^aws_cloudwatch_log_/, ICONS.cloudwatchLogs],
  [/^aws_cloudwatch_(?:metric_alarm|composite_alarm)\b/, ICONS.cloudwatchAlarm],
  [/^aws_cloudwatch_event_|^aws_scheduler_/, ICONS.eventbridge],
  [/^aws_cloudwatch_/, ICONS.cloudwatch],
  [/^aws_iam_.*(?:policy|attachment)/, ICONS.iamPermissions],
  [/^aws_iam_role\b/, ICONS.iamRole],
  [/^aws_iam_/, ICONS.iam],
  [/^aws_subnet\b|^aws_default_subnet\b/, ICONS.vpc],
  [
    /^aws_internet_gateway\b|^aws_egress_only_internet_gateway\b/,
    ICONS.internetGateway,
  ],
  [/^aws_nat_gateway\b/, ICONS.natGateway],
  [
    /^aws_route\b|^aws_route_table|^aws_default_route_table\b/,
    ICONS.routeTable,
  ],
  [
    /^aws_vpc|^aws_default_vpc\b|^aws_security_group|^aws_vpc_security_group|^aws_network_|^aws_eip\b/,
    ICONS.vpc,
  ],
  [/^aws_ecs_/, ICONS.ecs],
  [/^aws_eks_/, ICONS.eks],
  [
    /^aws_instance\b|^aws_launch_template\b|^aws_launch_configuration\b/,
    ICONS.ec2,
  ],
  [/^aws_alb(?:_|\b)/, ICONS.applicationLoadBalancer],
  [/^aws_lb(?:_|\b)|^aws_elb\b/, ICONS.loadBalancer],
  [/^aws_dynamodb_/, ICONS.dynamodb],
  [/^aws_elasticache_/, ICONS.elasticache],
  [/^aws_secretsmanager_/, ICONS.secretsManager],
  [/^aws_ssm_/, ICONS.systemsManager],
  [/^aws_cognito_/, ICONS.cognito],
  [/^aws_eventbridge_/, ICONS.eventbridge],
  [/^aws_sns_/, ICONS.sns],
  [/^aws_ses(?:v2)?_/, ICONS.ses],
  [/^aws_waf(?:v2|regional)?_/, ICONS.waf],
  [/^aws_apprunner_/, ICONS.appRunner],
  [/^aws_elastic_beanstalk_/, ICONS.beanstalk],
  [/^aws_lightsail_/, ICONS.lightsail],
  [/^aws_efs_/, ICONS.efs],
  [/^aws_amplify_/, ICONS.amplify],
  [/^aws_appautoscaling_|^aws_autoscaling_/, ICONS.autoscaling],
  [/^aws_ecr_/, ICONS.ecr],
  [/^aws_kms_/, ICONS.kms],
];

const FAMILY_ICONS: Readonly<Record<string, Icon>> = {
  cdn: ICONS.cloudfront,
  cloudfront: ICONS.cloudfront,
  dns: ICONS.route53,
  route53: ICONS.route53,
  waf: ICONS.waf,
  acm: ICONS.acm,
  apigw: ICONS.apiGateway,
  "api-gateway": ICONS.apiGateway,
  lb: ICONS.loadBalancer,
  cognito: ICONS.cognito,
  apprunner: ICONS.appRunner,
  ecs: ICONS.ecs,
  eks: ICONS.eks,
  lambda: ICONS.lambda,
  beanstalk: ICONS.beanstalk,
  lightsail: ICONS.lightsail,
  amplify: ICONS.amplify,
  scaling: ICONS.autoscaling,
  ec2: ICONS.ec2,
  ecr: ICONS.ecr,
  rds: ICONS.rds,
  aurora: ICONS.aurora,
  dynamodb: ICONS.dynamodb,
  cache: ICONS.elasticache,
  elasticache: ICONS.elasticache,
  efs: ICONS.efs,
  s3: ICONS.s3,
  events: ICONS.eventbridge,
  eventbridge: ICONS.eventbridge,
  queue: ICONS.sqs,
  sqs: ICONS.sqs,
  sns: ICONS.sns,
  secrets: ICONS.secretsManager,
  kms: ICONS.kms,
  logs: ICONS.cloudwatch,
  monitor: ICONS.cloudwatch,
  cloudwatch: ICONS.cloudwatch,
  ses: ICONS.ses,
  mail: ICONS.ses,
  iam: ICONS.iam,
  network: ICONS.vpc,
  "private-subnet": ICONS.subnet,
  "public-subnet": ICONS.publicSubnet,
};

/**
 * Selects an official icon by Terraform resource type, then proposal family.
 * An explicit AWS resource takes precedence over the broader family: e.g.
 * CloudWatch event rules use EventBridge. Subnets use the VPC icon until the
 * family explicitly identifies a public/private subnet, and RDS clusters only
 * use Aurora's icon when the family explicitly identifies Aurora.
 * Custom and non-AWS Terraform resources keep the UI's generic icon.
 */
export function awsResourceIcon(type?: string, family?: string): string | null {
  const normalizedType = type?.trim().toLowerCase() ?? "";
  const normalizedFamily = family?.trim().toLowerCase() ?? "";
  if (normalizedFamily === "users" || normalizedType === "users") return null;
  const familyIcon = Object.hasOwn(FAMILY_ICONS, normalizedFamily)
    ? FAMILY_ICONS[normalizedFamily]
    : undefined;

  // Also accept full Terraform addresses, such as module.api.aws_lambda_function.producer.
  const resourceType =
    normalizedType.match(/(?:^|\.)((?:aws|awscc)_[a-z0-9_]+)(?:\.|$)/)?.[1] ??
    normalizedType;
  if (/^(?:aws|awscc)_/.test(resourceType)) {
    if (
      /^aws_(?:default_)?subnet\b|^aws_db_subnet_group\b/.test(resourceType) &&
      (normalizedFamily === "private-subnet" ||
        normalizedFamily === "public-subnet")
    ) {
      return familyIcon ?? ICONS.vpc;
    }
    if (
      /^aws_rds_cluster(?:_instance)?\b/.test(resourceType) &&
      normalizedFamily === "aurora"
    ) {
      return ICONS.aurora;
    }
    return (
      RESOURCE_ICONS.find(([pattern]) => pattern.test(resourceType))?.[1] ??
      ICONS.aws
    );
  }

  // A family match must not give an AWS logo to a resource from another provider.
  if (/^[a-z][a-z0-9]*_/.test(resourceType)) return null;
  return familyIcon ?? null;
}
