"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Braces,
  CloudCog,
  Layers3,
  Plus,
  Sparkles,
} from "lucide-react";
import { AppShell } from "../components/app-shell";
import { DeleteProjectButton } from "../components/delete-project-button";
import { StatusLabel } from "../components/status-label";
import { useApiResource } from "../infrastructure/agent/use-api-resource";
import type { ProjectDetail } from "../infrastructure/agent/api-client";
import { formatCompactNumber, formatCurrency, formatDate } from "../lib/format";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  const { data, error, reload } = useApiResource<{
    projects: ProjectDetail[];
    catalogSize: number;
  }>("/projects");
  const projects = data?.projects ?? [];
  const catalogSize = data?.catalogSize ?? 0;

  const completedCount = projects.filter(
    (project) =>
      project.demandProfiles[0]?.recommendations[0]?.status === "CONCLUIDA",
  ).length;

  return (
    <AppShell>
      <div className="dashboard-page">
        <header className="page-topline">
          <div>
            <p className="eyebrow">Seu workspace / Visão geral</p>
            <h1>
              Da ideia ao código.
              <br />
              <em>Antes da nuvem.</em>
            </h1>
          </div>
          <Link className="primary-action" href="/projetos/novo">
            <Plus size={18} aria-hidden="true" />
            Nova geração
          </Link>
        </header>

        {error ? (
          <p className="consultant-error" role="alert">
            {error} <Link href="/login">Entrar na conta</Link>
          </p>
        ) : !data ? (
          <p role="status">Carregando seus projetos…</p>
        ) : null}

        <section className="dashboard-intro" aria-label="Resumo do workspace">
          <p>
            Comece do zero ou traga sua base. O infrAI transforma contexto em
            arquitetura, custo e <strong>uma proposta revisável.</strong> A
            entrega de Terraform está em desenvolvimento.
          </p>
          <dl className="inline-stats">
            <div>
              <dt>Projetos</dt>
              <dd>{projects.length}</dd>
            </div>
            <div>
              <dt>Decisões prontas</dt>
              <dd>{completedCount}</dd>
            </div>
            <div>
              <dt>Serviços no catálogo</dt>
              <dd>{catalogSize}</dd>
            </div>
          </dl>
        </section>

        <div className="dashboard-grid">
          <section
            className="projects-section"
            aria-labelledby="projects-title"
          >
            <div className="section-heading">
              <div>
                <span className="section-index">01</span>
                <h2 id="projects-title">Seus projetos</h2>
              </div>
              <span className="section-count">
                {String(projects.length).padStart(2, "0")}
              </span>
            </div>

            <div className="project-list">
              {data && !projects.length && (
                <p>
                  Seu workspace está vazio. Crie um projeto para conversar com o
                  consultor.
                </p>
              )}
              {projects.map((project, index) => {
                const profile = project.demandProfiles[0];
                const recommendation = profile?.recommendations[0];
                const lowestCost = recommendation?.alternatives.reduce<
                  number | null
                >((lowest, alternative) => {
                  if (alternative.estimatedMonthlyCost === null) return lowest;
                  const cost = Number(alternative.estimatedMonthlyCost);
                  return lowest === null || cost < lowest ? cost : lowest;
                }, null);

                return (
                  <div className="project-list-item" key={project.id}>
                    <Link
                      className="project-row"
                      href={`/projetos/${project.id}`}
                    >
                      <span className="project-number">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="project-identity">
                        <div className="project-icon" aria-hidden="true">
                          {index === 0 ? (
                            <CloudCog />
                          ) : index === 1 ? (
                            <Braces />
                          ) : (
                            <Layers3 />
                          )}
                        </div>
                        <div>
                          <h3>{project.name}</h3>
                          <p>
                            {profile?.productType ??
                              "Perfil ainda não preenchido"}
                          </p>
                        </div>
                      </div>
                      <div className="project-load">
                        <span>Escala estimada</span>
                        <strong>
                          {profile
                            ? formatCompactNumber(profile.estimatedUsers)
                            : "—"}
                          <small> usuários/mês</small>
                        </strong>
                      </div>
                      <div className="project-result">
                        {recommendation ? (
                          <StatusLabel status={recommendation.status} />
                        ) : null}
                        <strong>
                          {lowestCost === null || lowestCost === undefined
                            ? recommendation?.status === "CONCLUIDA"
                              ? "Custo não estimado"
                              : "—"
                            : `a partir de ${formatCurrency(lowestCost)}`}
                        </strong>
                      </div>
                      <ArrowUpRight
                        className="project-arrow"
                        size={22}
                        aria-hidden="true"
                      />
                    </Link>
                    <DeleteProjectButton project={project} onDeleted={reload} />
                  </div>
                );
              })}
            </div>
          </section>

          <aside className="decision-guide" id="como-funciona">
            <div className="guide-sticker">
              <Sparkles size={17} aria-hidden="true" />
              Não é uma caixa-preta
            </div>
            <p className="eyebrow">Como um artefato nasce</p>
            <h2>Da ideia ou do código até uma infraestrutura explicável.</h2>
            <ol>
              <li>
                <span>01</span>
                <div>
                  <strong>Você escolhe a origem</strong>
                  <p>Uma ideia sem código ou uma base que já existe.</p>
                </div>
              </li>
              <li>
                <span>02</span>
                <div>
                  <strong>O infrAI entende</strong>
                  <p>Produto, stack, dependências, carga e orçamento.</p>
                </div>
              </li>
              <li>
                <span>03</span>
                <div>
                  <strong>Você revisa a proposta</strong>
                  <p>
                    Confirme perfil e arquitetura. A geração de código é a
                    próxima etapa.
                  </p>
                </div>
              </li>
            </ol>
            <Link
              href={
                projects[0]
                  ? `/projetos/${projects[0].id}/consultor`
                  : "/projetos/novo"
              }
              className="text-link"
            >
              Abrir o consultor
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </aside>
        </div>

        <section
          className="catalog-strip"
          id="catalogo"
          aria-label="Catálogo disponível"
        >
          <span>Catálogo curado</span>
          <strong>AWS</strong>
          <i />
          <strong>Google Cloud</strong>
          <i />
          <strong>Microsoft Azure</strong>
          <small>
            Dados demonstrativos · atualizados em{" "}
            {formatDate(new Date("2026-09-01T12:00:00Z"))}
          </small>
        </section>
      </div>
    </AppShell>
  );
}
