import type { ReactNode } from "react";
import Link from "next/link";
import {
  BookOpenText,
  Boxes,
  Database,
  FolderKanban,
  Plus,
} from "lucide-react";

type AppShellProps = {
  children: ReactNode;
  active?: "projects" | "catalog" | "guide";
};

const navigation = [
  { label: "Projetos", href: "/", icon: FolderKanban, id: "projects" },
  { label: "Catálogo", href: "/#catalogo", icon: Boxes, id: "catalog" },
  { label: "Como funciona", href: "/#como-funciona", icon: BookOpenText, id: "guide" },
] as const;

export function AppShell({ children, active = "projects" }: AppShellProps) {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Ir para o conteúdo
      </a>

      <aside className="sidebar" aria-label="Navegação principal">
        <Link className="brand" href="/" aria-label="infrAI, página inicial">
          <span className="brand-mark" aria-hidden="true">
            iA
          </span>
          <span>
            <strong>infrAI</strong>
            <small>infraestrutura que vira código</small>
          </span>
        </Link>

        <nav className="sidebar-nav">
          <p className="nav-caption">Workspace</p>
          {navigation.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <Link
                key={item.id}
                className="nav-link"
                data-active={isActive || undefined}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
              >
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-spacer" />

        <Link className="sidebar-create" href="/projetos/novo">
          <Plus size={18} aria-hidden="true" />
          Nova geração
        </Link>

        <div className="environment-note">
          <Database size={17} aria-hidden="true" />
          <span>
            <strong>Ambiente local</strong>
            <small>PostgreSQL conectado</small>
          </span>
          <i aria-label="conectado" />
        </div>

        <div className="profile-chip">
          <span className="profile-avatar" aria-hidden="true">
            AD
          </span>
          <span>
            <strong>Ana Desenvolvedora</strong>
            <small>ana@infrai.local</small>
          </span>
        </div>
      </aside>

      <header className="mobile-header">
        <Link className="mobile-brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            iA
          </span>
          <strong>infrAI</strong>
        </Link>
        <Link className="icon-link" href="/projetos/novo" aria-label="Iniciar geração">
          <Plus size={20} />
        </Link>
      </header>

      <main id="main-content" className="main-content">
        {children}
      </main>
    </div>
  );
}
