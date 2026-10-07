import { z } from "zod";

export const terraformResourcesSchema = z
  .array(
    z.strictObject({
      type: z.string().regex(/^aws_[a-z0-9_]{1,100}$/),
      name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
      quantity: z.number().int().min(1).max(20),
      purpose: z.string().trim().min(1).max(500),
      dependsOn: z
        .array(z.string().regex(/^aws_[a-z0-9_]+\.[a-z][a-z0-9_]*$/))
        .max(30),
    }),
  )
  .min(1)
  .max(60);

export function validResources(
  resources: z.infer<typeof terraformResourcesSchema>,
) {
  return resourceGraphIssue(resources) === undefined;
}

// Only schema paths and fixed rules are returned, never model-provided names/values.
export function resourceGraphIssue(
  resources: z.infer<typeof terraformResourcesSchema>,
): { path: (string | number)[]; rule: string } | undefined {
  const addresses = new Set(
    resources.map((item) => `${item.type}.${item.name}`),
  );
  if (addresses.size !== resources.length)
    return { path: ["resources"], rule: "duplicate_resources" };
  if (resources.reduce((n, item) => n + item.quantity, 0) > 100)
    return { path: ["resources"], rule: "resource_total_exceeded" };
  for (const [index, item] of resources.entries()) {
    const dependency = item.dependsOn.findIndex(
      (address) => !addresses.has(address),
    );
    if (dependency !== -1)
      return {
        path: ["resources", index, "dependsOn", dependency],
        rule: "unknown_dependency",
      };
  }
  const resourcesByAddress = new Map(
    resources.map((item) => [`${item.type}.${item.name}`, item]),
  );
  const reachesEcsWorkload = (
    address: string,
    visited: Set<string>,
  ): boolean => {
    if (visited.has(address)) return false;
    visited.add(address);
    const item = resourcesByAddress.get(address)!;
    if (
      item.type === "aws_ecs_task_definition" ||
      item.type === "aws_ecs_service"
    )
      return true;
    return item.dependsOn.some((dependency) =>
      reachesEcsWorkload(dependency, visited),
    );
  };
  for (const [index, item] of resources.entries()) {
    // Target only roles identified as ECS task/execution roles, not arbitrary IAM roles.
    if (
      item.type !== "aws_iam_role" ||
      !/(?:^|_)(?:execution|execucao|task_role|taskrole)(?:_|$)/.test(
        item.name,
      ) ||
      !/\b(?:ecs|fargate|tasks?|tarefas?)\b/i.test(item.purpose)
    )
      continue;
    const dependency = item.dependsOn.findIndex((address) =>
      reachesEcsWorkload(address, new Set()),
    );
    if (dependency !== -1)
      return {
        path: ["resources", index, "dependsOn", dependency],
        rule: "ecs_execution_role_order",
      };
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (address: string): boolean => {
    if (visiting.has(address)) return false;
    if (visited.has(address)) return true;
    const item = resources.find(
      (resource) => `${resource.type}.${resource.name}` === address,
    );
    if (!item) return false;
    visiting.add(address);
    if (!item.dependsOn.every(visit)) return false;
    visiting.delete(address);
    visited.add(address);
    return true;
  };
  if (!resources.every((item) => visit(`${item.type}.${item.name}`)))
    return { path: ["resources"], rule: "cyclic_dependencies" };
  return undefined;
}

export const architectureConnectionsSchema = z
  .array(
    z.strictObject({
      from: z
        .string()
        .regex(
          /^(?:users|aws_[a-z0-9_]{1,100}\.[a-z][a-z0-9_]{0,63}(?:\[(?:0|[1-9][0-9]*)\])?)$/,
        )
        .describe(
          'Origem: UMA string JSON "users" ou "aws_tipo.nome[indice]". Nunca objeto, array ou null.',
        ),
      to: z
        .string()
        .regex(
          /^(?:users|aws_[a-z0-9_]{1,100}\.[a-z][a-z0-9_]{0,63}(?:\[(?:0|[1-9][0-9]*)\])?)$/,
        )
        .describe(
          'Destino: UMA string JSON, ex. "aws_s3_bucket.site". Nunca objeto, array ou null; um fluxo por destino.',
        ),
      kind: z.enum([
        "request",
        "event",
        "data",
        "dns",
        "security",
        "observability",
      ]),
      label: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .describe(
          "Descrição objetiva. Não duplique endpoints/kind para mudar a label.",
        ),
    }),
  )
  .max(200)
  .describe(
    "Fluxos runtime, separados de dependsOn. Endpoints STRING; um par/kind por fluxo. Use [] se desconhecidos.",
  )
  .meta({
    examples: [
      [
        {
          from: "users",
          to: "aws_cloudfront_distribution.web",
          kind: "request",
          label: "Acesso HTTPS",
        },
      ],
    ],
  });

export type ArchitectureConnection = z.infer<
  typeof architectureConnectionsSchema
>[number];

// Runtime relationships have a separate graph: Terraform creation order is not traffic.
export function connectionGraphIssue(
  resources: z.infer<typeof terraformResourcesSchema> | undefined,
  connections: z.infer<typeof architectureConnectionsSchema>,
): { path: (string | number)[]; rule: string } | undefined {
  const quantities = new Map(
    resources?.map((item) => [`${item.type}.${item.name}`, item.quantity]),
  );
  const seen = new Set<string>();
  for (const [index, connection] of connections.entries()) {
    const endpoints: string[] = [];
    for (const field of ["from", "to"] as const) {
      const value = connection[field];
      if (value === "users") {
        endpoints.push(value);
        continue;
      }
      const match = /^(aws_[a-z0-9_]+\.[a-z][a-z0-9_]*)(?:\[([0-9]+)\])?$/.exec(
        value,
      );
      const quantity = match ? quantities.get(match[1]!) : undefined;
      if (quantity === undefined)
        return {
          path: ["connections", index, field],
          rule: "unknown_connection_endpoint",
        };
      const instance = match![2];
      if (instance === undefined && quantity > 1)
        return {
          path: ["connections", index, field],
          rule: "connection_instance_required",
        };
      if (instance !== undefined && Number(instance) >= quantity)
        return {
          path: ["connections", index, field],
          rule: "connection_instance_out_of_range",
        };
      endpoints.push(`${match![1]}[${instance ?? "0"}]`);
    }
    if (endpoints[0] === endpoints[1])
      return {
        path: ["connections", index],
        rule: "self_connection",
      };
    const key = JSON.stringify([...endpoints, connection.kind]);
    if (seen.has(key))
      return {
        path: ["connections", index],
        rule: "duplicate_connections",
      };
    seen.add(key);
  }
  return undefined;
}

export const dynamicArchitectureSchema = z
  .strictObject({
    provider: z.literal("aws"),
    resources: terraformResourcesSchema,
    connections: architectureConnectionsSchema.optional(),
  })
  .superRefine((input, context) => {
    const issue =
      resourceGraphIssue(input.resources) ??
      connectionGraphIssue(input.resources, input.connections ?? []);
    if (issue)
      context.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.rule,
        params: { rule: issue.rule },
      });
  });
export type DynamicArchitecture = z.infer<typeof dynamicArchitectureSchema>;

export const awsArchitectureSchema = z
  .strictObject({
    provider: z.literal("aws"),
    services: z
      .array(
        z.strictObject({
          slug: z.enum([
            "amazon-ec2",
            "amazon-rds-postgresql",
            "amazon-s3",
            "amazon-cloudwatch",
          ]),
          quantity: z.number().int().min(1).max(10),
          justification: z.string().trim().min(1).max(500),
        }),
      )
      .min(1)
      .max(4),
    connections: architectureConnectionsSchema.optional(),
  })
  .superRefine((input, context) => {
    const issue = connectionGraphIssue(undefined, input.connections ?? []);
    if (issue)
      context.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.rule,
        params: { rule: issue.rule },
      });
  });

// Quantities here are resource counts, NOT catalog billing units (GB/month etc.).
export function validResourceCounts(
  services: z.infer<typeof awsArchitectureSchema>["services"],
) {
  return (
    new Set(services.map((item) => item.slug)).size === services.length &&
    services.every((item) => item.slug === "amazon-ec2" || item.quantity === 1)
  );
}

export const approvedArchitectureSchema = awsArchitectureSchema.refine(
  (input) => validResourceCounts(input.services),
  "Serviços únicos; EC2 de 1 a 10 instâncias, demais recursos com quantidade 1.",
);
