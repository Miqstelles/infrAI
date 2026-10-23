import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import {
  architectureConnectionsSchema,
  connectionGraphIssue,
  resourceGraphIssue,
  terraformResourcesSchema,
} from "../terraform/architecture.contracts.js";
import { proposalSchema, parseInput } from "./agent.contracts.js";

const positions = z
  .record(
    z.string().min(1).max(220),
    z.strictObject({
      x: z.number().min(0).max(10000),
      y: z.number().min(0).max(10000),
    }),
  )
  .refine((value) => Object.keys(value).length <= 101);
export const diagramLayoutSchema = z.strictObject({
  overview: positions.optional(),
  resources: positions.optional(),
  flow: positions.optional(),
});
export type DiagramLayoutSettings = z.infer<typeof diagramLayoutSchema>;
export const diagramEditInput = z
  .strictObject({
    draftId: z.uuid(),
    diagramRevision: z.uuid().nullable(),
    resources: terraformResourcesSchema.optional(),
    connections: architectureConnectionsSchema,
    layout: diagramLayoutSchema,
  })
  .superRefine((value, context) => {
    const issue =
      (value.resources ? resourceGraphIssue(value.resources) : undefined) ??
      connectionGraphIssue(value.resources, value.connections);
    if (issue)
      context.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.rule,
      });
  });
export type DiagramEdit = z.infer<typeof diagramEditInput>;

/** Manual architecture changes invalidate a quote, never an approved artifact. */
export function editedDiagramDraft(previous: unknown, input: DiagramEdit) {
  const draft = previous as { plan?: unknown; [key: string]: unknown };
  const plan = parseInput(proposalSchema, draft?.plan);
  const architectureChanged =
    !isDeepStrictEqual(plan.resources ?? [], input.resources ?? []) ||
    !isDeepStrictEqual(plan.connections ?? [], input.connections);
  if (!architectureChanged)
    return {
      architectureChanged,
      draft: { ...draft, diagramLayout: input.layout },
    };
  const { items: _items, ...profile } =
    "items" in plan ? plan : { ...plan, items: undefined };
  const services = input.resources?.length
    ? [...new Set(input.resources.map((resource) => resource.type))]
        .slice(0, 30)
        .map((type) => ({
          slug: type.replaceAll("_", "-"),
          quantity: input
            .resources!.filter((resource) => resource.type === type)
            .reduce((total, resource) => total + resource.quantity, 0),
          justification: input.resources!.find(
            (resource) => resource.type === type,
          )!.purpose,
        }))
    : "services" in plan
      ? plan.services
      : [];
  const nextPlan = parseInput(proposalSchema, {
    ...profile,
    provider: "aws",
    pricingStatus: "UNESTIMATED",
    services,
    ...(input.resources ? { resources: input.resources } : {}),
    connections: input.connections,
  });
  return {
    architectureChanged,
    draft: {
      ...draft,
      plan: nextPlan,
      quote: null,
      diagramLayout: input.layout,
    },
  };
}
