"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import type { User } from "@supabase/supabase-js";
import { LogOut, SquarePen, Trash2, X } from "lucide-react";
import type { ProjectSummary } from "../../infrastructure/agent/api-client";
import {
  displayName,
  githubAvatarUrl,
  initials,
  signOut,
} from "../auth/auth-provider";
import { Logo } from "../brand/logo";
import { DeleteProjectDialog } from "../projects/delete-project-dialog";
import { ThemeToggle } from "../ui/theme-toggle";
import styles from "./sidebar.module.css";

type SidebarProps = Readonly<{
  user: User;
  projects: ProjectSummary[] | null;
  error: string;
  onNew: () => void;
  onReload: () => void;
  onSelect: (projectId: string) => void;
  activeProjectId: string | null;
  expanded: boolean;
  onClose: () => void;
}>;

export function Sidebar({
  user,
  projects,
  error,
  onNew,
  onReload,
  onSelect,
  activeProjectId,
  expanded,
  onClose,
}: SidebarProps) {
  const router = useRouter();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement;
    closeRef.current?.focus();
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [expanded, onClose]);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [failedAvatar, setFailedAvatar] = useState<string>();
  const avatarUrl = githubAvatarUrl(user);

  async function logout() {
    await signOut();
    router.replace("/login?modo=entrar");
  }

  return (
    <aside
      id="chat-history"
      className={styles.sidebar}
      data-open={expanded || undefined}
      aria-label="Histórico de conversas"
    >
      <button
        ref={closeRef}
        type="button"
        className={`icon-btn ${styles.closeHistory}`}
        aria-label="Fechar histórico"
        onClick={onClose}
      >
        <X size={20} />
      </button>
      <button
        type="button"
        onClick={onNew}
        className={styles.brand}
        aria-label="infrAI, início"
      >
        <Logo />
      </button>

      <button type="button" className={styles.newButton} onClick={onNew}>
        <SquarePen size={16} aria-hidden="true" />
        Nova conversa
      </button>

      <nav className={styles.recents} aria-labelledby="recents-label">
        <span
          id="recents-label"
          className={`caps-label ${styles.recentsLabel}`}
        >
          Recentes
        </span>
        {error && projects === null ? (
          <p className={styles.recentsEmpty}>
            Não foi possível carregar os projetos.{" "}
            <button type="button" className="text-link" onClick={onReload}>
              Tentar de novo
            </button>
          </p>
        ) : projects === null ? (
          <div className={styles.skeleton} aria-label="Carregando projetos">
            <span />
            <span />
            <span />
          </div>
        ) : projects.length === 0 ? (
          <p className={styles.recentsEmpty}>
            Suas recomendações aparecem aqui.
          </p>
        ) : (
          projects.map((project) => (
            <div key={project.id} className={styles.row}>
              <button
                type="button"
                onClick={() => onSelect(project.id)}
                aria-current={
                  activeProjectId === project.id ? "page" : undefined
                }
                className={styles.recent}
                title={project.name}
              >
                {project.name}
              </button>
              <button
                type="button"
                className={`icon-btn icon-btn-sm icon-btn-ghost ${styles.delete}`}
                aria-label={`Excluir ${project.name}`}
                title="Excluir projeto"
                onClick={() =>
                  setDeleting({ id: project.id, name: project.name })
                }
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))
        )}
        {error && projects !== null ? (
          <p className={styles.recentsEmpty} role="status">
            Não foi possível atualizar o histórico.{" "}
            <button type="button" className="text-link" onClick={onReload}>
              Tentar de novo
            </button>
          </p>
        ) : null}
      </nav>

      <div className={styles.footer}>
        <span className={styles.avatar} aria-hidden="true">
          {avatarUrl && avatarUrl !== failedAvatar ? (
            <Image
              key={avatarUrl}
              src={avatarUrl}
              width={32}
              height={32}
              alt=""
              unoptimized
              referrerPolicy="no-referrer"
              onError={() => setFailedAvatar(avatarUrl)}
            />
          ) : (
            initials(user)
          )}
        </span>
        <div className={styles.who}>
          <div className={styles.name}>{displayName(user)}</div>
        </div>
        <ThemeToggle size="sm" />
        <button
          type="button"
          className="icon-btn icon-btn-sm icon-btn-ghost"
          onClick={() => void logout()}
          title="Sair"
          aria-label="Sair da conta"
        >
          <LogOut size={16} aria-hidden="true" />
        </button>
      </div>

      <DeleteProjectDialog
        project={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          if (deleting?.id === activeProjectId) onNew();
          setDeleting(null);
          onReload();
        }}
      />
    </aside>
  );
}
