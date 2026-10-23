import {
  ApiError,
  apiRequest,
  type AgentSession,
  type DiagramEdit,
} from "./api-client";

export function saveDiagram(
  session: AgentSession,
  edit: DiagramEdit,
): Promise<AgentSession> {
  return apiRequest<AgentSession>(`/agent/sessions/${session.id}/diagram`, {
    method: "POST",
    body: JSON.stringify({
      ...edit,
      draftId: session.draftId,
      diagramRevision: session.draft?.diagramRevision ?? null,
    }),
  });
}

const UNLOCK_POLL_MS = 1500;
const UNLOCK_WAIT_MS = 120_000;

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

/**
 * Resolves once no turn holds the conversation. A turn the user just
 * interrupted keeps it until the API notices the dropped request.
 */
export async function waitUntilFree(
  session: AgentSession,
  signal?: AbortSignal,
): Promise<AgentSession> {
  const deadline = Date.now() + UNLOCK_WAIT_MS;
  let current = session;
  while (isSessionLocked(current)) {
    if (Date.now() > deadline)
      throw new Error(
        "A conversa ainda está ocupada com o pedido anterior. Tente de novo em instantes.",
      );
    await pause(UNLOCK_POLL_MS, signal);
    current = await getSession(current.id, signal);
  }
  return current;
}

/**
 * Sends once the conversation is free, waiting out a turn that holds it.
 * `done` skips the message when the conversation already did what it asks.
 */
export async function sendWhenFree(
  session: AgentSession,
  message: string,
  signal?: AbortSignal,
  done?: (session: AgentSession) => boolean,
): Promise<AgentSession> {
  let current = await waitUntilFree(session, signal);
  if (done?.(current)) return current;
  try {
    // A fresh id per attempt: reusing one would return the failed turn.
    return await sendAgentMessage(
      current.id,
      message,
      crypto.randomUUID(),
      signal,
    );
  } catch (cause) {
    // The session in hand may predate a turn that was just interrupted.
    if (!(cause instanceof ApiError && cause.status === 409)) throw cause;
    current = await waitUntilFree(await getSession(current.id, signal), signal);
    if (current.status !== "ACTIVE") throw cause;
    // The request that held it, e.g. in another tab, may have done the job.
    if (done?.(current)) return current;
    return sendAgentMessage(current.id, message, crypto.randomUUID(), signal);
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      signal?.removeEventListener("abort", stop);
      resolve();
    };
    const stop = () => {
      window.clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = window.setTimeout(done, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}
