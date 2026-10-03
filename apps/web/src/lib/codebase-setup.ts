import type { ScaffoldStack } from "../infrastructure/codebase/codebase-client";

// Only the final structured trailer written by IdeaFlow identifies this mode.
// A product description mentioning these words is not a request for automation.
export function isAiGuidedCodebase(description: string): boolean {
  return /(?:^|\n)\s*Stack:\s*todas as camadas:\s*IA decide\.\s*$/i.test(
    description,
  );
}

export function codebaseRepositoryName(
  name: string,
  projectId: string,
): string {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 100) || `projeto-${projectId.slice(0, 8)}`
  );
}

export const DEFAULT_CODEBASE_STACK: ScaffoldStack = {
  frontend: "next",
  backend: "hono",
  runtime: "node",
  database: "postgres",
  orm: "prisma",
  auth: "better-auth",
};

export const CODEBASE_STACK_CHOICES = {
  frontend: {
    label: "Frontend",
    items: [
      ["next", "Next.js"],
      ["tanstack-router", "TanStack Router"],
      ["react-router", "React Router"],
      ["nuxt", "Nuxt"],
      ["svelte", "SvelteKit"],
      ["none", "Sem frontend"],
    ],
  },
  backend: {
    label: "Backend",
    items: [
      ["hono", "Hono"],
      ["express", "Express"],
      ["fastify", "Fastify"],
      ["elysia", "Elysia"],
      ["self", "API do Next"],
      ["none", "Sem backend"],
    ],
  },
  runtime: {
    label: "Runtime",
    items: [
      ["node", "Node.js"],
      ["bun", "Bun"],
      ["workers", "Workers"],
      ["none", "Sem runtime separado"],
    ],
  },
  database: {
    label: "Banco de dados",
    items: [
      ["postgres", "PostgreSQL"],
      ["mysql", "MySQL"],
      ["sqlite", "SQLite"],
      ["mongodb", "MongoDB"],
      ["none", "Sem banco de dados"],
    ],
  },
  orm: {
    label: "ORM",
    items: [
      ["drizzle", "Drizzle"],
      ["prisma", "Prisma"],
      ["none", "Sem ORM"],
    ],
  },
  auth: {
    label: "Autenticação",
    items: [
      ["better-auth", "Better Auth"],
      ["none", "Nenhuma"],
    ],
  },
} as const;

export function codebaseStackFromDescription(
  description: string,
  approvedStack?: ScaffoldStack,
): ScaffoldStack {
  if (approvedStack) return { ...approvedStack };
  const stack = { ...DEFAULT_CODEBASE_STACK };
  const trailer = description.match(/(?:^|\n)\s*Stack:\s*(.+)\.\s*$/)?.[1];
  if (!trailer) return stack;
  for (const key of Object.keys(
    CODEBASE_STACK_CHOICES,
  ) as (keyof ScaffoldStack)[]) {
    const choice = CODEBASE_STACK_CHOICES[key];
    const label = trailer
      .match(new RegExp(`(?:^|;\\s*)${choice.label}: ([^;]+)`))?.[1]
      ?.trim();
    const value = choice.items.find(([, name]) => name === label)?.[0];
    if (value) Object.assign(stack, { [key]: value });
  }
  if (stack.backend === "self" || stack.backend === "none")
    stack.runtime = "none";
  return stack;
}
