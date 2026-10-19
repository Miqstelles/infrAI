import { ideaKickoffMessage, isKickoffMessage } from "../../lib/kickoff";
import { projectNameFromIdea } from "../../lib/project-name";
import {
  ensureActiveSession,
  isAgentEnabled,
  sendWhenFree,
  waitUntilFree,
} from "./agent-client";
import { apiRequest, type AgentSession } from "./api-client";

export const AI_STACK_LINE = "todas as camadas: IA decide";

export async function assertAgentEnabled(signal?: AbortSignal) {
  if (!(await isAgentEnabled(signal)))
    throw new Error(
      "O consultor de IA está desligado nesta API. Ative AGENT_ENABLED e GLM_API_KEY para gerar a proposta.",
    );
}

export async function createIdeaProject(
  idea: string,
  stackLine: string,
  signal?: AbortSignal,
): Promise<string> {
  const description = `${idea.trim().slice(0, 3600)}\n\nStack: ${stackLine}.`;
  const project = await apiRequest<{ id: string }>("/projects", {
    method: "POST",
    body: JSON.stringify({
      name: projectNameFromIdea(idea),
      origin: "GREENFIELD",
      description,
    }),
    ...(signal ? { signal } : {}),
  });
  return project.id;
}

/** First proposal for an idea project; a finished one is never asked again. */
export async function analyzeIdea(
  projectId: string,
  stackLine: string,
  signal?: AbortSignal,
): Promise<AgentSession> {
  // A kickoff still running may finish while we wait; checked only after.
  const session = await waitUntilFree(
    await ensureActiveSession(projectId, signal),
    signal,
  );
  const alreadyAnswered = session.turns.some(
    (turn) => isKickoffMessage(turn.userMessage) && turn.status === "COMPLETED",
  );
  if (alreadyAnswered) return session;
  return sendWhenFree(session, ideaKickoffMessage(stackLine), signal);
}
