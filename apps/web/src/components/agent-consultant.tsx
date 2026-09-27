"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  LoaderCircle,
  MessageSquare,
  Send,
  ShieldCheck,
} from "lucide-react";
import {
  apiRequest,
  type AgentSession,
  type ProjectDetail,
} from "../infrastructure/agent/api-client";
import { useApiResource } from "../infrastructure/agent/use-api-resource";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";
import { formatCurrency } from "../lib/format";
import { TerraformDelivery } from "./terraform-delivery";

export function AgentConsultant({ projectId }: { projectId: string }) {
  const { data: project, error: projectError } = useApiResource<ProjectDetail>(
    `/projects/${projectId}`,
  );
  const [session, setSession] = useState<AgentSession | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [canCancel, setCanCancel] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const requestRef = useRef<{ message: string; requestId: string } | null>(
    null,
  );
  const endRef = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), [projectId]);

  useEffect(() => {
    const epoch = ++generation.current;
    setSession(null);
    setReady(false);
    setError("");
    if (!project) return;
    void (async () => {
      const status = await apiRequest<{ enabled: boolean }>("/agent/status");
      if (generation.current !== epoch) return;
      setReady(status.enabled);
      if (!status.enabled) {
        setError(
          "Consultor desabilitado. Configure AGENT_ENABLED e GLM_API_KEY na API.",
        );
        return;
      }
      const sessions = await apiRequest<Array<{ id: string }>>(
        `/agent/projects/${projectId}/sessions`,
      );
      if (sessions[0]) {
        const current = await apiRequest<AgentSession>(
          `/agent/sessions/${sessions[0].id}`,
        );
        if (generation.current === epoch) setSession(current);
      }
    })().catch((cause: unknown) => {
      if (generation.current === epoch)
        setError(
          cause instanceof Error
            ? cause.message
            : "Falha ao carregar a conversa.",
        );
    });
    return () => {
      generation.current++;
    };
  }, [project, projectId]);

  useEffect(() => {
    const auth = getSupabaseBrowserClient()?.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        activeRequest.current?.abort();
        generation.current++;
        setSession(null);
        setText("");
        requestRef.current = null;
      }
    });
    return () => {
      auth?.data.subscription.unsubscribe();
      generation.current++;
    };
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [session?.turns.length, busy]);

  async function send() {
    if (!text.trim() || inFlight.current || !ready) return;
    const epoch = generation.current;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const input =
      requestRef.current?.message === text.trim()
        ? requestRef.current
        : { message: text.trim(), requestId: crypto.randomUUID() };
    requestRef.current = input;
    const controller = new AbortController();
    activeRequest.current = controller;
    setCanCancel(true);
    try {
      let current = session;
      if (!current) {
        const created = await apiRequest<{ id: string }>(
          `/agent/projects/${projectId}/sessions`,
          { method: "POST", signal: controller.signal },
        );
        current = await apiRequest<AgentSession>(
          `/agent/sessions/${created.id}`,
          { signal: controller.signal },
        );
        if (generation.current !== epoch) return;
        setSession(current);
      }
      const next = await apiRequest<AgentSession>(
        `/agent/sessions/${current.id}/messages`,
        {
          method: "POST",
          body: JSON.stringify(input),
          signal: controller.signal,
        },
        null,
      );
      if (generation.current !== epoch) return;
      setSession(next);
      setText("");
      requestRef.current = null;
    } catch (cause) {
      if (controller.signal.aborted) requestRef.current = null;
      if (generation.current === epoch)
        setError(
          controller.signal.aborted
            ? "Consulta interrompida. Atualize a conversa para acompanhar o encerramento antes de enviar novamente."
            : cause instanceof Error
              ? cause.message
              : "Não foi possível enviar. Tente novamente: a mesma mensagem usa a mesma chave de execução.",
        );
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
      setCanCancel(false);
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function refresh() {
    if (!session || inFlight.current) return;
    const epoch = generation.current;
    try {
      const next = await apiRequest<AgentSession>(
        `/agent/sessions/${session.id}`,
      );
      if (generation.current === epoch) setSession(next);
    } catch (cause) {
      if (generation.current === epoch)
        setError(
          cause instanceof Error ? cause.message : "Falha ao atualizar.",
        );
    }
  }
  async function confirm() {
    if (!session?.draftId || inFlight.current) return;
    const epoch = generation.current;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/agent/sessions/${session.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ draftId: session.draftId }),
      });
      const next = await apiRequest<AgentSession>(
        `/agent/sessions/${session.id}`,
      );
      if (generation.current === epoch) setSession(next);
    } catch (cause) {
      if (generation.current === epoch)
        setError(
          cause instanceof Error
            ? cause.message
            : "Não foi possível confirmar.",
        );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const locked =
    !!session?.lockedUntil &&
    new Date(session.lockedUntil).getTime() > Date.now();
  const draft = session?.draft;
  return (
    <div className="consultant-page">
      <Link className="back-link" href="/">
        <ArrowLeft size={16} /> Projetos
      </Link>
      <header className="consultant-header">
        <p className="eyebrow">Consultor de infraestrutura · IA assistiva</p>
        <h1>
          Vamos entender
          <br />
          <em>o que sua ideia precisa.</em>
        </h1>
        <p>
          {project?.name ?? "Carregando projeto…"} · Sem deploy, sem execução de
          código.
        </p>
      </header>
      {(projectError || error) && (
        <p className="consultant-error" role="alert">
          {projectError || error} <Link href="/login">Entrar</Link> ·{" "}
          <Link href="/projetos/novo">Formulário guiado</Link>
        </p>
      )}
      {project?.origin === "EXISTING_CODEBASE" && (
        <TerraformDelivery
          projectId={projectId}
          recommendationId={session?.confirmedRecommendationId}
          hasDraft={!!session?.draft}
          onInspected={() =>
            setText(
              "Analise os arquivos inspecionados deste repositório, cite as evidências e proponha uma arquitetura AWS. Pergunte apenas o que não puder inferir do código.",
            )
          }
        />
      )}
      {project && (
        <div className="consultant-layout">
          <section
            className="consultant-chat"
            aria-label="Conversa com o consultor"
          >
            <div className="consultant-chat-heading">
              <MessageSquare size={18} />
              <strong>{project.name}</strong>
              <span>GLM</span>
            </div>
            <div
              className="consultant-messages"
              aria-live="polite"
              aria-relevant="additions text"
            >
              {!session?.turns.length && (
                <div className="consultant-empty">
                  <p className="eyebrow">Comece pelo problema</p>
                  <h2>Conte o que você quer construir.</h2>
                  <p>
                    Vamos esclarecer a demanda, consultar serviços e montar uma
                    proposta para você revisar.
                  </p>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() =>
                      setText(
                        "Analise o contexto deste projeto, pergunte o que falta e consulte o catálogo para propor uma arquitetura.",
                      )
                    }
                  >
                    Analisar o contexto do projeto <ArrowUpRight size={16} />
                  </button>
                </div>
              )}
              {session?.turns.map((turn) => (
                <article className="consultant-turn" key={turn.id}>
                  <div className="consultant-message" data-role="user">
                    <small>Você</small>
                    <p>{turn.userMessage}</p>
                  </div>
                  <div className="consultant-message" data-role="assistant">
                    <small>Consultor · conteúdo gerado por IA</small>
                    <p>
                      {turn.answer ??
                        "Este turno ainda está em processamento. Use Atualizar conversa para consultar o resultado."}
                    </p>
                    {!!turn.calls.length && (
                      <details>
                        <summary>
                          {turn.calls.length} ferramentas consultadas
                        </summary>
                        <ul>
                          {turn.calls.map((call, i) => (
                            <li key={`${turn.id}-${i}`}>
                              {call.name} · {call.durationMs} ms
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {turn.stopReason && turn.stopReason !== "final_answer" && (
                      <small>Motivo: {turn.stopReason}</small>
                    )}
                  </div>
                </article>
              ))}
              {busy && (
                <p className="consultant-working" role="status">
                  <LoaderCircle className="spin" size={16} /> Consultando e
                  validando. Você pode interromper a consulta quando quiser.
                </p>
              )}
              {canCancel && (
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => activeRequest.current?.abort()}
                >
                  Interromper consulta
                </button>
              )}
              <div ref={endRef} />
            </div>
            <form
              className="consultant-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <label htmlFor="consultant-message">Sua mensagem</label>
              {project.origin === "EXISTING_CODEBASE" &&
                !session?.confirmedRecommendationId && (
                  <button
                    type="button"
                    className="button-link"
                    disabled={busy || locked}
                    onClick={() =>
                      setText(
                        "Proponha uma arquitetura AWS para revisão usando o contexto e as evidências já disponíveis. Se faltarem preços no catálogo, use propor_arquitetura_sem_custo. Explicite o custo não estimado e mantenha integrações externas existentes nas premissas. Não gere PR nem provisione recursos.",
                      )
                    }
                  >
                    Preparar pedido de arquitetura sem cotação
                  </button>
                )}
              <textarea
                id="consultant-message"
                value={text}
                maxLength={4000}
                rows={3}
                onChange={(event) => setText(event.target.value)}
                placeholder="Que tipo de produto, stack, usuários e orçamento você tem em mente?"
                disabled={busy || session?.status === "CLOSED"}
              />
              <div>
                <small>
                  Não envie senhas, tokens, dados pessoais ou arquivos privados.
                </small>
                <button
                  className="primary-action"
                  type="submit"
                  disabled={
                    !ready ||
                    busy ||
                    locked ||
                    !text.trim() ||
                    session?.status === "CLOSED"
                  }
                >
                  Enviar <Send size={16} />
                </button>
              </div>
            </form>
            <div className="consultant-chat-actions">
              <button
                type="button"
                className="button-link"
                disabled={busy}
                onClick={() => void refresh()}
              >
                Atualizar conversa
              </button>
              <button
                type="button"
                className="button-link"
                disabled={busy || locked}
                onClick={() => {
                  setSession(null);
                  setText("");
                  requestRef.current = null;
                }}
              >
                Nova conversa
              </button>
              <Link href="/projetos/novo">Usar formulário</Link>
            </div>
          </section>
          <aside
            id="consultant-proposal"
            tabIndex={-1}
            className="consultant-proposal"
            aria-label="Proposta para revisão"
          >
            <p className="eyebrow">A decisão continua sua</p>
            <h2>Proposta revisável.</h2>
            {!draft ? (
              <p>
                Quando houver informações suficientes, a arquitetura aparecerá
                aqui, com cotação quando disponível. Nada será confirmado pela
                conversa.
              </p>
            ) : (
              <>
                <p>{draft.plan.summary}</p>
                {draft.plan.resources && (
                  <details open>
                    <summary>
                      Recursos Terraform para aprovação (
                      {draft.plan.resources.length})
                    </summary>
                    <ul>
                      {draft.plan.resources.map((resource) => (
                        <li key={`${resource.type}.${resource.name}`}>
                          <code>
                            {resource.type}.{resource.name}
                          </code>{" "}
                          × {resource.quantity}
                          <p>{resource.purpose}</p>
                          {!!resource.dependsOn.length && (
                            <small>
                              Depende de: {resource.dependsOn.join(", ")}
                            </small>
                          )}
                        </li>
                      ))}
                    </ul>
                    <p>
                      A IA deverá gerar exatamente esses recursos. Novos
                      recursos exigem outra proposta aprovada.
                    </p>
                  </details>
                )}
                <dl>
                  <div>
                    <dt>Stack</dt>
                    <dd>{draft.plan.stack.join(" + ")}</dd>
                  </div>
                  <div>
                    <dt>Usuários estimados</dt>
                    <dd>{draft.plan.estimatedUsers.toLocaleString("pt-BR")}</dd>
                  </div>
                  <div>
                    <dt>Orçamento</dt>
                    <dd>{formatCurrency(draft.plan.monthlyBudget)}/mês</dd>
                  </div>
                </dl>
                {draft.quote ? (
                  <>
                    <h3>
                      {formatCurrency(draft.quote.monthlyCost)}
                      <small> / mês estimado</small>
                    </h3>
                    <p>
                      Valores calculados pelo sistema · data-base{" "}
                      {draft.quote.asOf}
                    </p>
                    <ul>
                      {draft.quote.items.map((item) => (
                        <li key={item.priceId}>
                          <strong>{item.service}</strong>
                          <span>
                            {item.quantity} × {item.billingUnit} · {item.region}
                          </span>
                          <b>{formatCurrency(item.monthlyCost)}</b>
                          <p>{item.justification}</p>
                          <small>
                            Preço coletado em{" "}
                            {new Date(item.collectedAt).toLocaleDateString(
                              "pt-BR",
                            )}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <h3>Custo não estimado</h3>
                    <p className="consultant-caveat">
                      Você está aprovando apenas a arquitetura AWS. Não há
                      cotação nem garantia de adequação ao orçamento. Confira
                      custos antes de provisionar.
                    </p>
                    <ul>
                      {draft.plan.services?.map((item) => (
                        <li key={item.slug}>
                          <strong>{item.slug}</strong>
                          <span>{item.quantity} recurso(s) · AWS</span>
                          <p>{item.justification}</p>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <h4>Premissas</h4>
                <ul>
                  {draft.plan.assumptions.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
                {draft.quote && (
                  <p className="consultant-caveat">{draft.quote.limitations}</p>
                )}
                {draft.quote &&
                  Number(draft.quote.monthlyCost) >
                    draft.plan.monthlyBudget && (
                    <p role="status">
                      A proposta excede seu orçamento. Peça ajustes antes de
                      confirmar.
                    </p>
                  )}
                {session.confirmedRecommendationId ? (
                  <Link
                    className="primary-action"
                    href={`/projetos/${projectId}`}
                  >
                    <Check size={16} /> Ver recomendação salva
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="primary-action"
                    disabled={busy || locked}
                    onClick={() => void confirm()}
                  >
                    {draft.quote
                      ? "Confirmar perfil e arquitetura"
                      : "Aprovar arquitetura sem estimativa de custo"}{" "}
                    <Check size={16} />
                  </button>
                )}
              </>
            )}
            <div className="consultant-guarantee">
              <ShieldCheck size={18} />
              <span>
                O modelo propõe. Você revisa. O sistema valida antes de salvar.
              </span>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
