"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  apiRequest,
  errorMessage,
} from "../../infrastructure/agent/api-client";
import modal from "../ui/modal.module.css";

type Project = { id: string; name: string };

export function DeleteProjectDialog({
  project,
  onClose,
  onDeleted,
}: {
  project: Project | null;
  onClose: () => void;
  onDeleted: (project: Project) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (project && !element.open) {
      setConfirmation("");
      setError("");
      element.showModal();
      // showModal() focuses the first control (the close button); the name field comes first.
      input.current?.focus();
    }
    if (!project && element.open) element.close();
  }, [project]);

  async function remove() {
    if (!project || busy || confirmation !== project.name) return;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/projects/${project.id}`, { method: "DELETE" });
      onDeleted(project);
    } catch (cause) {
      setError(
        errorMessage(
          cause,
          "Não foi possível excluir o projeto. Tente de novo.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={modal.dialog}
      aria-labelledby="delete-project-title"
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      {project ? (
        <form
          className={modal.content}
          onSubmit={(event) => {
            event.preventDefault();
            void remove();
          }}
        >
          <button
            type="button"
            className={`icon-btn icon-btn-sm icon-btn-ghost ${modal.close}`}
            aria-label="Fechar"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
          <div className={modal.heading}>
            <h2 id="delete-project-title" className={modal.title}>
              Excluir {project.name}?
            </h2>
            <p className={modal.subtitle}>
              O projeto sai da sua lista e o repositório fica livre para outro
              projeto. Isso não apaga código, branches ou pull requests no
              GitHub, nem recursos na sua conta de nuvem.
            </p>
          </div>
          <label className={modal.field}>
            <span>
              Digite <span className="mono">{project.name}</span> para confirmar
            </span>
            <input
              ref={input}
              className="field-input mono"
              autoComplete="off"
              value={confirmation}
              disabled={busy}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          {error ? (
            <p className="notice notice-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className={modal.actions}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className={`btn ${modal.danger}`}
              disabled={busy || confirmation !== project.name}
            >
              {busy ? "Excluindo…" : "Excluir projeto"}
            </button>
          </div>
        </form>
      ) : null}
    </dialog>
  );
}
