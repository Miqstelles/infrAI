import { getSupabaseBrowserClient } from "../auth/supabase-browser";

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs: number | null = 60000,
): Promise<T> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase)
    throw new Error("Configure o Supabase no frontend para entrar.");
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Entre na sua conta para continuar.");
  const timeout =
    timeoutMs === null ? undefined : AbortSignal.timeout(timeoutMs);
  const response = await fetch(
    `${(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001").replace(/\/$/, "")}/v1${path}`,
    {
      ...init,
      cache: "no-store",
      signal: timeout
        ? init.signal
          ? AbortSignal.any([init.signal, timeout])
          : timeout
        : (init.signal ?? null),
      headers: {
        "Content-Type": "application/json",
        ...init.headers,
        Authorization: `Bearer ${data.session.access_token}`,
      },
    },
  );
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      typeof body?.message === "string"
        ? body.message
        : `A API respondeu com status ${response.status}.`,
    );
  return body as T;
}

export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  origin: string;
  demandProfiles: Array<{
    productType: string;
    estimatedUsers: number;
    monthlyBudget: string;
    stack: unknown;
    recommendations: Array<{
      id: string;
      status: "PENDENTE" | "PROCESSANDO" | "CONCLUIDA" | "FALHOU";
      version: number;
      createdAt: string;
      summary: string | null;
      assumptions: unknown;
      attempts: Array<{ sanitizedError: unknown; startedAt: string }>;
      alternatives: Array<{
        id: string;
        name: string;
        description: string;
        currency: string;
        estimatedMonthlyCost: string | null;
        architectureSpec?: {
          provider: "aws";
          services: Array<{
            slug: string;
            quantity: number;
            justification: string;
          }>;
        } | null;
        items: Array<{
          id: string;
          justification: string;
          estimatedMonthlyCost: string;
          configuration: unknown;
          cloudService: {
            name: string;
            category: string;
            provider: { name: string; slug: string };
          };
        }>;
      }>;
    }>;
  }>;
};

export type AgentSession = {
  id: string;
  projectId: string;
  status: "ACTIVE" | "CLOSED";
  draftId: string | null;
  confirmedRecommendationId: string | null;
  lockedUntil: string | null;
  draft: null | {
    plan: {
      productType: string;
      stack: string[];
      estimatedUsers: number;
      monthlyBudget: number;
      summary: string;
      assumptions: string[];
      requirements: string[];
      services?: Array<{
        slug: string;
        quantity: number;
        justification: string;
      }>;
      resources?: Array<{
        type: string;
        name: string;
        quantity: number;
        purpose: string;
        dependsOn: string[];
      }>;
    };
    quote: null | {
      currency: string;
      monthlyCost: string;
      limitations: string;
      asOf: string;
      items: Array<{
        priceId: string;
        service: string;
        provider: string;
        region: string;
        quantity: number;
        billingUnit: string;
        monthlyCost: string;
        justification: string;
        collectedAt: string;
        sourceUrl: string;
      }>;
    };
  };
  turns: Array<{
    id: string;
    userMessage: string;
    answer: string | null;
    status: string;
    stopReason: string | null;
    inputTokens: number;
    outputTokens: number;
    durationMs: number | null;
    calls: Array<{ name: string; durationMs: number }>;
  }>;
};
