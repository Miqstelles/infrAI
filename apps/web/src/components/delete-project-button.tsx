"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { apiRequest } from "../infrastructure/agent/api-client";

export function DeleteProjectButton({
  project,
  onDeleted,
}: {
  project: { id: string; name: string };
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (inFlight.current || confirmation !== project.name) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/projects/${project.id}`, { method: "DELETE" });
      dialog.current?.close();
      if (onDeleted) onDeleted();
      else router.replace("/");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Não foi possível excluir o projeto. Tente novamente.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="secondary-action delete-project-action"
        aria-label={`Excluir projeto ${project.name}`}
        onClick={() => {
          setConfirmation("");
          setError("");
          dialog.current?.showModal();
        }}
      >
        <Trash2 size={16} aria-hidden="true" /> Excluir
      </button>
      <dialog
        ref={dialog}
        className="delete-project-dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onCancel={(event) => {
          if (inFlight.current) event.preventDefault();
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void remove();
          }}
        >
          <p className="eyebrow">Gerenciar projeto</p>
          <h2 id={titleId}>Excluir {project.name}?</h2>
          <p id={descriptionId}>
            O projeto sairá do workspace e o repositório ficará livre para
            conectar em outro projeto. O histórico será preservado internamente,
            sem opção de restaurar pela interface.
          </p>
          <p>
            Isso não apaga código, branches ou PRs no GitHub, nem recursos na
            nuvem. Operações já iniciadas podem terminar.
          </p>
          <label>
            Digite o nome do projeto para confirmar:
            <input
              autoFocus
              autoComplete="off"
              value={confirmation}
              disabled={busy}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </label>
          {error && (
            <p className="consultant-error" role="alert">
              {error}
            </p>
          )}
          <div className="header-actions">
            <button
              type="button"
              className="secondary-action"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="primary-action delete-project-confirm"
              disabled={busy || confirmation !== project.name}
            >
              {busy ? "Excluindo…" : "Excluir projeto"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
