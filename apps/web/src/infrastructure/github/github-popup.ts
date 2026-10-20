export const GITHUB_CONNECTED_MESSAGE = "infrai:github-connected";
const POPUP_SESSION_KEY = "infrai:github-popup";
const ACK = "infrai:github-received";

// Stored only in the popup's tab session, so a regular redirect never closes the main tab.
export function prepareGitHubPopup(
  popup: Window,
  onConnected: (message: GitHubConnectedMessage) => void,
): () => void {
  const channelName = `infrai:github:${crypto.randomUUID()}`;
  popup.sessionStorage.setItem(
    POPUP_SESSION_KEY,
    JSON.stringify({ channelName, expires: Date.now() + 600_000 }),
  );
  const channel = new BroadcastChannel(channelName);
  let received = false;
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (!isGitHubConnectedMessage(event.data)) return;
    channel.postMessage(ACK);
    if (received) return;
    received = true;
    onConnected(event.data);
    // Also close from the parent when the browser has preserved the window reference.
    popup.close();
  };
  const timeout = window.setTimeout(() => channel.close(), 600_000);
  return () => {
    window.clearTimeout(timeout);
    channel.close();
  };
}

export function completeGitHubPopup(
  account?: string,
  publication?: "cancelled" | "failed" | "published",
): (() => void) | null {
  let marker: { channelName: string; expires: number };
  try {
    marker = JSON.parse(sessionStorage.getItem(POPUP_SESSION_KEY) ?? "null");
    if (
      !marker ||
      typeof marker.channelName !== "string" ||
      marker.expires < Date.now()
    )
      return null;
  } catch {
    return null;
  }
  const channel = new BroadcastChannel(marker.channelName);
  const notify = () =>
    channel.postMessage({
      type: GITHUB_CONNECTED_MESSAGE,
      ...(account ? { account } : {}),
      ...(publication ? { publication } : {}),
    });
  const cleanup = () => {
    window.clearInterval(retry);
    window.clearTimeout(timeout);
    channel.close();
  };
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (event.data !== ACK) return;
    sessionStorage.removeItem(POPUP_SESSION_KEY);
    cleanup();
    window.close();
  };
  const retry = window.setInterval(notify, 300);
  const timeout = window.setTimeout(cleanup, 5000);
  notify();
  return cleanup;
}

export type GitHubConnectedMessage = Readonly<{
  type: typeof GITHUB_CONNECTED_MESSAGE;
  account?: string;
  publication?: "cancelled" | "failed" | "published";
}>;

export function isGitHubConnectedMessage(
  value: unknown,
): value is GitHubConnectedMessage {
  if (typeof value !== "object" || value === null) return false;

  const message = value as Record<string, unknown>;
  return (
    message.type === GITHUB_CONNECTED_MESSAGE &&
    (message.account === undefined || typeof message.account === "string") &&
    (message.publication === undefined ||
      ["cancelled", "failed", "published"].includes(
        message.publication as string,
      ))
  );
}
