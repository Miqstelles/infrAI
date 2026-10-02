import { apiRequest, type AgentSession } from "./api-client";

type SessionSummary = {
  id: string;
  status: "ACTIVE" | "CLOSED";
  createdAt: string;
};

export async function isAgentEnabled(signal?: AbortSignal): Promise<boolean> {
  const status = await apiRequest<{ enabled: boolean }>(
    "/agent/status",
    signal ? { signal } : {},
  );
  return status.enabled;
}

export async function latestSession(
  projectId: string,
  signal?: AbortSignal,
): Promise<AgentSession | null> {
  const init = signal ? { signal } : {};
  const sessions = await apiRequest<SessionSummary[]>(
    `/agent/projects/${projectId}/sessions`,
    init,
  );
  const latest = sessions[0];
  return latest
    ? apiRequest<AgentSession>(`/agent/sessions/${latest.id}`, init)
    : null;
}

export async function getSession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<AgentSession> {
  return apiRequest<AgentSession>(
    `/agent/sessions/${sessionId}`,
    signal ? { signal } : {},
  );
}

export async function createSession(
  projectId: string,
  signal?: AbortSignal,
): Promise<AgentSession> {
  const created = await apiRequest<{ id: string }>(
    `/agent/projects/${projectId}/sessions`,
    { method: "POST", ...(signal ? { signal } : {}) },
  );
  return getSession(created.id, signal);
}

/** Latest open conversation of the project, or a new one. */
export async function ensureActiveSession(
  projectId: string,
  signal?: AbortSignal,
): Promise<AgentSession> {
  const latest = await latestSession(projectId, signal);
  if (latest && latest.status === "ACTIVE") return latest;
  return createSession(projectId, signal);
}

/**
 * Sends a message and waits for the consultant to finish the turn. The API
 * cancels the turn when the request is dropped, so callers keep it alive.
 */
export function sendAgentMessage(
  sessionId: string,
  message: string,
  requestId: string,
  signal?: AbortSignal,
): Promise<AgentSession> {
  return apiRequest<AgentSession>(
    `/agent/sessions/${sessionId}/messages`,
    {
      method: "POST",
      body: JSON.stringify({ message, requestId }),
      ...(signal ? { signal } : {}),
    },
    null,
  );
}

export async function confirmDraft(
  sessionId: string,
  draftId: string,
): Promise<AgentSession> {
  await apiRequest(`/agent/sessions/${sessionId}/confirm`, {
    method: "POST",
    body: JSON.stringify({ draftId }),
  });
  return getSession(sessionId);
}

export function isSessionLocked(session: AgentSession | null): boolean {
  return (
    !!session?.lockedUntil &&
    new Date(session.lockedUntil).getTime() > Date.now()
  );
}
