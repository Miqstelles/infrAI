const proposalTools = new Set(["propor_plano", "propor_arquitetura_sem_custo"]);
const endpoint =
  /^(?:users|aws_[a-z0-9_]{1,100}\.[a-z][a-z0-9_]{0,63}(?:\[(?:0|[1-9][0-9]*)\])?)$/;
const kinds = new Set([
  "request",
  "event",
  "data",
  "dns",
  "security",
  "observability",
]);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Representation-only repairs. The unchanged tool schema still validates the whole plan. */
export function normalizeProposalInput(tool: string, input: unknown) {
  const corrections = {
    providerCase: false,
    pricingCase: false,
    connectionTargets: 0,
    singletonEndpoints: 0,
    duplicateConnections: 0,
    dependencyAddresses: 0,
    numericBudget: false,
  };
  if (!proposalTools.has(tool) || !record(input)) return { input, corrections };
  const normalized = { ...input };
  // Prisma Decimal values in project context serialize as decimal strings.
  // Convert only an unambiguous number representation, never guess a budget.
  if (
    typeof normalized.monthlyBudget === "string" &&
    /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(normalized.monthlyBudget.trim()) &&
    Number.isFinite(Number(normalized.monthlyBudget))
  ) {
    normalized.monthlyBudget = Number(normalized.monthlyBudget);
    corrections.numericBudget = true;
  }
  // Fixed by the selected AWS/no-quote tool, not inferred architecture decisions.
  if (tool === "propor_arquitetura_sem_custo") {
    if (!Object.hasOwn(normalized, "provider")) normalized.provider = "aws";
    if (!Object.hasOwn(normalized, "pricingStatus"))
      normalized.pricingStatus = "UNESTIMATED";
  }
  if (normalized.provider === "AWS") {
    normalized.provider = "aws";
    corrections.providerCase = true;
  }
  if (
    typeof normalized.pricingStatus === "string" &&
    normalized.pricingStatus !== "UNESTIMATED" &&
    normalized.pricingStatus.toUpperCase() === "UNESTIMATED"
  ) {
    normalized.pricingStatus = "UNESTIMATED";
    corrections.pricingCase = true;
  }
  if (
    Array.isArray(normalized.resources) &&
    normalized.resources.length <= 60
  ) {
    const resources = normalized.resources.filter(
      (value): value is Record<string, unknown> =>
        record(value) &&
        typeof value.type === "string" &&
        typeof value.name === "string",
    );
    const declared = new Map(resources.map((r) => [`${r.type}.${r.name}`, r]));
    normalized.resources = normalized.resources.map((value: unknown) => {
      // New model input omits creation dependencies. Never erase explicit
      // edges in old/full payloads: their graph still must pass validation.
      if (record(value) && !Object.hasOwn(value, "dependsOn"))
        return { ...value, dependsOn: [] };
      if (
        !record(value) ||
        !Array.isArray(value.dependsOn) ||
        value.dependsOn.length > 30
      )
        return value;
      const rewritten = value.dependsOn.map((dependency: unknown) => {
        if (typeof dependency !== "string") return dependency;
        const candidate = dependency.startsWith("resource.")
          ? dependency.slice(9)
          : dependency;
        if (declared.has(candidate)) {
          if (candidate !== dependency) corrections.dependencyAddresses++;
          return candidate;
        }
        const matches = resources.filter(
          (r) => r.type === dependency && r.quantity === 1,
        );
        if (
          matches.length === 1 &&
          resources.filter((r) => r.type === dependency).length === 1
        ) {
          corrections.dependencyAddresses++;
          return `${matches[0]!.type}.${matches[0]!.name}`;
        }
        return dependency;
      });
      const instances = new Map<string, Set<number>>();
      for (const dependency of rewritten) {
        if (typeof dependency !== "string") continue;
        const match =
          /^(aws_[a-z0-9_]+\.[a-z][a-z0-9_]*)\[(0|[1-9][0-9]*)\]$/.exec(
            dependency,
          );
        if (!match) continue;
        const indexes = instances.get(match[1]!) ?? new Set<number>();
        indexes.add(Number(match[2]));
        instances.set(match[1]!, indexes);
      }
      const complete = new Set<string>();
      for (const [address, indexes] of instances) {
        const quantity = declared.get(address)?.quantity;
        if (
          typeof quantity === "number" &&
          Number.isInteger(quantity) &&
          quantity >= 1 &&
          quantity <= 20 &&
          indexes.size === quantity &&
          [...indexes].every((i) => i < quantity)
        )
          complete.add(address);
      }
      const emitted = new Set<string>();
      const dependsOn = rewritten.flatMap((dependency: unknown) => {
        if (typeof dependency !== "string") return [dependency];
        const match =
          /^(aws_[a-z0-9_]+\.[a-z][a-z0-9_]*)\[(0|[1-9][0-9]*)\]$/.exec(
            dependency,
          );
        // Partial indexed dependencies stay invalid: never widen their scope.
        if (!match || !complete.has(match[1]!)) return [dependency];
        corrections.dependencyAddresses++;
        if (emitted.has(match[1]!)) return [];
        emitted.add(match[1]!);
        return [match[1]!];
      });
      return { ...value, dependsOn };
    });
  }
  if (
    Array.isArray(normalized.connections) &&
    normalized.connections.length <= 200
  ) {
    const seen = new Set<string>();
    normalized.connections = normalized.connections.flatMap(
      (value: unknown) => {
        if (!record(value)) return [value];
        const connection = { ...value };
        if (
          !Object.hasOwn(connection, "to") &&
          Object.hasOwn(connection, "target")
        ) {
          connection.to = connection.target;
          delete connection.target;
          corrections.connectionTargets++;
        }
        for (const field of ["from", "to"] as const) {
          const target = connection[field];
          // Several destinations are ambiguous: never expand, discard or invent edges.
          if (
            Array.isArray(target) &&
            target.length === 1 &&
            typeof target[0] === "string" &&
            endpoint.test(target[0])
          ) {
            connection[field] = target[0];
            corrections.singletonEndpoints++;
          }
        }
        const exactShape =
          Object.keys(connection).length === 4 &&
          typeof connection.from === "string" &&
          endpoint.test(connection.from) &&
          typeof connection.to === "string" &&
          endpoint.test(connection.to) &&
          typeof connection.kind === "string" &&
          kinds.has(connection.kind) &&
          typeof connection.label === "string";
        if (exactShape) {
          // Different labels are not interchangeable; their duplicate-graph error stays visible.
          const signature = JSON.stringify([
            connection.from,
            connection.to,
            connection.kind,
            connection.label,
          ]);
          if (seen.has(signature)) {
            corrections.duplicateConnections++;
            return [];
          }
          seen.add(signature);
        }
        return [connection];
      },
    );
  }
  return { input: normalized, corrections };
}

export function modelIssueField(tool: string, field: string) {
  return proposalTools.has(tool)
    ? field.replace(/^(connections\.\d+)\.to$/, "$1.target")
    : field;
}
