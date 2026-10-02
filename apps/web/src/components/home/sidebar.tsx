"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { LogOut, SquarePen, Trash2 } from "lucide-react";
import type { ProjectSummary } from "../../infrastructure/agent/api-client";
import { displayName, initials, signOut } from "../auth/auth-provider";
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
}>;

export function Sidebar({
  user,
  projects,
  error,
  onNew,
  onReload,
}: SidebarProps) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(
    null,
  );

  async function logout() {
    await signOut();
    router.replace("/login?modo=entrar");
  }

  return (
    <aside className={styles.sidebar} aria-label="Navegação">
      <Link href="/" className={styles.brand} aria-label="infrAI, início">
        <Logo />
      </Link>

      <button type="button" className={styles.newButton} onClick={onNew}>
        <SquarePen size={16} aria-hidden="true" />
        Nova recomendação
      </button>

      <nav className={styles.recents} aria-labelledby="recents-label">
        <span
          id="recents-label"
          className={`caps-label ${styles.recentsLabel}`}
        >
          Recentes
        </span>
        {error ? (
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
              <Link
                href={`/projetos/${project.id}`}
                className={styles.recent}
                title={project.name}
              >
                {project.name}
              </Link>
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
      </nav>

      <div className={styles.footer}>
        <span className={styles.avatar} aria-hidden="true">
          {initials(user)}
        </span>
        <div className={styles.who}>
          <div className={styles.name}>{displayName(user)}</div>
          <div className={styles.plan}>Plano gratuito</div>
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
          setDeleting(null);
          onReload();
        }}
      />
    </aside>
  );
}
