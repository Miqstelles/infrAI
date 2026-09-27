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

export const dynamicArchitectureSchema = z
  .strictObject({
    provider: z.literal("aws"),
    resources: terraformResourcesSchema,
  })
  .refine(
    (input) => validResources(input.resources),
    "Recursos duplicados, dependências inválidas/cíclicas ou limite excedido.",
  );
export type DynamicArchitecture = z.infer<typeof dynamicArchitectureSchema>;

export const awsArchitectureSchema = z.strictObject({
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
