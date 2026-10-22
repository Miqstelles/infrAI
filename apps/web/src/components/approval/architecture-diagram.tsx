"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Box, Users, Minus, Plus, Scan, X } from "lucide-react";
import {
  buildDiagram,
  NODE_HEIGHT,
  NODE_WIDTH,
  type Proposal,
  type ChangeKind,
  type DiagramNode,
  type DiagramView,
} from "../../lib/proposal";
import styles from "./diagram.module.css";

type Props = {
  proposal: Proposal;
  fitOnLoad?: boolean;
  familyChanges: Record<string, ChangeKind>;
  itemChanges: Record<string, ChangeKind>;
  usersSpec: string;
};
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 1.6;

export const ArchitectureDiagram = memo(function ArchitectureDiagram({
  proposal,
  fitOnLoad = true,
  familyChanges,
  itemChanges,
  usersSpec,
}: Props) {
  const [view, setView] = useState<DiagramView>("overview");
  const [zoom, setZoom] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const zoomValue = useRef(1);
  const zoomAnchor = useRef<{
    clientX: number;
    clientY: number;
    x: number;
    y: number;
  } | null>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const markerId = useId().replaceAll(":", "");
  const changes = useMemo(
    () => ({ ...familyChanges, ...itemChanges }),
    [familyChanges, itemChanges],
  );
  const layout = useMemo(
    () => buildDiagram(proposal, changes, usersSpec, view),
    [proposal, changes, usersSpec, view],
  );
  const selected = layout.nodes.find((node) => node.id === selectedId) ?? null;
  const neighbours = new Set(
    layout.edges
      .filter((edge) => edge.from === selectedId || edge.to === selectedId)
      .flatMap((edge) => [edge.from, edge.to]),
  );
  const nodeNames = new Map(
    layout.nodes.map((node) => [
      node.id,
      `${node.service ? `${node.service} · ` : ""}${node.title}`,
    ]),
  );
  const canonical = (address: string) => {
    const base = address.replace(/\[0\]$/, "");
    return address !== base &&
      proposal.resources?.some(
        (resource) =>
          `${resource.type}.${resource.name}` === base &&
          resource.quantity === 1,
      )
      ? base
      : address;
  };
  const runtime =
    view === "overview"
      ? layout.edges
      : (proposal.connections ?? []).map((edge, index) => ({
          ...edge,
          from: canonical(edge.from),
          to: canonical(edge.to),
          id: `connection:${index}`,
        }));
  const incoming = runtime.filter((edge) => edge.to === selectedId);
  const outgoing = runtime.filter((edge) => edge.from === selectedId);
  function changeView(next: DiagramView, selected: string | null = null) {
    setSelectedId(selected);
    setView(next);
  }
  const zoomAt = useCallback(
    (value: number, clientX?: number, clientY?: number) => {
      const element = viewport.current;
      const drawing = canvas.current;
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
      if (!element || !drawing || next === zoomValue.current) return;

      const viewportRect = element.getBoundingClientRect();
      const canvasRect = drawing.getBoundingClientRect();
      const renderedZoom = canvasRect.width / drawing.offsetWidth;
      const anchorX = clientX ?? viewportRect.left + element.clientWidth / 2;
      const anchorY = clientY ?? viewportRect.top + element.clientHeight / 2;
      zoomAnchor.current = {
        clientX: anchorX,
        clientY: anchorY,
        x: (anchorX - canvasRect.left) / renderedZoom,
        y: (anchorY - canvasRect.top) / renderedZoom,
      };
      zoomValue.current = next;
      setZoom(next);
    },
    [],
  );
  useLayoutEffect(() => {
    const element = viewport.current;
    const drawing = canvas.current;
    const anchor = zoomAnchor.current;
    if (!element || !drawing || !anchor) return;
    const rect = drawing.getBoundingClientRect();
    element.scrollLeft += rect.left + anchor.x * zoom - anchor.clientX;
    element.scrollTop += rect.top + anchor.y * zoom - anchor.clientY;
    zoomAnchor.current = null;
  }, [zoom]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    function handleWheel(event: WheelEvent) {
      if (!element || event.deltaY === 0 || event.shiftKey) return;
      // Trackpad pinch is delivered as Ctrl+wheel. A non-passive listener
      // keeps the gesture inside the diagram instead of zooming the page.
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? element.clientHeight
            : 1;
      const sensitivity = event.ctrlKey ? 0.01 : 0.002;
      zoomAt(
        zoomValue.current * Math.exp(-event.deltaY * unit * sensitivity),
        event.clientX,
        event.clientY,
      );
    }
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [zoomAt]);
  function fit() {
    const element = viewport.current;
    if (!element) return;
    const next = Math.min(
      1,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (element.clientWidth - 32) / layout.width,
          (element.clientHeight - 32) / layout.height,
        ),
      ),
    );
    zoomAnchor.current = null;
    zoomValue.current = next;
    setZoom(next);
    element.scrollTo({ left: 0, top: 0 });
  }
  useLayoutEffect(() => {
    if (fitOnLoad) fit();
  }, [fitOnLoad, layout.width, layout.height, view]);

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (
      event.pointerType !== "mouse" ||
      event.button !== 0 ||
      (event.target as Element).closest("button")
    )
      return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  }
  function pan(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    event.currentTarget.scrollLeft =
      drag.current.left - (event.clientX - drag.current.x);
    event.currentTarget.scrollTop =
      drag.current.top - (event.clientY - drag.current.y);
  }
  function stopPan() {
    drag.current = null;
    setDragging(false);
  }
  const count = layout.hasPhysicalResources
    ? `${layout.totalResources} recursos Terraform`
    : `${layout.nodes.filter((node) => !node.neutral).length} serviços da proposta`;
  return (
    <div
      className={styles.diagram}
      onKeyDown={(event) => {
        if (event.key === "Escape") setSelectedId(null);
      }}
    >
      <div className={styles.toolbar}>
        <div
          className={styles.views}
          role="group"
          aria-label="Visão do diagrama"
        >
          <button
            type="button"
            aria-pressed={view === "overview"}
            onClick={() => changeView("overview")}
          >
            Visão geral
          </button>
          <button
            type="button"
            aria-pressed={view === "resources"}
            onClick={() => changeView("resources")}
          >
            Todos os recursos
          </button>
        </div>
        <div className={styles.zoom} role="group" aria-label="Zoom do diagrama">
          <button
            type="button"
            aria-label="Diminuir zoom"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => zoomAt(zoomValue.current - 0.15)}
          >
            <Minus size={15} />
          </button>
          <span aria-live="polite">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            aria-label="Aumentar zoom"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomAt(zoomValue.current + 0.15)}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            aria-label="Enquadrar diagrama"
            title="Enquadrar diagrama"
            onClick={fit}
          >
            <Scan size={16} />
          </button>
        </div>
      </div>
      <div className={styles.caption}>
        <span>
          {view === "overview"
            ? `${layout.nodes.filter((node) => !node.neutral).length} componentes principais · ${count} no total`
            : `${count} · cada instância é um nó`}
        </span>
        <span>
          {view === "overview"
            ? "Fluxo da aplicação, com réplicas agrupadas. Rede, permissões e auxiliares estão em Todos os recursos."
            : "Setas cheias são conexões declaradas; tracejadas são dependências de criação do Terraform."}
        </span>
        {(
          view === "overview" ? !layout.edges.length : !layout.hasExplicitFlow
        ) ? (
          <span className={styles.missingFlow}>
            As conexões do fluxo da aplicação não estão descritas nesta
            proposta. Os componentes estão disponíveis, mas o fluxo ainda
            precisa ser detalhado pela IA.
          </span>
        ) : null}
        {!layout.hasPhysicalResources ? (
          <span className={styles.missingFlow}>
            Esta proposta descreve serviços, sem detalhar as instâncias
            individuais.
          </span>
        ) : null}
        {layout.omittedEdges ? (
          <span>
            Há {layout.omittedEdges} ligações omitidas para manter a leitura.
            Selecione um recurso para ver suas dependências.
          </span>
        ) : null}
      </div>
      <div
        ref={viewport}
        className={styles.viewport}
        data-dragging={dragging || undefined}
        onPointerDown={startPan}
        onPointerMove={pan}
        onPointerUp={stopPan}
        onPointerCancel={stopPan}
      >
        <div
          className={styles.scaledCanvas}
          style={{ width: layout.width * zoom, height: layout.height * zoom }}
        >
          <div
            ref={canvas}
            className={styles.canvas}
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${zoom})`,
            }}
            role="group"
            aria-label="Diagrama interativo da arquitetura"
          >
            <svg
              className={styles.lines}
              width={layout.width}
              height={layout.height}
              aria-hidden="true"
            >
              <defs>
                <marker
                  id={`${markerId}-flow`}
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                >
                  <path d="M 0 0 L 8 4 L 0 8 Z" className={styles.arrowFlow} />
                </marker>
                <marker
                  id={`${markerId}-dependency`}
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                >
                  <path
                    d="M 1 1 L 7 4 L 1 7"
                    className={styles.arrowDependency}
                  />
                </marker>
              </defs>
              {layout.edges.map((edge) => {
                const active =
                  !selected ||
                  edge.from === selected.id ||
                  edge.to === selected.id;
                return (
                  <g
                    key={edge.id}
                    data-kind={edge.kind}
                    data-dim={!active || undefined}
                  >
                    <path
                      className={styles.edge}
                      d={edge.path}
                      markerEnd={`url(#${markerId}-${edge.kind === "dependency" ? "dependency" : "flow"})`}
                    />
                    {edge.kind !== "dependency" ? (
                      <g transform={`translate(${edge.labelX},${edge.labelY})`}>
                        <rect
                          className={styles.labelBg}
                          x={-Math.min(190, edge.label.length * 6.2 + 20) / 2}
                          y={-13}
                          width={Math.min(190, edge.label.length * 6.2 + 20)}
                          height="26"
                          rx="5"
                        />
                        <text
                          className={styles.edgeLabel}
                          textAnchor="middle"
                          dominantBaseline="central"
                        >
                          {edge.label.length > 29
                            ? `${edge.label.slice(0, 28)}…`
                            : edge.label}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </svg>
            {layout.nodes.map((node) => (
              <ResourceNode
                key={node.id}
                node={node}
                selected={node.id === selectedId}
                dimmed={
                  !!selected &&
                  !neighbours.has(node.id) &&
                  node.id !== selectedId
                }
                onSelect={() =>
                  setSelectedId((current) =>
                    current === node.id ? null : node.id,
                  )
                }
              />
            ))}
          </div>
        </div>
      </div>
      <div className={styles.legend}>
        <span>
          <i data-flow={view === "overview" || undefined} />{" "}
          {view === "overview"
            ? "Setas: fluxo declarado na proposta"
            : "Cheia: conexão declarada · tracejada: criação"}
        </span>
        <span>
          Role ou faça pinça no trackpad para dar zoom. Arraste o fundo para
          mover. Selecione um recurso para ver os detalhes.
        </span>
      </div>
      {selected ? (
        <section
          className={styles.details}
          aria-label={`Detalhes de ${selected.title}`}
        >
          <div className={styles.detailsHeading}>
            <div>
              <h3>
                {selected.service} · {selected.title}
              </h3>
              {selected.address ? <code>{selected.address}</code> : null}
            </div>
            <button
              type="button"
              className="icon-btn"
              aria-label="Fechar detalhes do recurso"
              onClick={() => setSelectedId(null)}
            >
              <X size={16} />
            </button>
          </div>
          <p>{selected.purpose || selected.spec}</p>
          {selected.addresses?.length ? (
            <details open>
              <summary>
                Instâncias representadas ({selected.addresses.length})
              </summary>
              <ul>
                {selected.addresses.map((address) => (
                  <li key={address}>
                    <button
                      type="button"
                      className={styles.resourceLink}
                      onClick={() => changeView("resources", address)}
                    >
                      {address} · ver recurso
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <div className={styles.connections}>
            <div>
              <h4>Conexões que chegam</h4>
              {incoming.length ? (
                <ul>
                  {incoming.map((edge) => (
                    <li key={edge.id}>
                      {nodeNames.get(edge.from) ?? edge.from}
                      {` — ${edge.label}`}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Nenhuma conexão informada nesta visão.</p>
              )}
            </div>
            <div>
              <h4>Conexões que saem</h4>
              {outgoing.length ? (
                <ul>
                  {outgoing.map((edge) => (
                    <li key={edge.id}>
                      {nodeNames.get(edge.to) ?? edge.to}
                      {` — ${edge.label}`}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Nenhuma conexão informada nesta visão.</p>
              )}
            </div>
          </div>
          {selected.dependsOn?.length ? (
            <details open>
              <summary>
                Dependências Terraform declaradas ({selected.dependsOn.length})
              </summary>
              <ul>
                {selected.dependsOn.map((address) => (
                  <li key={address}>
                    <code>{address}</code>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}
    </div>
  );
});

function ResourceNode({
  node,
  selected,
  dimmed,
  onSelect,
}: {
  node: DiagramNode;
  selected: boolean;
  dimmed: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.node}
      data-change={node.change}
      data-selected={selected || undefined}
      data-dim={dimmed || undefined}
      aria-pressed={selected}
      aria-label={`${node.service || ""} ${node.title}. ${node.addresses && node.addresses.length > 1 ? `${node.addresses.length} instâncias. ` : ""}${node.purpose || node.spec}. Ver detalhes.`}
      title={`${node.address || node.addresses?.join("\n") || node.title}\n${node.purpose || node.spec}`}
      style={{
        left: node.x,
        top: node.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      }}
      onClick={onSelect}
    >
      <span className={styles.icon}>
        {node.awsIcon ? (
          <img
            src={node.awsIcon}
            alt=""
            width="40"
            height="40"
            draggable={false}
          />
        ) : node.neutral ? (
          <Users size={25} aria-hidden="true" />
        ) : (
          <Box size={25} aria-hidden="true" />
        )}
      </span>
      <span className={styles.text}>
        <span className={styles.service}>{node.service || "Cliente"}</span>
        <span className={styles.title}>{node.title}</span>
        <span className={styles.spec}>{node.purpose || node.spec}</span>
      </span>
      {node.addresses && node.addresses.length > 1 ? (
        <span
          className={styles.quantity}
          aria-label={`${node.addresses.length} instâncias`}
        >
          ×{node.addresses.length}
        </span>
      ) : null}
      {node.change ? (
        <span className={styles.badge}>
          {node.change === "new" ? "novo" : "alterado"}
        </span>
      ) : null}
    </button>
  );
}
