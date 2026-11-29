import { getSupabaseBrowserClient } from "../auth/supabase-browser";
import type { ScaffoldStack } from "../codebase/codebase-client";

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
  const url = `${apiBaseUrl()}/v1${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: timeout
        ? init.signal
          ? AbortSignal.any([init.signal, timeout])
          : timeout
        : (init.signal ?? null),
      headers: {
        ...(init.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...init.headers,
        Authorization: `Bearer ${data.session.access_token}`,
      },
    });
  } catch (cause) {
    if (init.signal?.aborted) throw cause;
    if (cause instanceof DOMException && cause.name === "TimeoutError")
      throw new ApiError(
        "A API do infrAI demorou demais para responder. Tente de novo em instantes.",
        0,
      );
    throw new ApiError(
      "Não conseguimos falar com a API do infrAI. Confira a conexão e se a API está no ar.",
      0,
    );
  }
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new ApiError(
      typeof body?.message === "string"
        ? body.message
        : Array.isArray(body?.message)
          ? body.message.join(" ")
          : `A API respondeu com status ${response.status}.`,
      response.status,
      typeof body?.code === "string" ? body.code : undefined,
    );
  return body as T;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function apiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001").replace(
    /\/$/,
    "",
  );
}

export function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export type TerraformResource = {
  type: string;
  name: string;
  quantity: number;
  purpose: string;
  dependsOn: string[];
};

export type ArchitectureConnection = {
  from: string;
  to: string;
  kind: "request" | "event" | "data" | "dns" | "security" | "observability";
  label: string;
};

export type DiagramPositions = Record<string, { x: number; y: number }>;
export type DiagramLayoutSettings = Partial<
  Record<"overview" | "resources" | "flow", DiagramPositions>
>;
export type DiagramEdit = {
  resources?: TerraformResource[];
  connections: ArchitectureConnection[];
  layout: DiagramLayoutSettings;
};

export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  origin: "GREENFIELD" | "EXISTING_CODEBASE" | (string & {});
  updatedAt?: string;
};

export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  origin: "GREENFIELD" | "EXISTING_CODEBASE" | (string & {});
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
          services?: Array<{
            slug: string;
            quantity: number;
            justification: string;
          }>;
          resources?: TerraformResource[];
          connections?: ArchitectureConnection[];
          diagramLayout?: DiagramLayoutSettings;
          codebaseStack?: ScaffoldStack;
        } | null;
        items: Array<{
          id: string;
          justification: string;
          estimatedMonthlyCost: string;
          configuration: unknown;
          quantity?: string | number;
          cloudService: {
            name: string;
            slug?: string;
            category: string;
            provider: { name: string; slug: string };
          };
          appliedPrice?: {
            billingUnit?: string;
            region?: string;
          } | null;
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
    diagramLayout?: DiagramLayoutSettings;
    diagramRevision?: string;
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
      resources?: TerraformResource[];
      connections?: ArchitectureConnection[];
      codebaseStack?: ScaffoldStack;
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
    status: "PROCESSING" | "COMPLETED" | "FAILED" | (string & {});
    stopReason: string | null;
    inputTokens: number;
    outputTokens: number;
    durationMs: number | null;
    calls: Array<{ name: string; durationMs: number }>;
  }>;
};
