"use client";

import { useEffect } from "react";
import { ArrowRight, Check, GitFork } from "lucide-react";
import {
  completeGitHubPopup,
  GITHUB_CONNECTED_MESSAGE,
} from "../infrastructure/github/github-popup";

type GitHubPopupCallbackProps = Readonly<{
  account?: string;
}>;

function getWizardUrl(account: string | undefined): string {
  const url = new URL("/projetos/novo", window.location.origin);
  url.searchParams.set("github", "connected");
  if (account) url.searchParams.set("account", account);
  return url.toString();
}

export function GitHubPopupCallback({ account }: GitHubPopupCallbackProps) {
  useEffect(() => {
    const finishPopup = completeGitHubPopup(account);
    if (finishPopup) return finishPopup;

    if (!window.opener || window.opener.closed) {
      window.location.replace(getWizardUrl(account));
      return;
    }

    window.opener.postMessage(
      {
        type: GITHUB_CONNECTED_MESSAGE,
        ...(account ? { account } : {}),
      },
      window.location.origin,
    );
    window.opener.focus();

    const closeTimer = window.setTimeout(() => window.close(), 250);
    return () => window.clearTimeout(closeTimer);
  }, [account]);

  function handleReturn() {
    if (window.opener && !window.opener.closed) {
      window.opener.focus();
      window.close();
      return;
    }

    window.location.replace(getWizardUrl(account));
  }

  return (
    <main
      className="github-callback-page"
      aria-labelledby="github-callback-title"
    >
      <section className="github-callback-card" role="status">
        <div className="github-callback-mark" aria-hidden="true">
          <GitFork size={29} />
          <span>
            <Check size={15} strokeWidth={3} />
          </span>
        </div>
        <p className="eyebrow">GitHub conectado</p>
        <h1 id="github-callback-title">Autorização concluída.</h1>
        <p>
          {account ? (
            <>
              A conta <strong>{account}</strong> já pode fornecer os
              repositórios autorizados ao infrAI.
            </>
          ) : (
            "Os repositórios autorizados já podem ser carregados pelo infrAI."
          )}
        </p>
        <button className="primary-action" type="button" onClick={handleReturn}>
          Voltar ao projeto <ArrowRight size={17} />
        </button>
        <small>Esta janela será fechada automaticamente.</small>
      </section>
    </main>
  );
}
