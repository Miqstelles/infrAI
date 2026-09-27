"use client";

import Link from "next/link";
import { use } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Cloud,
  Cpu,
  Database,
  ExternalLink,
  Gauge,
  HardDrive,
  LoaderCircle,
  RefreshCcw,
  Share2,
  Sparkles,
} from "lucide-react";
import { AppShell } from "../../../components/app-shell";
import { DeleteProjectButton } from "../../../components/delete-project-button";
import { StatusLabel } from "../../../components/status-label";
import { useApiResource } from "../../../infrastructure/agent/use-api-resource";
import type { ProjectDetail } from "../../../infrastructure/agent/api-client";
import {
  formatCompactNumber,
  formatCurrency,
  formatDate,
} from "../../../lib/format";

export const dynamic = "force-dynamic";

type ProjectPageProps = {
  params: Promise<{ id: string }>;
};

function serviceIcon(category: string) {
  if (category === "BANCO_DE_DADOS") return Database;
  if (category === "ARMAZENAMENTO") return HardDrive;
  if (category === "OBSERVABILIDADE") return Gauge;
  return Cpu;
}

export default function ProjectPage({ params }: ProjectPageProps) {
  const { id } = use(params);
  const { data: project, error } = useApiResource<ProjectDetail>(
    `/projects/${id}`,
  );
  if (!project)
    return (
      <AppShell>
        <div className="consultant-page">
          <p role={error ? "alert" : "status"}>
            {error || "Carregando projeto…"}
          </p>
          <Link href="/login">Entrar</Link> · <Link href="/">Voltar</Link>
        </div>
      </AppShell>
    );

  const profile = project.demandProfiles[0];
  const recommendation = profile?.recommendations[0];
  if (!profile || !recommendation)
    return (
      <AppShell>
        <div className="consultant-page">
          <p className="eyebrow">Contexto recebido</p>
          <h1>{project.name}</h1>
          <p>{project.description}</p>
          <div className="header-actions">
            <Link className="primary-action" href={`/projetos/${id}/consultor`}>
              Conversar com o consultor <Sparkles size={18} />
            </Link>
            <DeleteProjectButton project={project} />
          </div>
        </div>
      </AppShell>
    );

  const assumptions = Array.isArray(recommendation.assumptions)
    ? recommendation.assumptions.filter(
        (item): item is string => typeof item === "string",
      )
    : [];

  return (
    <AppShell>
      <div className="recommendation-page">
        <nav className="breadcrumb" aria-label="Navegação estrutural">
          <Link href="/">
            <ArrowLeft size={16} aria-hidden="true" />
            Projetos
          </Link>
          <ChevronRight size={14} aria-hidden="true" />
          <span>{project.name}</span>
        </nav>

        <header className="recommendation-header">
          <div>
            <div className="recommendation-meta">
              <StatusLabel status={recommendation.status} />
              <span>
                Versão {String(recommendation.version).padStart(2, "0")}
              </span>
              <span>{formatDate(recommendation.createdAt)}</span>
            </div>
            <p className="eyebrow">Recomendação de infraestrutura</p>
            <h1>{project.name}</h1>
            <p className="project-description">{project.description}</p>
          </div>
          <div className="header-actions">
            <DeleteProjectButton project={project} />
            <Link
              className="secondary-action"
              href={`/projetos/${id}/consultor`}
            >
              Abrir consultor <Sparkles size={17} />
            </Link>
            <button className="secondary-action" type="button">
              <Share2 size={17} aria-hidden="true" />
              Compartilhar
            </button>
            <Link className="primary-action" href="/projetos/novo">
              Nova análise
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </header>

        <section className="analysis-track" aria-label="Etapas da recomendação">
          <div data-complete="true">
            <span>
              <Check size={14} />
            </span>
            <p>
              <strong>Contexto recebido</strong>
              <small>Perfil imutável salvo</small>
            </p>
          </div>
          <i />
          <div
            data-complete={recommendation.status !== "PENDENTE" || undefined}
          >
            <span>
              {recommendation.status === "PROCESSANDO" ? (
                <LoaderCircle className="spin" size={14} />
              ) : (
                <Check size={14} />
              )}
            </span>
            <p>
              <strong>Análise do catálogo</strong>
              <small>Serviços e preços elegíveis</small>
            </p>
          </div>
          <i />
          <div
            data-complete={recommendation.status === "CONCLUIDA" || undefined}
          >
            <span>
              {recommendation.status === "CONCLUIDA" ? (
                <Check size={14} />
              ) : (
                "3"
              )}
            </span>
            <p>
              <strong>Decisão comparável</strong>
              <small>Alternativas justificadas</small>
            </p>
          </div>
        </section>

        {recommendation.status === "CONCLUIDA" ? (
          <CompletedRecommendation
            recommendation={recommendation}
            profile={profile}
            assumptions={assumptions}
          />
        ) : (
          <RecommendationState
            status={recommendation.status}
            attempt={recommendation.attempts[0]}
            profile={profile}
          />
        )}
      </div>
    </AppShell>
  );
}

function CompletedRecommendation({
  recommendation,
  profile,
  assumptions,
}: {
  recommendation: {
    summary: string | null;
    alternatives: Array<{
      id: string;
      name: string;
      description: string;
      estimatedMonthlyCost: { toString(): string } | null;
      architectureSpec?: {
        provider: "aws";
        services: Array<{
          slug: string;
          quantity: number;
          justification: string;
        }>;
      } | null;
      currency: string;
      items: Array<{
        id: string;
        justification: string;
        estimatedMonthlyCost: { toString(): string };
        configuration: unknown;
        cloudService: {
          name: string;
          category: string;
          provider: { name: string; slug: string };
        };
      }>;
    }>;
  };
  profile: {
    productType: string;
    estimatedUsers: number;
    monthlyBudget: { toString(): string };
    stack: unknown;
  };
  assumptions: string[];
}) {
  const lowestCost = Math.min(
    ...recommendation.alternatives
      .filter((alternative) => alternative.estimatedMonthlyCost !== null)
      .map((alternative) =>
        Number(alternative.estimatedMonthlyCost!.toString()),
      ),
  );
  const budget = Number(profile.monthlyBudget.toString());
  const stack = Array.isArray(profile.stack)
    ? profile.stack.filter((item): item is string => typeof item === "string")
    : [];

  return (
    <>
      <section className="recommendation-summary">
        <div className="summary-mark" aria-hidden="true">
          <Sparkles size={21} />
        </div>
        <div>
          <p className="eyebrow">Leitura rápida</p>
          <h2>{recommendation.summary}</h2>
        </div>
        <dl>
          <div>
            <dt>Produto</dt>
            <dd>{profile.productType}</dd>
          </div>
          <div>
            <dt>Escala</dt>
            <dd>{formatCompactNumber(profile.estimatedUsers)} usuários/mês</dd>
          </div>
          <div>
            <dt>Orçamento</dt>
            <dd>{formatCurrency(budget)}/mês</dd>
          </div>
          <div>
            <dt>Stack</dt>
            <dd>{stack.slice(0, 2).join(" + ")}</dd>
          </div>
        </dl>
      </section>

      <section
        className="comparison-section"
        aria-labelledby="comparison-title"
      >
        <div className="section-heading comparison-heading">
          <div>
            <span className="section-index">02</span>
            <h2 id="comparison-title">Compare os caminhos</h2>
          </div>
          <p>Mesmos critérios, decisões diferentes.</p>
        </div>

        <div className="alternatives-grid">
          {recommendation.alternatives.map((alternative, index) => {
            const cost =
              alternative.estimatedMonthlyCost === null
                ? null
                : Number(alternative.estimatedMonthlyCost.toString());
            const isRecommended = cost !== null && cost === lowestCost;
            const budgetUsage =
              cost === null
                ? null
                : budget > 0
                  ? Math.min(100, Math.round((cost / budget) * 100))
                  : cost > 0
                    ? 100
                    : 0;

            return (
              <article
                className="alternative-panel"
                data-recommended={isRecommended || undefined}
                key={alternative.id}
              >
                <header>
                  <div className="alternative-provider">
                    <span aria-hidden="true">
                      <Cloud size={20} />
                    </span>
                    <div>
                      <small>
                        Alternativa {String(index + 1).padStart(2, "0")}
                      </small>
                      <h3>{alternative.name}</h3>
                    </div>
                  </div>
                  {isRecommended ? (
                    <span className="recommended-tag">
                      Melhor encaixe agora
                    </span>
                  ) : null}
                  <p>{alternative.description}</p>
                </header>

                <div className="alternative-cost">
                  <span>Custo estimado</span>
                  <strong>
                    {cost === null
                      ? "Custo não estimado"
                      : formatCurrency(cost)}
                    {cost !== null && <small>/mês</small>}
                  </strong>
                  {budgetUsage !== null ? (
                    <>
                      <div
                        className="budget-track"
                        aria-label={`${budgetUsage}% do orçamento informado`}
                      >
                        <i style={{ width: `${budgetUsage}%` }} />
                      </div>
                      <small>{budgetUsage}% do orçamento informado</small>
                    </>
                  ) : (
                    <small>
                      Arquitetura aprovada sem cotação. Verifique os custos
                      antes de provisionar.
                    </small>
                  )}
                </div>

                <div className="service-stack">
                  <p className="eyebrow">Composição</p>
                  {alternative.architectureSpec?.services.map((item) => (
                    <div className="service-row" key={item.slug}>
                      <span className="service-icon">
                        <Cloud size={17} aria-hidden="true" />
                      </span>
                      <div>
                        <strong>{item.slug}</strong>
                        <small>{item.justification}</small>
                      </div>
                      <b>{item.quantity} recurso(s)</b>
                    </div>
                  ))}
                  {alternative.items.map((item) => {
                    const Icon = serviceIcon(item.cloudService.category);
                    return (
                      <div className="service-row" key={item.id}>
                        <span className="service-icon">
                          <Icon size={17} aria-hidden="true" />
                        </span>
                        <div>
                          <strong>{item.cloudService.name}</strong>
                          <small>{item.justification}</small>
                        </div>
                        <b>{formatCurrency(item.estimatedMonthlyCost)}</b>
                      </div>
                    );
                  })}
                </div>

                <footer>
                  <span>
                    <Check size={15} />{" "}
                    {cost === null
                      ? "Orçamento ainda não validado"
                      : cost <= budget
                        ? "Dentro do orçamento"
                        : "Acima do orçamento informado"}
                  </span>
                  <button type="button">
                    Ver detalhes técnicos <ExternalLink size={14} />
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      </section>

      <section className="assumptions-section">
        <div>
          <span className="section-index">03</span>
          <h2>O que sustenta esta recomendação</h2>
          <p>Premissas deixam claro até onde esta decisão continua válida.</p>
        </div>
        <ol>
          {assumptions.map((assumption, index) => (
            <li key={assumption}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              {assumption}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function RecommendationState({
  status,
  attempt,
  profile,
}: {
  status: "PENDENTE" | "PROCESSANDO" | "FALHOU";
  attempt:
    | {
        sanitizedError: unknown;
        startedAt: Date | string;
      }
    | undefined;
  profile: { estimatedUsers: number; monthlyBudget: { toString(): string } };
}) {
  const failed = status === "FALHOU";
  return (
    <section className="state-stage" data-failed={failed || undefined}>
      <div className="state-visual" aria-hidden="true">
        <span>
          {failed ? (
            <AlertTriangle size={34} />
          ) : (
            <LoaderCircle className="spin" size={34} />
          )}
        </span>
        <i />
        <i />
        <i />
      </div>
      <div>
        <p className="eyebrow">
          {failed ? "Análise interrompida" : "Trabalho em andamento"}
        </p>
        <h2>
          {failed
            ? "O contexto está salvo. Só precisamos tentar de novo."
            : "Estamos cruzando demanda, catálogo e custo."}
        </h2>
        <p>
          {failed
            ? "Nenhuma recomendação parcial foi apresentada como válida. Você pode repetir a análise sem preencher o perfil novamente."
            : "Essa etapa valida serviços, preços e restrições antes de montar alternativas comparáveis."}
        </p>
        <div className="state-facts">
          <span>
            <Clock3 size={16} /> Iniciada{" "}
            {attempt ? formatDate(attempt.startedAt) : "agora"}
          </span>
          <span>
            <CircleDollarSign size={16} /> Orçamento{" "}
            {formatCurrency(profile.monthlyBudget)}
          </span>
          <span>
            <Gauge size={16} /> {formatCompactNumber(profile.estimatedUsers)}{" "}
            usuários/mês
          </span>
        </div>
        {failed ? (
          <button className="primary-action" type="button">
            <RefreshCcw size={17} /> Tentar novamente
          </button>
        ) : null}
      </div>
    </section>
  );
}
