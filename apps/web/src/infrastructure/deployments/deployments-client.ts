import { apiRequest } from "../agent/api-client";

export type AwsConnection = {
  id: string;
  accountId: string;
  region: string;
  verifiedAt: string | null;
  oidcIssuer: string | null;
  onboardingMethod?: "MANUAL" | "CONSOLE";
  executionPolicyArn?: string | null;
  authMode?: "OIDC" | "SSO";
  ssoRoleName?: string | null;
  ssoSession?: { status: string; startUrl: string; region: string } | null;
};
export const usableConnection = (connection: AwsConnection) =>
  !!connection.verifiedAt &&
  (connection.authMode === "SSO"
    ? connection.ssoSession?.status === "CONNECTED"
    : !!connection.oidcIssuer);
export type DeploymentRun = {
  id: string;
  operation: "DEPLOY" | "DESTROY";
  status: string;
  planHash: string | null;
  changes: Array<{
    address: string;
    actions: string[];
    attributes?: string[];
  }> | null;
  logs: string[];
  errorCode: string | null;
  createdAt: string;
  approvedAt: string | null;
  planExpiresAt: string | null;
  siteUrl?: string | null;
  apiUrl?: string | null;
  autoDeployBy?: string | null;
  phase?: string;
  executionStartedAt?: string | null;
  heartbeatAt?: string | null;
};
export type DeploymentEnvironment = {
  id: string;
  name: string;
  hasResources: boolean;
  needsReview: boolean;
  connection: AwsConnection;
  runs: DeploymentRun[];
};
export type DeploymentState = {
  enabled: boolean;
  demo?: boolean;
  project: { id: string; name?: string };
  connections: AwsConnection[];
  environments: DeploymentEnvironment[];
  artifacts: Array<{
    id: string;
    sourceKind: "terraform" | "codebase";
    createdAt: string;
    containerArtifact?: boolean;
    staticSite?: boolean;
    lambdaArtifact?: {
      bucketVariable: string;
      keyVariable: string;
      nodeHandlers: string[];
    };
    requiredVariables?: Array<{
      name: string;
      type: string;
      sensitive: boolean;
    }>;
  }>;
};
export const activeDeployment = (run: DeploymentRun) =>
  ["PLANNING", "APPLYING", "AWAITING_APPROVAL", "RECOVERY_REQUIRED"].includes(
    run.status,
  );
export function deploymentEndpoint(run: DeploymentRun | undefined) {
  if (run?.status !== "SUCCEEDED" || run.operation !== "DEPLOY") return null;
  if (run.siteUrl) return { label: "URL do site", url: run.siteUrl };
  if (run.apiUrl) return { label: "URL da API", url: run.apiUrl };
  return null;
}
export function deploymentStatus(status: string) {
  return (
    (
      {
        PLANNING: "Preparando plano",
        AWAITING_APPROVAL: "Aguardando aprovação",
        APPLYING: "Executando plano",
        SUCCEEDED: "Concluído",
        FAILED: "Falhou",
        CANCELLED: "Cancelado",
        EXPIRED: "Plano expirado",
        RECOVERY_REQUIRED: "Verificação necessária",
      } as Record<string, string>
    )[status] ?? status
  );
}
export const deploymentPath = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/deployments`;
export function getCloudFrontUrls(
  projectId: string,
  environmentId: string,
  signal: AbortSignal,
) {
  return apiRequest<{ urls: string[] }>(
    `${deploymentPath(projectId)}/environments/${encodeURIComponent(environmentId)}/cloudfront`,
    { signal },
  );
}
export function getDeploymentPlanLog(
  projectId: string,
  runId: string,
  signal: AbortSignal,
) {
  return apiRequest<{ text: string | null }>(
    `${deploymentPath(projectId)}/runs/${encodeURIComponent(runId)}/plan-log`,
    { signal },
  );
}
export function getDeployments(projectId: string, signal?: AbortSignal) {
  return apiRequest<DeploymentState>(
    deploymentPath(projectId),
    signal ? { signal } : {},
  );
}
export function deploymentMutation<T = unknown>(
  projectId: string,
  path: string,
  body: unknown = {},
) {
  return apiRequest<T>(`${deploymentPath(projectId)}${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
