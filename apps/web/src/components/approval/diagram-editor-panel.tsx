"use client";

import { useId, useState } from "react";
import { ArrowRight, Search, Trash2, Plus } from "lucide-react";
import type {
  ArchitectureConnection,
  DiagramEdit,
  TerraformResource,
} from "../../infrastructure/agent/api-client";
import {
  DIAGRAM_SERVICES,
  replaceDiagramResource,
  resourceAddress,
  type DiagramService,
} from "../../lib/diagram-editor";
import { awsResourceIcon } from "../../lib/aws-resource-icons";
import styles from "./diagram.module.css";

const CONNECTION_KINDS: Record<ArchitectureConnection["kind"], string> = {
  request: "Requisição",
  event: "Evento",
  data: "Dados",
  dns: "DNS",
  security: "Segurança",
  observability: "Observabilidade",
};

export function DiagramEditorPanel({
  edit,
  onChange,
  selectedId,
  selectedConnection,
  onSelectConnection,
  onAddService,
  disabled,
}: {
  edit: DiagramEdit;
  onChange: (edit: DiagramEdit) => void;
  selectedId: string | null;
  selectedConnection: number | null;
  onSelectConnection: (index: number | null) => void;
  onAddService: (service: DiagramService) => void;
  disabled: boolean;
}) {
  const [section, setSection] = useState<"add" | "connections">("add");
  const [query, setQuery] = useState("");
  const prefix = useId();
  const resources = edit.resources ?? [];
  const resourceIndex = resources.findIndex(
    (value) => resourceAddress(value) === selectedId?.replace(/\[\d+\]$/, ""),
  );
  const resource = resources[resourceIndex];
  const connection =
    selectedConnection === null ? null : edit.connections[selectedConnection];
  const filtered = DIAGRAM_SERVICES.filter((service) =>
    `${service.label} ${service.description} ${service.type}`
      .toLocaleLowerCase("pt-BR")
      .includes(query.toLocaleLowerCase("pt-BR")),
  );
  function updateResource(update: Partial<TerraformResource>) {
    if (resource)
      onChange(
        replaceDiagramResource(edit, resourceIndex, { ...resource, ...update }),
      );
  }
  return (
    <aside className={styles.editorPanel} aria-label="Biblioteca de serviços">
      <div
        className={styles.editorTabs}
        role="group"
        aria-label="Biblioteca do diagrama"
      >
        <button
          type="button"
          aria-pressed={section === "add"}
          onClick={() => setSection("add")}
        >
          Adicionar serviços
        </button>
        <button
          type="button"
          aria-pressed={section === "connections"}
          onClick={() => setSection("connections")}
        >
          Conexões ({edit.connections.length})
        </button>
      </div>
      {connection ? (
        <fieldset
          disabled={disabled}
          className={`${styles.editorFields} ${styles.selectionProperties}`}
        >
          <legend>Conexão selecionada</legend>
          <p className={styles.connectionEndpoints}>
            {connection.from === "users"
              ? "Usuários"
              : connection.from.split(".").at(-1)}{" "}
            <ArrowRight size={13} />{" "}
            {connection.to === "users"
              ? "Usuários"
              : connection.to.split(".").at(-1)}
          </p>
          <label htmlFor={`${prefix}-label`}>Descrição</label>
          <input
            id={`${prefix}-label`}
            className="field-input"
            value={connection.label}
            maxLength={100}
            onChange={(event) =>
              onChange({
                ...edit,
                connections: edit.connections.map((value, index) =>
                  index === selectedConnection
                    ? { ...value, label: event.target.value }
                    : value,
                ),
              })
            }
          />
          <label htmlFor={`${prefix}-kind`}>Tipo</label>
          <select
            id={`${prefix}-kind`}
            className="field-input"
            value={connection.kind}
            onChange={(event) =>
              onChange({
                ...edit,
                connections: edit.connections.map((value, index) =>
                  index === selectedConnection
                    ? {
                        ...value,
                        kind: event.target
                          .value as ArchitectureConnection["kind"],
                      }
                    : value,
                ),
              })
            }
          >
            {Object.entries(CONNECTION_KINDS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onChange({
                ...edit,
                connections: edit.connections.filter(
                  (_, index) => index !== selectedConnection,
                ),
              });
              onSelectConnection(null);
            }}
          >
            <Trash2 size={14} />
            Excluir conexão
          </button>
        </fieldset>
      ) : resource ? (
        <details className={styles.selectionProperties}>
          <summary>
            Propriedades de {resource.name.replaceAll("_", " ")}
          </summary>
          <fieldset disabled={disabled} className={styles.editorFields}>
            <legend className="visually-hidden">Propriedades do bloco</legend>
            <label htmlFor={`${prefix}-purpose`}>Descrição</label>
            <textarea
              id={`${prefix}-purpose`}
              className="field-input"
              rows={2}
              value={resource.purpose}
              maxLength={500}
              onChange={(event) =>
                updateResource({ purpose: event.target.value })
              }
            />
            <label htmlFor={`${prefix}-quantity`}>Instâncias</label>
            <input
              id={`${prefix}-quantity`}
              className="field-input"
              type="number"
              min={1}
              max={20}
              value={resource.quantity}
              onChange={(event) =>
                updateResource({
                  quantity: Math.max(
                    1,
                    Math.min(20, Math.trunc(Number(event.target.value) || 1)),
                  ),
                })
              }
            />
            <details>
              <summary>Identificador avançado</summary>
              <label className="visually-hidden" htmlFor={`${prefix}-name`}>
                Identificador do recurso
              </label>
              <input
                id={`${prefix}-name`}
                className="field-input"
                value={resource.name}
                maxLength={64}
                onChange={(event) =>
                  updateResource({ name: event.target.value })
                }
              />
            </details>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={resources.length <= 1}
              onClick={() =>
                onChange(replaceDiagramResource(edit, resourceIndex, null))
              }
            >
              <Trash2 size={14} />
              Excluir bloco
            </button>
          </fieldset>
        </details>
      ) : null}
      {section === "add" ? (
        <>
          <label htmlFor={`${prefix}-search`} className={styles.paletteSearch}>
            <Search size={15} />
            <span className="visually-hidden">Buscar serviço</span>
            <input
              id={`${prefix}-search`}
              placeholder="Buscar serviço…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <p className={styles.fieldHelp}>
            Clique no ícone para adicionar ao diagrama.
          </p>
          <div className={styles.palette}>
            {filtered.map((service) => (
              <button
                type="button"
                key={service.type}
                disabled={disabled || resources.length >= 60}
                onClick={() => onAddService(service)}
                className={styles.paletteService}
                aria-label={`Adicionar ${service.label}`}
                title={service.description}
              >
                <img
                  src={awsResourceIcon(service.type) ?? undefined}
                  alt=""
                  width={36}
                  height={36}
                  draggable={false}
                />
                <span>{service.label}</span>
                <Plus size={12} className={styles.paletteAdd} />
              </button>
            ))}
          </div>
          {!filtered.length ? (
            <p className={styles.fieldHelp}>Nenhum serviço encontrado.</p>
          ) : null}
        </>
      ) : (
        <div className={styles.connectionList}>
          <p className={styles.fieldHelp}>
            Para conectar, clique no ponto de saída de um bloco e depois no
            destino.
          </p>
          {edit.connections.map((value, index) => (
            <button
              type="button"
              key={index}
              aria-pressed={selectedConnection === index}
              onClick={() => onSelectConnection(index)}
            >
              <span>
                {value.from === "users"
                  ? "Usuários"
                  : value.from.split(".").at(-1)}{" "}
                <ArrowRight size={12} />{" "}
                {value.to === "users" ? "Usuários" : value.to.split(".").at(-1)}
              </span>
              <small>{value.label}</small>
            </button>
          ))}
          {!edit.connections.length ? (
            <p className={styles.fieldHelp}>Ainda não há conexões.</p>
          ) : null}
        </div>
      )}
    </aside>
  );
}
