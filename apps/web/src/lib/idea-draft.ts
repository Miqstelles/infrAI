export type StackLayer =
  "frontend" | "backend" | "runtime" | "db" | "orm" | "auth";
export type StackChoice = Record<StackLayer, string>;
export const AI_DECIDES = "ai";

export type IdeaDraft = {
  description: string;
  projectName?: string;
  projectId?: string;
};

const KEY = "infrai:idea-draft";

export function saveIdeaDraft(draft: IdeaDraft) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // Storage unavailable: the flow keeps working in memory.
  }
}

export function readIdeaDraft(): IdeaDraft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as unknown;
    if (
      value &&
      typeof value === "object" &&
      typeof (value as IdeaDraft).description === "string"
    )
      return value as IdeaDraft;
  } catch {
    // Ignore malformed data.
  }
  return null;
}

export function clearIdeaDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Not critical.
  }
}
