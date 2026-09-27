import { z } from "zod";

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
