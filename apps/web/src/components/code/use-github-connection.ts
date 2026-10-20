"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  createGitHubInstallSession,
  GitHubApiError,
  listGitHubInstallations,
  listGitHubRepositories,
  type GitHubInstallation,
  type GitHubRepository,
} from "../../infrastructure/github/github-api-client";
import {
  completeGitHubPopup,
  isGitHubConnectedMessage,
  prepareGitHubPopup,
} from "../../infrastructure/github/github-popup";

type Callback = { connected: boolean; account?: string };

export function useGitHubConnection(session: Session, callback: Callback) {
  const [installations, setInstallations] = useState<
    GitHubInstallation[] | null
  >(null);
  const [installationId, setInstallationId] = useState("");
  const [repositories, setRepositories] = useState<GitHubRepository[] | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [revision, setRevision] = useState(0);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const token = session.access_token;

  // Fallback for API deployments that redirect the popup back to the picker.
  useEffect(() => {
    if (callback.connected)
      return completeGitHubPopup(callback.account) ?? undefined;
  }, [callback.account, callback.connected]);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent<unknown>) {
      if (
        event.origin !== window.location.origin ||
        event.source !== popupRef.current ||
        !isGitHubConnectedMessage(event.data)
      )
        return;
      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      setRevision((value) => value + 1);
    }
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stopPolling();
      cleanupRef.current?.();
    };
  }, [stopPolling]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void listGitHubInstallations(token)
      .then((items) => {
        if (!active) return;
        setInstallations(items);
        setInstallationId((current) =>
          items.some((item) => item.id === current)
            ? current
            : (items[0]?.id ?? ""),
        );
        if (!items.length) setLoading(false);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setInstallations([]);
        setLoading(false);
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível carregar a conexão com o GitHub.",
        );
      });
    return () => {
      active = false;
    };
  }, [token, revision]);

  useEffect(() => {
    if (!installationId) {
      setRepositories(null);
      return;
    }
    let active = true;
    setLoading(true);
    setRepositories(null);
    void listGitHubRepositories(token, installationId)
      .then((items) => {
        if (!active) return;
        setNeedsReconnect(false);
        setRepositories(items.filter((item) => !item.archived));
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setRepositories([]);
        setNeedsReconnect(
          cause instanceof GitHubApiError &&
            cause.code === "GITHUB_INSTALLATION_UNAVAILABLE",
        );
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível carregar os repositórios.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [installationId, token, revision]);

  const install = useCallback(
    async (reconnect = false) => {
      cleanupRef.current?.();
      setConnecting(true);
      setError("");
      const width = Math.max(
        320,
        Math.min(960, (window.screen.availWidth || 1000) - 40),
      );
      const height = Math.max(
        520,
        Math.min(760, (window.screen.availHeight || 800) - 40),
      );
      const left = Math.max(
        0,
        window.screenX + (window.outerWidth - width) / 2,
      );
      const top = Math.max(
        0,
        window.screenY + (window.outerHeight - height) / 2,
      );
      const popup = window.open(
        "about:blank",
        "infrai-github-connect",
        `popup=yes,width=${Math.round(width)},height=${Math.round(height)},left=${Math.round(left)},top=${Math.round(top)}`,
      );
      popupRef.current = popup;
      if (!popup) {
        setConnecting(false);
        setError(
          "Permita a janela de autorização do GitHub no navegador e tente novamente.",
        );
        return;
      }
      try {
        if (popup) {
          cleanupRef.current = prepareGitHubPopup(popup, () => {
            stopPolling();
            popupRef.current = null;
            setConnecting(false);
            setRevision((value) => value + 1);
          });
        }
        const { startUrl } = await createGitHubInstallSession(token, reconnect);
        if (popup.closed) {
          cleanupRef.current?.();
          setConnecting(false);
          return;
        }
        popup.location.replace(startUrl);
        popup.focus();
        pollRef.current = window.setInterval(() => {
          if (!popup.closed) return;
          stopPolling();
          if (popupRef.current === popup) {
            popupRef.current = null;
            setConnecting(false);
            setRevision((value) => value + 1);
          }
        }, 500);
      } catch (cause) {
        cleanupRef.current?.();
        popup?.close();
        popupRef.current = null;
        setConnecting(false);
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível abrir a autorização do GitHub.",
        );
      }
    },
    [stopPolling, token],
  );

  const installation = installations?.find(
    (item) => item.id === installationId,
  );

  return {
    installations,
    installation,
    installationId,
    setInstallationId,
    repositories,
    loading,
    connecting,
    error,
    needsReconnect,
    install,
  };
}
