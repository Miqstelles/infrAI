"use client";

import { useId } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, LockKeyhole, Search } from "lucide-react";
import type { GitHubRepository } from "../infrastructure/github/github-api-client";

export function RepositoryCombobox({
  repositories,
  value,
  onChange,
  loading,
}: {
  repositories: GitHubRepository[];
  value: string;
  onChange: (id: string) => void;
  loading: boolean;
}) {
  const id = useId();
  return (
    <Combobox.Root
      items={repositories}
      value={repositories.find((repository) => repository.id === value) ?? null}
      onValueChange={(repository) => onChange(repository?.id ?? "")}
      itemToStringLabel={(repository) => repository.fullName}
      isItemEqualToValue={(a, b) => a.id === b.id}
      disabled={loading || repositories.length === 0}
    >
      <div className="repository-combobox">
        <label htmlFor={id}>Repositório</label>
        <Combobox.InputGroup className="repository-combobox-input-group">
          <Search size={16} aria-hidden="true" />
          <Combobox.Input
            id={id}
            placeholder={loading ? "Carregando…" : "Pesquisar repositório…"}
          />
          <Combobox.Trigger aria-label="Mostrar repositórios">
            <ChevronDown size={16} />
          </Combobox.Trigger>
        </Combobox.InputGroup>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner
          sideOffset={6}
          className="repository-combobox-positioner"
        >
          <Combobox.Popup className="repository-combobox-popup">
            <Combobox.Empty className="repository-combobox-empty">
              Nenhum repositório encontrado.
            </Combobox.Empty>
            <Combobox.List className="repository-combobox-list">
              {(repository: GitHubRepository) => (
                <Combobox.Item
                  key={repository.id}
                  value={repository}
                  className="repository-combobox-item"
                >
                  <span className="repository-combobox-check">
                    <Combobox.ItemIndicator>
                      <Check size={16} />
                    </Combobox.ItemIndicator>
                  </span>
                  <span className="repository-combobox-name">
                    {repository.fullName}
                  </span>
                  {repository.private ? (
                    <span className="repository-combobox-private">
                      <LockKeyhole size={12} /> Privado
                    </span>
                  ) : null}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
