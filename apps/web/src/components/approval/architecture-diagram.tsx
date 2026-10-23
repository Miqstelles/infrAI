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
  type KeyboardEvent,
} from "react";
import {
  Box,
  Users,
  Minus,
  Plus,
  Scan,
  X,
  Pencil,
  Check,
  Undo2,
  LoaderCircle,
} from "lucide-react";
import {
  errorMessage,
  type DiagramEdit,
} from "../../infrastructure/agent/api-client";
import {
  diagramEditError,
  positionDiagram,
  newDiagramResource,
  resourceAddress,
  type DiagramService,
} from "../../lib/diagram-editor";
import { DiagramEditorPanel } from "./diagram-editor-panel";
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
  onSave?: ((edit: DiagramEdit) => Promise<void>) | undefined;
  onEditingChange?: ((editing: boolean) => void) | undefined;
  editDisabled?: boolean | undefined;
};
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 1.6;

export const ArchitectureDiagram = memo(function ArchitectureDiagram({
  proposal,
  fitOnLoad = true,
  familyChanges,
  itemChanges,
  usersSpec,
  onSave,
  onEditingChange,
  editDisabled = false,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [selectedConnection, setSelectedConnection] = useState<number | null>(
    null,
  );
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const connectionSource = useRef<string | null>(null);
  const [connectionPoint, setConnectionPoint] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [edit, setEdit] = useState<DiagramEdit>({
    connections: [],
    layout: {},
  });
  const nodeDrag = useRef<{
    id: string;
    clientX: number;
    clientY: number;
    x: number;
    y: number;
  } | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => {
    onEditingChange?.(editing);
  }, [editing, onEditingChange]);
  useEffect(() => () => onEditingChange?.(false), [onEditingChange]);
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
  const preview = useMemo(
    () =>
      editing
        ? {
            ...proposal,
            resources: edit.resources ?? [],
            connections: edit.connections,
            diagramLayout: edit.layout,
          }
        : proposal,
    [editing, edit, proposal],
  );
  const layout = useMemo(
    () =>
      positionDiagram(
        buildDiagram(preview, changes, usersSpec, view),
        preview.diagramLayout?.[view],
      ),
    [preview, changes, usersSpec, view],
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
      preview.resources?.some(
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
      : (preview.connections ?? []).map((edge, index) => ({
          ...edge,
          from: canonical(edge.from),
          to: canonical(edge.to),
          id: `connection:${index}`,
        }));
  const incoming = runtime.filter((edge) => edge.to === selectedId);
  const outgoing = runtime.filter((edge) => edge.from === selectedId);
  function changeView(next: DiagramView, selected: string | null = null) {
    cancelConnection();
    setSelectedConnection(null);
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
    if (fitOnLoad && !editing) fit();
  }, [fitOnLoad, layout.width, layout.height, view, editing]);

  function beginEditing() {
    setEdit({
      ...(proposal.resources?.length
        ? { resources: structuredClone(proposal.resources) }
        : {}),
      connections: structuredClone(proposal.connections ?? []),
      layout: {
        ...structuredClone(proposal.diagramLayout ?? {}),
        [view]: Object.fromEntries(
          layout.nodes.map((node) => [node.id, { x: node.x, y: node.y }]),
        ),
      },
    });
    setEditError("");
    setSavedNotice("");
    setSelectedId(null);
    setSelectedConnection(null);
    cancelConnection();
    zoomValue.current = Math.max(0.8, zoomValue.current);
    setZoom(zoomValue.current);
    setEditing(true);
  }
  function cancelConnection() {
    connectionSource.current = null;
    setConnectingFrom(null);
    setConnectionPoint(null);
  }
  function endpointFor(node: DiagramNode): string | null {
    if (node.id === "users") return "users";
    if (node.address) return node.address;
    if (node.addresses?.length === 1) return node.addresses[0]!;
    setEditError(
      node.addresses?.length
        ? "Escolha uma instância em Todos os recursos para conectar este bloco."
        : "Esta proposta antiga precisa ter os recursos detalhados para criar conexões.",
    );
    if (node.addresses?.length) setView("resources");
    return null;
  }
  function beginConnection(node: DiagramNode) {
    if (saving) return;
    const endpoint = endpointFor(node);
    if (!endpoint) return;
    setEditError("");
    connectionSource.current = endpoint;
    setConnectingFrom(endpoint);
    setSelectedId(null);
    setSelectedConnection(null);
    setConnectionPoint({
      x: node.x + NODE_WIDTH + 60,
      y: node.y + NODE_HEIGHT / 2,
    });
  }
  function finishConnection(node: DiagramNode) {
    const from = connectionSource.current;
    if (!from || saving) return;
    const to = endpointFor(node);
    if (!to) {
      cancelConnection();
      return;
    }
    if (from === to) return;
    if (
      edit.connections.some(
        (edge) =>
          canonical(edge.from) === from &&
          canonical(edge.to) === to &&
          edge.kind === "request",
      )
    ) {
      setEditError("Esses blocos já têm essa conexão.");
      cancelConnection();
      return;
    }
    if (edit.connections.length >= 200) {
      setEditError("Use até 200 conexões.");
      cancelConnection();
      return;
    }
    setEdit((current) => ({
      ...current,
      layout: {
        ...current.layout,
        [view]: {
          ...current.layout[view],
          ...Object.fromEntries(
            layout.nodes.map((value) => [value.id, { x: value.x, y: value.y }]),
          ),
        },
      },
      connections: [
        ...current.connections,
        { from, to, kind: "request", label: "Acesso" },
      ],
    }));
    setSelectedConnection(edit.connections.length);
    setEditError("");
    cancelConnection();
  }
  function addService(service: DiagramService) {
    if (saving || (edit.resources?.length ?? 0) >= 60) return;
    const resource = newDiagramResource(service, edit.resources ?? []);
    const id = resourceAddress(resource);
    const drawing = canvas.current?.getBoundingClientRect();
    const bounds = viewport.current?.getBoundingClientRect();
    let x = Math.max(
      32,
      drawing && bounds
        ? (bounds.left + bounds.width / 2 - drawing.left) / zoomValue.current -
            NODE_WIDTH / 2
        : 320,
    );
    let y = Math.max(
      32,
      drawing && bounds
        ? (bounds.top + 140 - drawing.top) / zoomValue.current
        : 180,
    );
    for (
      let attempt = 0;
      attempt < 100 &&
      layout.nodes.some(
        (node) =>
          Math.abs(node.x - x) < NODE_WIDTH + 24 &&
          Math.abs(node.y - y) < NODE_HEIGHT + 24,
      );
      attempt++
    ) {
      y += NODE_HEIGHT + 44;
      if (attempt % 4 === 3) {
        x += NODE_WIDTH + 44;
        y = 32;
      }
    }
    const resources = [...(edit.resources ?? []), resource];
    const targetView = buildDiagram(
      { ...preview, resources },
      {},
      usersSpec,
      view,
    ).nodes.some((node) => node.id === id)
      ? view
      : "resources";
    const currentPositions = Object.fromEntries(
      layout.nodes
        .filter((node) => node.id === "users" || node.id.startsWith("aws_"))
        .map((node) => [node.id, { x: node.x, y: node.y }]),
    );
    setEdit((current) => ({
      ...current,
      resources,
      layout: {
        ...current.layout,
        [view]: { ...current.layout[view], ...currentPositions },
        [targetView]: {
          ...(view === targetView
            ? currentPositions
            : current.layout[targetView]),
          [id]: { x: Math.min(10000, x), y: Math.min(10000, y) },
        },
      },
    }));
    setSelectedId(id);
    setSelectedConnection(null);
    setEditError("");
    cancelConnection();
    setView(targetView);
  }
  function changeEdit(next: DiagramEdit) {
    const index =
      edit.resources?.findIndex(
        (resource) =>
          resourceAddress(resource) === selectedId?.replace(/\[\d+\]$/, ""),
      ) ?? -1;
    if (index >= 0 && next.resources?.length === edit.resources?.length) {
      const resource = next.resources?.[index];
      if (resource)
        setSelectedId(
          `${resourceAddress(resource)}${view !== "overview" && resource.quantity > 1 ? (selectedId?.match(/\[\d+\]$/)?.[0] ?? "[0]") : ""}`,
        );
    }
    setEdit(next);
    setEditError("");
  }
  function selectEdge(from: string, to: string, kind: string) {
    const index = edit.connections.findIndex(
      (edge) =>
        canonical(edge.from) === from &&
        canonical(edge.to) === to &&
        edge.kind === kind,
    );
    if (index < 0) {
      changeView("resources");
      setEditError("Selecione a conexão na visão Todos os recursos.");
      return;
    }
    setSelectedConnection(index);
    setSelectedId(null);
  }
  async function save() {
    const invalid = diagramEditError(edit);
    if (invalid) {
      setEditError(invalid);
      return;
    }
    if (!onSave || saving) return;
    setSaving(true);
    setEditError("");
    try {
      await onSave(edit);
      setEditing(false);
      cancelConnection();
      setSavedNotice("Diagrama salvo.");
    } catch (cause) {
      setEditError(
        errorMessage(
          cause,
          "Não foi possível salvar. Suas alterações continuam no editor.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }
  function moveNode(id: string, x: number, y: number) {
    setEdit((current) => ({
      ...current,
      layout: {
        ...current.layout,
        [view]: {
          ...current.layout[view],
          [id]: {
            x: Math.max(0, Math.min(10000, x)),
            y: Math.max(0, Math.min(10000, y)),
          },
        },
      },
    }));
  }
  function startNodeDrag(
    event: PointerEvent<HTMLButtonElement>,
    node: DiagramNode,
  ) {
    if (!editing || saving || event.button !== 0 || connectionSource.current)
      return;
    event.stopPropagation();
    suppressClick.current = false;
    nodeDrag.current = {
      id: node.id,
      clientX: event.clientX,
      clientY: event.clientY,
      x: node.x,
      y: node.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedId(node.id);
  }
  function dragNode(event: PointerEvent<HTMLButtonElement>) {
    const start = nodeDrag.current;
    if (!start) return;
    event.stopPropagation();
    const dx = (event.clientX - start.clientX) / zoomValue.current;
    const dy = (event.clientY - start.clientY) / zoomValue.current;
    if (Math.abs(dx) + Math.abs(dy) < 3 && !suppressClick.current) return;
    suppressClick.current = true;
    moveNode(start.id, start.x + dx, start.y + dy);
  }
  function moveWithKeyboard(
    event: KeyboardEvent<HTMLButtonElement>,
    node: DiagramNode,
  ) {
    if (
      !editing ||
      saving ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 50 : 10;
    moveNode(
      node.id,
      node.x +
        (event.key === "ArrowLeft"
          ? -step
          : event.key === "ArrowRight"
            ? step
            : 0),
      node.y +
        (event.key === "ArrowUp"
          ? -step
          : event.key === "ArrowDown"
            ? step
            : 0),
    );
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (
      event.pointerType !== "mouse" ||
      event.button !== 0 ||
      (event.target as Element).closest("button, [role='button']")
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
        if (event.key === "Escape") {
          setSelectedId(null);
          setSelectedConnection(null);
          cancelConnection();
        }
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
        {onSave ? (
          <div className={styles.editActions}>
            {editing ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setEditError("");
                    setSelectedId(null);
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : (
                    <Check size={14} />
                  )}
                  Salvar diagrama
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={editDisabled}
                onClick={beginEditing}
              >
                <Pencil size={14} />
                Editar diagrama
              </button>
            )}
          </div>
        ) : null}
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
      {savedNotice && !editing ? (
        <p className={styles.editorNotice} role="status">
          {savedNotice}
        </p>
      ) : null}
      {editing ? (
        <div className={styles.editorNotice}>
          <span>
            {connectingFrom
              ? "Clique no bloco de destino para conectar. Esc cancela."
              : "Clique nos ícones para adicionar. Arraste os blocos e ligue os pontos de saída e entrada."}
          </span>
          <button
            type="button"
            className="text-link"
            disabled={saving}
            onClick={() =>
              setEdit((current) => ({
                ...current,
                layout: { ...current.layout, [view]: {} },
              }))
            }
          >
            <Undo2 size={13} />
            Reorganizar esta visão
          </button>
          {editError ? (
            <p className="notice notice-error" role="alert">
              {editError}
            </p>
          ) : null}
        </div>
      ) : null}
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
      <div className={styles.workspace} data-editing={editing || undefined}>
        <div
          ref={viewport}
          className={styles.viewport}
          data-dragging={dragging || undefined}
          onPointerDown={startPan}
          onPointerMove={(event) => {
            if (connectionSource.current && canvas.current) {
              const rect = canvas.current.getBoundingClientRect();
              setConnectionPoint({
                x: (event.clientX - rect.left) / zoomValue.current,
                y: (event.clientY - rect.top) / zoomValue.current,
              });
            } else pan(event);
          }}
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
                aria-label={editing ? "Conexões do diagrama" : undefined}
                aria-hidden={editing ? undefined : true}
                data-editing={editing || undefined}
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
                    <path
                      d="M 0 0 L 8 4 L 0 8 Z"
                      className={styles.arrowFlow}
                    />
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
                      {editing && edge.kind !== "dependency" ? (
                        <path
                          d={edge.path}
                          className={styles.edgeHit}
                          role="button"
                          tabIndex={0}
                          aria-label={`Editar conexão: ${edge.label}`}
                          onClick={() =>
                            selectEdge(edge.from, edge.to, edge.kind)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              selectEdge(edge.from, edge.to, edge.kind);
                            }
                          }}
                        />
                      ) : null}
                      <path
                        className={styles.edge}
                        d={edge.path}
                        markerEnd={`url(#${markerId}-${edge.kind === "dependency" ? "dependency" : "flow"})`}
                      />
                      {edge.kind !== "dependency" ? (
                        <g
                          transform={`translate(${edge.labelX},${edge.labelY})`}
                        >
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
                {editing && connectingFrom && connectionPoint
                  ? (() => {
                      const origin = layout.nodes.find(
                        (node) =>
                          node.id === connectingFrom ||
                          node.addresses?.includes(connectingFrom),
                      );
                      if (!origin) return null;
                      const x = origin.x + NODE_WIDTH;
                      const y = origin.y + NODE_HEIGHT / 2;
                      const mid = (x + connectionPoint.x) / 2;
                      return (
                        <path
                          className={styles.connectPreview}
                          d={`M ${x} ${y} C ${mid} ${y}, ${mid} ${connectionPoint.y}, ${connectionPoint.x} ${connectionPoint.y}`}
                        />
                      );
                    })()
                  : null}
              </svg>
              {layout.nodes.map((node) => (
                <ResourceNode
                  key={node.id}
                  node={node}
                  selected={node.id === selectedId}
                  dimmed={
                    !editing &&
                    !!selected &&
                    !neighbours.has(node.id) &&
                    node.id !== selectedId
                  }
                  onSelect={() =>
                    suppressClick.current
                      ? (suppressClick.current = false)
                      : connectionSource.current
                        ? finishConnection(node)
                        : (setSelectedConnection(null),
                          setSelectedId((current) =>
                            current === node.id ? null : node.id,
                          ))
                  }
                  editing={editing && !saving}
                  onPointerDown={(event) => startNodeDrag(event, node)}
                  onPointerMove={dragNode}
                  onPointerUp={() => {
                    nodeDrag.current = null;
                  }}
                  onPointerCancel={() => {
                    nodeDrag.current = null;
                  }}
                  onKeyDown={(event) => moveWithKeyboard(event, node)}
                  connecting={connectingFrom !== null}
                  onConnectStart={() => beginConnection(node)}
                  onConnectEnd={() => finishConnection(node)}
                />
              ))}
            </div>
          </div>
        </div>
        {editing ? (
          <DiagramEditorPanel
            edit={edit}
            onChange={changeEdit}
            selectedId={selectedId}
            selectedConnection={selectedConnection}
            onSelectConnection={(index) => {
              setSelectedConnection(index);
              setSelectedId(null);
            }}
            onAddService={addService}
            disabled={saving}
          />
        ) : null}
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
      {selected && !editing ? (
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
  editing,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onKeyDown,
  connecting,
  onConnectStart,
  onConnectEnd,
}: {
  node: DiagramNode;
  selected: boolean;
  dimmed: boolean;
  onSelect: () => void;
  editing: boolean;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  connecting: boolean;
  onConnectStart: () => void;
  onConnectEnd: () => void;
}) {
  return (
    <div
      className={styles.nodeContainer}
      style={{
        left: node.x,
        top: node.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      }}
    >
      <button
        type="button"
        className={styles.node}
        data-change={node.change}
        data-selected={selected || undefined}
        data-dim={dimmed || undefined}
        data-editing={editing || undefined}
        aria-pressed={selected}
        aria-label={`${node.service || ""} ${node.title}. ${node.addresses && node.addresses.length > 1 ? `${node.addresses.length} instâncias. ` : ""}${node.purpose || node.spec}. ${editing ? "Arraste para mover ou use as setas do teclado." : "Ver detalhes."}`}
        title={`${node.address || node.addresses?.join("\n") || node.title}\n${node.purpose || node.spec}`}
        style={{
          left: 0,
          top: 0,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        }}
        onClick={onSelect}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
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
      {editing ? (
        <>
          <button
            type="button"
            className={styles.port}
            data-side="in"
            data-connecting={connecting || undefined}
            aria-label={`Conectar em ${node.title}`}
            title="Entrada"
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => {
              event.stopPropagation();
              onConnectEnd();
            }}
            onClick={onConnectEnd}
          />
          <button
            type="button"
            className={styles.port}
            data-side="out"
            aria-label={`Conectar a partir de ${node.title}`}
            title="Saída: clique e escolha o destino"
            onPointerDown={(event) => {
              event.stopPropagation();
              onConnectStart();
            }}
            onClick={onConnectStart}
          />
        </>
      ) : null}
    </div>
  );
}
