"use client";

import { useEffect } from "react";
import { ArrowRight, Check } from "lucide-react";
import {
  completeGitHubPopup,
  GITHUB_CONNECTED_MESSAGE,
} from "../../infrastructure/github/github-popup";
import { CloudMark } from "../brand/logo";
import styles from "./callback.module.css";

function pickerUrl(account: string | undefined): string {
  const url = new URL("/projetos/novo/codigo", window.location.origin);
  url.searchParams.set("github", "connected");
  if (account) url.searchParams.set("account", account);
  return url.toString();
}

export function GitHubPopupCallback({ account }: { account?: string }) {
  useEffect(() => {
    const finish = completeGitHubPopup(account);
    if (finish) return finish;
    if (!window.opener || window.opener.closed) {
      window.location.replace(pickerUrl(account));
      return;
    }
    window.opener.postMessage(
      { type: GITHUB_CONNECTED_MESSAGE, ...(account ? { account } : {}) },
      window.location.origin,
    );
    window.opener.focus();
    const timer = window.setTimeout(() => window.close(), 250);
    return () => window.clearTimeout(timer);
  }, [account]);

  function back() {
    if (window.opener && !window.opener.closed) {
      window.opener.focus();
      window.close();
      return;
    }
    window.location.replace(pickerUrl(account));
  }

  return (
    <main className={styles.page}>
      <section
        className={styles.card}
        role="status"
        aria-labelledby="github-callback-title"
      >
        <span className={styles.mark}>
          <CloudMark size={36} />
          <span className={styles.check}>
            <Check size={12} strokeWidth={3} aria-hidden="true" />
          </span>
        </span>
        <h1 id="github-callback-title">GitHub conectado</h1>
        <p>
          {account ? (
            <>
              A conta <strong className="mono">{account}</strong> já pode
              fornecer os repositórios que você autorizou.
            </>
          ) : (
            "Os repositórios que você autorizou já podem ser carregados."
          )}
        </p>
        <button type="button" className="btn btn-primary" onClick={back}>
          Voltar ao infrAI
          <ArrowRight size={16} aria-hidden="true" />
        </button>
        <small>Esta janela fecha sozinha.</small>
      </section>
    </main>
  );
}
