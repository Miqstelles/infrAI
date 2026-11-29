import { createHash } from "node:crypto";

export type EcsResource = {
  address: string;
  type: string;
  attributes: Map<string, string>;
  blocks: Array<{ type: string; attributes: Map<string, string> }>;
};

const addressPattern = "[A-Za-z_][\\w-]*\\.[A-Za-z_][\\w-]*";

function ref(value: string | undefined, attribute: string) {
  return value?.match(new RegExp(`^(${addressPattern})\\.${attribute}$`))?.[1];
}

function suffix(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function attachedRolePolicy(resources: EcsResource[], role: EcsResource) {
  const name = role.attributes.get("name");
  const roleRef = `${role.address}.name`;
  return (
    role.attributes.has("managed_policy_arns") ||
    role.blocks.some(({ type }) => type === "inline_policy") ||
    resources.some(({ type, attributes }) => {
      if (type === "aws_iam_policy_attachment")
        return attributes.get("roles")?.includes(roleRef);
      if (
        ![
          "aws_iam_role_policy",
          "aws_iam_role_policy_attachment",
          "aws_iam_role_policies_exclusive",
          "aws_iam_role_policy_attachments_exclusive",
        ].includes(type)
      )
        return false;
      const target = attributes.get("role") ?? attributes.get("role_name");
      return target === roleRef || (name !== undefined && target === name);
    })
  );
}

export function managedEcsPrerequisites(
  resources: EcsResource[],
  container: { repositoryAddress: string; taskAddress: string },
) {
  const byAddress = new Map(
    resources.map((resource) => [resource.address, resource]),
  );
  const task = byAddress.get(container.taskAddress);
  const services = resources.filter(
    ({ type, attributes }) =>
      type === "aws_ecs_service" &&
      ref(attributes.get("task_definition"), "arn") === container.taskAddress,
  );
  const additions = new Map<string, string>();
  const dependencies = new Map<string, Set<string>>();
  const roleRef = ref(task?.attributes.get("execution_role_arn"), "arn");
  const role = roleRef ? byAddress.get(roleRef) : undefined;
  let policyAddress: string | undefined;
  if (
    services.length &&
    role?.type === "aws_iam_role" &&
    !role.attributes.has("count") &&
    !role.attributes.has("for_each") &&
    role.attributes
      .get("assume_role_policy")
      ?.includes('"ecs-tasks.amazonaws.com"') &&
    !attachedRolePolicy(resources, role)
  ) {
    const policyName = `infrai_ecs_execution_${suffix(role.address + container.repositoryAddress)}`;
    policyAddress = `aws_iam_role_policy.${policyName}`;
    const logGroups = [
      ...new Set(
        [
          ...(task?.attributes.get("container_definitions") ?? "").matchAll(
            /\b(aws_cloudwatch_log_group\.[\w-]+)\.name\b/g,
          ),
        ]
          .map(([, address]) => address!)
          .filter((address) => byAddress.has(address)),
      ),
    ].sort();
    const logStatement = logGroups.length
      ? `,
      {
        Effect = "Allow"
        Action = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = [${logGroups.map((address) => `"\${${address}.arn}:*"`).join(", ")}]
      }`
      : "";
    additions.set(
      policyAddress,
      `resource "aws_iam_role_policy" "${policyName}" {
  name = "${policyName}"
  role = ${role.address}.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = ${container.repositoryAddress}.arn
      }${logStatement}
    ]
  })
}`,
    );
  }
  for (const service of services) {
    const needed = new Set<string>();
    if (policyAddress) needed.add(policyAddress);
    const network = service.blocks.find(
      ({ type }) => type === "network_configuration",
    )?.attributes;
    const subnets = network
      ?.get("subnets")
      ?.match(/^(aws_subnet\.[\w-]+)\[\*\]\.id$/);
    const subnet = subnets?.[1] ? byAddress.get(subnets[1]) : undefined;
    const vpc = subnet?.attributes.get("vpc_id");
    if (
      network?.get("assign_public_ip") === "true" &&
      subnet &&
      vpc &&
      /^[1-9]\d*$/.test(subnet.attributes.get("count") ?? "")
    ) {
      const routeTables = resources.filter(
        ({ type, attributes, blocks }) =>
          type === "aws_route_table" &&
          attributes.get("vpc_id") === vpc &&
          !attributes.has("count") &&
          !attributes.has("for_each") &&
          blocks.some(({ type, attributes }) => {
            const gateway = ref(attributes.get("gateway_id"), "id");
            return (
              type === "route" &&
              attributes.get("cidr_block") === '"0.0.0.0/0"' &&
              gateway?.startsWith("aws_internet_gateway.") &&
              byAddress.get(gateway)?.attributes.get("vpc_id") === vpc
            );
          }),
      );
      const associated = resources.some(
        ({ type, attributes }) =>
          (type === "aws_route_table_association" &&
            (attributes.get("subnet_id")?.startsWith(`${subnet.address}[`) ||
              attributes.get("subnet_id") === `${subnet.address}.id` ||
              attributes.get("for_each")?.includes(subnet.address))) ||
          (type === "aws_main_route_table_association" &&
            attributes.get("vpc_id") === vpc),
      );
      if (routeTables.length === 1 && !associated) {
        const address = routeTables[0]!.address;
        const assocName = `infrai_ecs_subnets_${suffix(subnet.address + address)}`;
        const assocAddress = `aws_route_table_association.${assocName}`;
        additions.set(
          assocAddress,
          `resource "aws_route_table_association" "${assocName}" {
  count = length(${subnet.address})
  subnet_id = ${subnet.address}[count.index].id
  route_table_id = ${address}.id
}`,
        );
        needed.add(assocAddress);
        for (const lb of resources.filter(
          (r) =>
            r.type === "aws_lb" &&
            r.attributes.get("subnets") === network.get("subnets"),
        ))
          dependencies.set(
            lb.address,
            new Set([...(dependencies.get(lb.address) ?? []), assocAddress]),
          );
      }
    }
    for (const { type, attributes } of service.blocks) {
      const group = attributes.get("target_group_arn");
      if (
        type !== "load_balancer" ||
        !group ||
        !ref(group, "arn")?.startsWith("aws_lb_target_group.")
      )
        continue;
      for (const listener of resources.filter(
        (r) =>
          r.type === "aws_lb_listener" &&
          r.blocks.some(
            (b) =>
              b.type === "default_action" &&
              b.attributes.get("target_group_arn") === group,
          ),
      ))
        needed.add(listener.address);
    }
    dependencies.set(service.address, needed);
  }
  return {
    additions,
    dependencies,
    services: new Set(services.map(({ address }) => address)),
  };
}
