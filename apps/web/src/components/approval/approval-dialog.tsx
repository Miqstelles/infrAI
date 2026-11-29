"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Check,
  CircleAlert,
  CircleCheck,
  Circle,
  CircleX,
  Copy,
  Download,
  ExternalLink,
  GitPullRequest,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { proposalReport } from "../../lib/proposal-report";
import type { Proposal } from "../../lib/proposal";
import {
  generationCorrection,
  generationError,
  generationStage,
} from "../../lib/terraform-messages";
import { createZip, downloadBlob } from "../../lib/zip";
import modal from "../ui/modal.module.css";
import styles from "./approval.module.css";
import type { TerraformDelivery } from "./use-terraform-delivery";
import { RepairChoice, ValidationIssues } from "./repair-choice";
import { CostEstimatePanel } from "./cost-estimate-panel";
import { DeployLink } from "../deployments/deploy-link";

type CheckState = "done" | "running" | "pending" | "error" | "warn";

function CheckRow({
  state,
  children,
}: {
  state: CheckState;
  children: ReactNode;
}) {
  const Icon =
    state === "done"
      ? Check
      : state === "running"
        ? LoaderCircle
        : state === "error"
          ? CircleX
          : state === "warn"
            ? CircleAlert
            : Circle;
  return (
    <li className={styles.check} data-state={state}>
      <Icon
        size={16}
        className={state === "running" ? "spin" : undefined}
        aria-hidden="true"
      />
      <span>{children}</span>
    </li>
  );
}

function commonDirectory(paths: string[]): string {
  const first = paths[0]?.split("/")[0];
  return first && paths.every((path) => path.startsWith(`${first}/`))
    ? `${first}/`
    : "";
}

type ApprovalDialogProps = Readonly<{
  open: boolean;
  inline?: boolean | undefined;
  onOpenCodebase?: (() => void) | undefined;
  onClose: () => void;
  onGoHome: () => void;
  onReviewFiles: () => void;
  projectName: string;
  projectId: string;
  origin: "code" | "idea";
  proposal: Proposal;
  repository: string | null;
  delivery: TerraformDelivery;
  canOpenCodebase: boolean;
  deployArtifactId?: string | undefined;
  hasExistingTerraform: boolean;
  canGenerate: boolean;
  onGenerate: () => void;
  canRequestCorrection: boolean;
  onRequestCorrection: (prompt: string) => void;
}>;

export function ApprovalDialog({
  open,
  inline,
  onOpenCodebase,
  onClose,
  onGoHome,
  onReviewFiles,
  projectName,
  projectId,
  origin,
  proposal,
  repository,
  delivery,
  canOpenCodebase,
  deployArtifactId,
  hasExistingTerraform,
  canGenerate,
  onGenerate,
  canRequestCorrection,
  onRequestCorrection,
}: ApprovalDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const observedGeneration = useRef(false);
  const [consent, setConsent] = useState(false);
  const [doneMessage, setDoneMessage] = useState<ReactNode>(null);

  useEffect(() => {
    if (inline) return;
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setDoneMessage(null);
      element.showModal();
    }
    if (!open && element.open) element.close();
  }, [open, inline]);

  // Consent covers one exact set of files: ask again for new ones.
  const contentHash = delivery.artifact?.contentHash;
  useEffect(() => {
    setConsent(false);
  }, [open, contentHash]);

  const artifact = delivery.artifact;
  const valid = !!artifact?.valid;
  const acceptedWithErrors = !!artifact?.acceptedWithErrors;
  const available = valid || acceptedWithErrors;
  const failed = artifact?.generationStatus === "FALHOU";
  const correction = failed ? generationCorrection(artifact?.errorCode) : null;
  const running =
    delivery.busy === "prepare" ||
    delivery.generating ||
    delivery.waitingPrevious;
  useEffect(() => {
    if (!inline || !open) {
      observedGeneration.current = false;
      return;
    }
    if (running) observedGeneration.current = true;
    if (deployArtifactId && observedGeneration.current) {
      observedGeneration.current = false;
      actionsRef.current?.scrollIntoView({ block: "end" });
    }
  }, [deployArtifactId, inline, open, running]);
  const pullRequestUrl = artifact?.pullRequestUrl ?? null;
  const fileCount = artifact?.files.length ?? 0;
  const directory = commonDirectory(
    artifact?.files.map((file) => file.path) ?? [],
  );
  const repoName = repository?.split("/").pop() ?? projectName;
  function downloadZip() {
    if (!artifact || !available) return;
    const filename = `${repoName}-terraform.zip`;
    downloadBlob(createZip(artifact.files), filename);
    setDoneMessage(<>Download iniciado: {filename}.</>);
  }

  async function openPullRequest() {
    const result = await delivery.publish();
    if (result?.pullRequestUrl)
      setDoneMessage(
        <>
          Pull request aberto em {repository} na branch{" "}
          <span className="mono">{result.headBranch}</span>.{" "}
          <a
            href={result.pullRequestUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Ver no GitHub
          </a>
        </>,
      );
  }

  function downloadReport() {
    const filename = `${projectName}-proposta.md`;
    downloadBlob(
      new Blob([proposalReport(projectName, proposal, true)], {
        type: "text/markdown;charset=utf-8",
      }),
      filename,
    );
    setDoneMessage(<>Download iniciado: {filename}.</>);
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(
        proposalReport(projectName, proposal, true),
      );
      setDoneMessage(<>Resumo da proposta copiado.</>);
    } catch {
      setDoneMessage(<>Não foi possível copiar. Use “Baixar proposta”.</>);
    }
  }

  let generationRow: ReactNode;
  if (hasExistingTerraform)
    generationRow = (
      <CheckRow state="warn">
        O repositório já tem Terraform. A versão atual não altera infraestrutura
        existente automaticamente.
      </CheckRow>
    );
  else if (delivery.waitingPrevious)
    generationRow = (
      <CheckRow state="running">
        Aguardando a geração anterior terminar para gerar a versão aprovada…
      </CheckRow>
    );
  else if (artifact === undefined)
    generationRow = (
      <CheckRow state="running">Consultando o Terraform gerado…</CheckRow>
    );
  else if (running)
    generationRow = (
      <CheckRow state="running">{generationStage(artifact?.stage)}…</CheckRow>
    );
  else if (failed)
    generationRow = (
      <CheckRow state="error">
        {generationError(artifact?.errorCode)}
        {correction ? (
          <span className={styles.generationRecovery}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!canRequestCorrection}
              onClick={() => onRequestCorrection(correction.prompt)}
            >
              <Sparkles size={16} aria-hidden="true" />
              Revisar com a IA
            </button>
            <span>
              O pedido será preenchido no chat para você revisar e enviar.
            </span>
          </span>
        ) : null}
      </CheckRow>
    );
  else if (available)
    generationRow = (
      <CheckRow state={acceptedWithErrors ? "warn" : "done"}>
        Terraform gerado · {fileCount} arquivos
        {directory ? ` em ${directory}` : ""}
      </CheckRow>
    );
  else
    generationRow = (
      <CheckRow state="pending">
        {delivery.expired
          ? "O Terraform gerado expirou. Gere de novo."
          : "Terraform ainda não gerado"}
      </CheckRow>
    );

  const Container = inline ? "div" : "dialog";
  return (
    <Container
      ref={(element: HTMLDivElement | HTMLDialogElement | null) => {
        dialog.current = element instanceof HTMLDialogElement ? element : null;
      }}
      className={
        inline
          ? styles.inlineDelivery
          : `${modal.dialog} ${styles.approvalDialog}`
      }
      aria-labelledby="approval-title"
      onClose={onClose}
    >
      {open ? (
        <div className={modal.content}>
          {!inline ? (
            <button
              type="button"
              className={`icon-btn icon-btn-sm icon-btn-ghost ${modal.close}`}
              aria-label="Fechar e voltar à proposta"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          ) : null}
          <span className={styles.approvedIcon}>
            <CircleCheck size={24} aria-hidden="true" />
          </span>
          <div className={modal.heading}>
            <h2 id="approval-title" className={modal.title}>
              Infraestrutura aprovada
            </h2>
            <p className={modal.subtitle}>
              <span className="mono">{projectName}</span>
            </p>
          </div>

          <ul className={styles.checklist} aria-live="polite">
            <CheckRow state="done">
              Arquitetura aprovada · {proposal.items.length} recursos
            </CheckRow>
            {origin === "code" ? (
              <>
                {generationRow}
                <CheckRow
                  state={
                    valid ? "done" : acceptedWithErrors ? "warn" : "pending"
                  }
                >
                  {valid
                    ? "terraform fmt e validate sem erros"
                    : acceptedWithErrors
                      ? "Arquivos liberados com erros de validação pendentes"
                      : failed
                        ? "Não foi possível concluir a validação"
                        : "Validação dos arquivos pendente"}
                </CheckRow>
                {pullRequestUrl ? (
                  <CheckRow state="done">
                    Pull request em rascunho ·{" "}
                    <span className="mono">{artifact?.headBranch}</span>
                  </CheckRow>
                ) : null}
              </>
            ) : canOpenCodebase ? (
              <CheckRow state="pending">
                Gere a codebase inicial com Better-T-Stack e o Terraform da
                arquitetura aprovada, revise os arquivos e publique a entrega no
                GitHub.
              </CheckRow>
            ) : null}
          </ul>

          {origin === "code" ? (
            <RepairChoice
              repair={artifact?.repair}
              busy={!!delivery.busy}
              onContinue={() => void delivery.continueWithErrors()}
            />
          ) : null}
          {origin === "code" && acceptedWithErrors ? (
            <div className="notice" role="status">
              <strong>Terraform com erros pendentes.</strong>
              <p>
                Você optou por continuar sem concluir a validação. Corrija os
                arquivos antes de aplicar.
              </p>
              <ValidationIssues issues={artifact?.diagnostics ?? []} />
            </div>
          ) : null}

          {origin === "code" && available && !inline ? (
            <CostEstimatePanel
              estimate={artifact?.costEstimate}
              valid={valid}
              disabled={!!delivery.busy}
              estimating={delivery.busy === "cost"}
              onEstimate={delivery.estimateCost}
            />
          ) : null}
          {doneMessage ? (
            <p
              className={`notice notice-success ${styles.doneMessage}`}
              role="status"
            >
              {doneMessage}
            </p>
          ) : null}

          {origin === "code" && available && !pullRequestUrl ? (
            <>
              <div className={styles.reviewLinks}>
                <button
                  type="button"
                  className="text-link"
                  onClick={onReviewFiles}
                >
                  Revisar os arquivos na aba Terraform
                </button>
                <button
                  type="button"
                  className={styles.regenerate}
                  disabled={!canGenerate || running || !!delivery.busy}
                  onClick={onGenerate}
                >
                  Gerar de novo
                </button>
              </div>
              <label className={styles.prConsent}>
                <span className="checkbox">
                  <input
                    type="checkbox"
                    checked={consent}
                    disabled={!!delivery.busy}
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  <span>
                    <Check size={12} strokeWidth={3} aria-hidden="true" />
                  </span>
                </span>
                <span>
                  Revisei os arquivos e autorizo criar a branch{" "}
                  <span className="mono">{artifact?.headBranch}</span> e abrir
                  um pull request em rascunho. Workflows do repositório podem
                  ser acionados.
                </span>
              </label>
            </>
          ) : null}

          <div ref={actionsRef} className={modal.actions}>
            {origin === "code" ? (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!available}
                  onClick={downloadZip}
                >
                  <Download size={16} aria-hidden="true" />
                  Baixar ZIP
                </button>
                {pullRequestUrl ? (
                  <a
                    className="btn btn-primary"
                    href={pullRequestUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={16} aria-hidden="true" />
                    Ver pull request
                  </a>
                ) : failed || (artifact === null && !running && canGenerate) ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canGenerate || running}
                    onClick={onGenerate}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    {failed ? "Gerar de novo" : "Gerar Terraform"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!available || !consent || !!delivery.busy}
                    onClick={() => void openPullRequest()}
                  >
                    {delivery.busy === "publish" ? (
                      <LoaderCircle
                        size={16}
                        className="spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <GitPullRequest size={16} aria-hidden="true" />
                    )}
                    Abrir pull request
                  </button>
                )}
                {deployArtifactId ? (
                  <DeployLink
                    projectId={projectId}
                    artifactId={deployArtifactId}
                  />
                ) : null}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void copyReport()}
                >
                  <Copy size={16} aria-hidden="true" />
                  Copiar resumo
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={downloadReport}
                >
                  <Download size={16} aria-hidden="true" />
                  Baixar proposta
                </button>
                {canOpenCodebase &&
                  (onOpenCodebase ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={onOpenCodebase}
                    >
                      Criar codebase
                    </button>
                  ) : (
                    <Link
                      className="btn btn-primary"
                      href={`/?projeto=${projectId}&entrega=codebase`}
                    >
                      Criar codebase
                    </Link>
                  ))}
              </>
            )}
          </div>
          {delivery.error && origin === "code" ? (
            <p className="notice notice-error" role="alert">
              {delivery.error}
            </p>
          ) : null}
          <button
            type="button"
            className={`text-link ${styles.homeLink}`}
            onClick={onGoHome}
          >
            Voltar ao início
          </button>
        </div>
      ) : null}
    </Container>
  );
}
