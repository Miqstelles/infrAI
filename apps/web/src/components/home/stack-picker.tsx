"use client";

import { useState } from "react";
import { AI_DECIDES, type StackChoice } from "../../lib/idea-draft";
import styles from "./workspace.module.css";

const LAYERS = [
  [
    "frontend",
    "Frontend",
    ["Next.js", "TanStack Router", "React Router", "Nuxt", "SvelteKit"],
  ],
  [
    "backend",
    "Backend",
    ["Hono", "Express", "Fastify", "Elysia", "API do Next", "Nenhum"],
  ],
  ["runtime", "Runtime", ["Node.js", "Bun", "Workers", "Nenhum"]],
  [
    "db",
    "Banco de dados",
    ["PostgreSQL", "MySQL", "SQLite", "MongoDB", "Nenhum"],
  ],
  ["orm", "ORM", ["Drizzle", "Prisma", "Nenhum"]],
  ["auth", "Autenticação", ["Better Auth", "Nenhuma"]],
] as const;

export function StackPicker({
  onContinue,
}: {
  onContinue: (line: string) => void;
}) {
  const [stack, setStack] = useState<StackChoice>({
    frontend: AI_DECIDES,
    backend: AI_DECIDES,
    runtime: AI_DECIDES,
    db: AI_DECIDES,
    orm: AI_DECIDES,
    auth: AI_DECIDES,
  });
  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        onContinue(
          LAYERS.map(
            ([id, label]) =>
              `${label}: ${stack[id] === AI_DECIDES ? "IA decide" : stack[id]}`,
          ).join("; "),
        );
      }}
    >
      <p>Escolha as tecnologias que já tem em mente. Eu defino as demais.</p>
      <div className={styles.layers}>
        {LAYERS.map(([id, label, options]) => (
          <label key={id}>
            {label}
            <select
              value={stack[id]}
              onChange={(event) =>
                setStack((current) => ({
                  ...current,
                  [id]: event.target.value,
                }))
              }
            >
              <option value={AI_DECIDES}>IA decide</option>
              {options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button className="btn btn-primary" type="submit">
        Analisar com esta stack
      </button>
    </form>
  );
}
