"use client";

import { useState } from "react";
import { Check, Copy, FileCode } from "lucide-react";
import { highlight } from "../../lib/terraform-preview";
import styles from "./approval.module.css";
import type { CostEstimate } from "../../lib/cost-estimate";
import { CostEstimatePanel } from "./cost-estimate-panel";

type File = { path: string; content: string };

export function TerraformView({
  files,
  previewLines,
  acceptedWithErrors = false,
  costEstimate,
  costEstimating = false,
  onEstimateCost,
}: {
  files: File[] | null;
  previewLines: string[];
  acceptedWithErrors?: boolean;
  costEstimate?: CostEstimate | null;
  costEstimating?: boolean;
  onEstimateCost?: ((awsRegion: string) => Promise<void>) | undefined;
}) {
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const generated = !!files?.length;
  const file = generated
    ? (files[Math.min(active, files.length - 1)] ?? null)
    : null;
  const content = file ? file.content : previewLines.join("\n");
  const lines = highlight(
    file ? file.content.replace(/\n$/, "").split("\n") : previewLines,
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={styles.tabScroll}>
      {generated ? (
        <CostEstimatePanel
          estimate={costEstimate}
          valid={!acceptedWithErrors}
          estimating={costEstimating}
          disabled={costEstimating}
          onEstimate={onEstimateCost}
        />
      ) : null}
      {acceptedWithErrors ? (
        <p className="notice" role="status">
          Terraform com erros pendentes. Você optou por continuar sem concluir a
          validação; revise e corrija os arquivos antes de aplicar.
        </p>
      ) : null}
      {!generated ? (
        <p className={styles.previewNote}>
          Prévia montada a partir da proposta. Depois da aprovação, o infrAI
          gera e valida os arquivos finais.
        </p>
      ) : null}
      <div className={styles.code}>
        <div className={styles.codeHead}>
          {generated && files.length > 1 ? (
            <div
              className={styles.fileTabs}
              role="tablist"
              aria-label="Arquivos Terraform"
            >
              {files.map((item, index) => (
                <button
                  key={item.path}
                  type="button"
                  role="tab"
                  aria-selected={index === active}
                  className={styles.fileTab}
                  data-active={index === active || undefined}
                  onClick={() => setActive(index)}
                >
                  {item.path}
                </button>
              ))}
            </div>
          ) : (
            <span className={styles.codePath}>
              <FileCode size={14} aria-hidden="true" />
              {file?.path ?? "infra/main.tf · prévia"}
            </span>
          )}
          <button
            type="button"
            className={styles.copy}
            onClick={() => void copy()}
          >
            {copied ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            {copied ? "Copiado" : "Copiar"}
          </button>
        </div>
        <div className={styles.codeBody}>
          <pre>
            {lines.map((line) => (
              <div key={line.n} className={styles.codeLine}>
                <span className={styles.lineNumber}>{line.n}</span>
                <span data-tone={line.tone}>{line.text}</span>
              </div>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}
