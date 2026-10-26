"use client";

import type {
  RepairReview,
  ValidationIssue,
} from "../../lib/generation-review";
import styles from "./repair-choice.module.css";

const rules: Record<string, string> = {
  UNSUPPORTED_ARGUMENT: "Argumento não suportado",
  UNSUPPORTED_ATTRIBUTE: "Atributo não suportado",
  UNSUPPORTED_BLOCK_TYPE: "Bloco não suportado",
  MISSING_REQUIRED_ARGUMENT: "Argumento obrigatório ausente",
  REFERENCE_TO_UNDECLARED_RESOURCE: "Referência a recurso não declarado",
  REFERENCE_TO_UNDECLARED_INPUT_VARIABLE: "Variável não declarada",
  DEPENDENCY_CYCLE: "Dependência circular",
  TERRAFORM_VALIDATION_ERROR: "Erro de validação Terraform",
};

export function ValidationIssues({ issues }: { issues: ValidationIssue[] }) {
  return issues.length ? (
    <ul className={styles.issues}>
      {issues.map((issue, index) => (
        <li key={index}>
          {rules[issue.rule] ?? issue.rule}
          {issue.path ? ` · ${issue.path}` : ""}
          {issue.line ? `:${issue.line}` : ""}
          {issue.field ? ` · ${issue.field}` : ""}
        </li>
      ))}
    </ul>
  ) : (
    <p>O Terraform ainda contém erros de validação.</p>
  );
}

export function RepairChoice({
  repair,
  busy,
  onContinue,
}: {
  repair: RepairReview | null | undefined;
  busy: boolean;
  onContinue: () => void;
}) {
  if (!repair?.canContinue) return null;
  return (
    <section
      className={`notice ${styles.choice}`}
      aria-label="Continuar com erros de validação"
    >
      <strong>A correção está demorando?</strong>
      <p>
        Você pode usar esta versão e corrigir os erros manualmente. Os arquivos
        continuarão marcados como não validados. A IA deixará de corrigir esta
        entrega.
      </p>
      <ValidationIssues issues={repair.diagnostics} />
      <details>
        <summary>Revisar os {repair.files.length} arquivos disponíveis</summary>
        {repair.files.map((file) => (
          <details key={file.path}>
            <summary>{file.path}</summary>
            <pre className={styles.code}>{file.content}</pre>
          </details>
        ))}
      </details>
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy}
        onClick={onContinue}
      >
        {busy ? "Preparando arquivos…" : "Prosseguir com erros"}
      </button>
    </section>
  );
}
