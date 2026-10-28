import { z } from "zod";

export const awsCostRegion = z
  .string()
  .regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/)
  .max(40);
const amount = z.string().regex(/^\d{1,18}(?:\.\d{1,12})?$/);
export const costEstimateSchema = z.object({
  source: z.literal("INFRACOST"),
  cliVersion: z.enum(["0.10.47", "2.18.2"]),
  status: z.enum([
    "ESTIMATED",
    "PARTIAL",
    "UNAVAILABLE",
    "NOT_CONFIGURED",
    "INVALID_TERRAFORM",
  ]),
  currency: z.literal("USD"),
  terraformHash: z.string().regex(/^[a-f0-9]{64}$/),
  estimatedAt: z.iso.datetime(),
  awsRegion: awsCostRegion,
  totalMonthlyCost: amount.nullable(),
  resources: z
    .array(
      z.object({
        address: z.string().max(240),
        count: z.number().int().min(1).max(300).default(1),
        type: z.string().max(120),
        status: z.enum([
          "ESTIMATED",
          "PARTIAL",
          "FREE",
          "UNSUPPORTED",
          "UNKNOWN",
        ]),
        monthlyCost: amount.nullable(),
        components: z
          .array(
            z.object({
              name: z.string().max(200),
              monthlyCost: amount.nullable(),
              usageBased: z.boolean(),
              usageUnknown: z.boolean(),
            }),
          )
          .max(150),
      }),
    )
    .max(300),
  coverage: z.object({
    estimated: z.number().int().nonnegative(),
    free: z.number().int().nonnegative(),
    unestimated: z.number().int().nonnegative(),
  }),
  warnings: z
    .array(
      z.enum([
        "USAGE_ASSUMPTIONS",
        "UNKNOWN_USAGE",
        "UNSUPPORTED_RESOURCES",
        "SCAN_DIAGNOSTICS",
        "NO_PRICED_RESOURCES",
      ]),
    )
    .max(5),
  errorCode: z
    .enum([
      "NOT_CONFIGURED",
      "INVALID_TERRAFORM",
      "INVALID_FILES",
      "CLI_UNAVAILABLE",
      "AUTHENTICATION_REQUIRED",
      "ESTIMATION_TIMEOUT",
      "INVALID_RESPONSE",
      "ESTIMATION_FAILED",
    ])
    .nullable(),
});
export type CostEstimate = z.infer<typeof costEstimateSchema>;
export const costEstimateInput = z.strictObject({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  awsRegion: awsCostRegion.optional(),
});
