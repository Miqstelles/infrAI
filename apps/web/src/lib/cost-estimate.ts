export type CostEstimate = {
  source: "INFRACOST";
  cliVersion: string;
  status:
    | "ESTIMATED"
    | "PARTIAL"
    | "UNAVAILABLE"
    | "NOT_CONFIGURED"
    | "INVALID_TERRAFORM";
  currency: "USD";
  terraformHash: string;
  estimatedAt: string;
  awsRegion: string;
  totalMonthlyCost: string | null;
  resources: Array<{
    address: string;
    count?: number;
    type: string;
    status: "ESTIMATED" | "PARTIAL" | "FREE" | "UNSUPPORTED" | "UNKNOWN";
    monthlyCost: string | null;
    components: Array<{
      name: string;
      monthlyCost: string | null;
      usageBased: boolean;
      usageUnknown: boolean;
    }>;
  }>;
  coverage: { estimated: number; free: number; unestimated: number };
  warnings: Array<
    | "USAGE_ASSUMPTIONS"
    | "UNKNOWN_USAGE"
    | "UNSUPPORTED_RESOURCES"
    | "SCAN_DIAGNOSTICS"
    | "NO_PRICED_RESOURCES"
  >;
  errorCode: string | null;
};

export function formatMonthlyCost(value: string | null): string {
  if (value === null) return "Não estimado";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Number(value) > 0 && Number(value) < 0.01 ? 6 : 2,
  }).format(Number(value));
}

/** One recovery attempt per reviewed artifact; failures remain manually retryable. */
export class AutomaticCostEstimates {
  private readonly attempted = new Set<string>();
  claim(
    artifact:
      | {
          id: string;
          contentHash: string;
          valid: boolean;
          costEstimate?: CostEstimate | null;
        }
      | null
      | undefined,
  ): boolean {
    if (
      !artifact?.valid ||
      !/^[a-f0-9]{64}$/.test(artifact.contentHash) ||
      (artifact.costEstimate &&
        artifact.costEstimate.status !== "NOT_CONFIGURED")
    )
      return false;
    const key = `${artifact.id}:${artifact.contentHash}`;
    if (this.attempted.has(key)) return false;
    this.attempted.add(key);
    return true;
  }
}
