import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codebaseRepositoryName,
  codebaseStackFromDescription,
  isAiGuidedCodebase,
} from "../src/lib/codebase-setup";
import type { ScaffoldStack } from "../src/infrastructure/codebase/codebase-client";

test("should recognize AI guidance from the structured final trailer", () => {
  // Arrange
  const description = "Uma landing page\n\nStack: todas as camadas: IA decide.";

  // Act
  const target = isAiGuidedCodebase(description);

  // Assert
  assert.equal(target, true);
});

test("should keep manual mode when guidance appears only in product prose", () => {
  // Arrange
  const description =
    "Na descrição, todas as camadas: IA decide.\n\nStack: Frontend: React Router; Backend: Hono.";

  // Act
  const target = isAiGuidedCodebase(description);

  // Assert
  assert.equal(target, false);
});

test("should avoid automation from an earlier trailer followed by user content", () => {
  // Arrange
  const description =
    "Stack: todas as camadas: IA decide.\nQuero escolher as tecnologias.";

  // Act
  const target = isAiGuidedCodebase(description);

  // Assert
  assert.equal(target, false);
});

test("should preserve the approved frontend-only stack instead of generic defaults", () => {
  // Arrange
  const approved: ScaffoldStack = {
    frontend: "react-router",
    backend: "none",
    runtime: "none",
    database: "none",
    orm: "none",
    auth: "none",
  };

  // Act
  const target = codebaseStackFromDescription(
    "Uma landing\n\nStack: todas as camadas: IA decide.",
    approved,
  );

  // Assert
  assert.deepEqual(target, approved);
  assert.notEqual(target, approved);
});

test("should fill manual choices only from the structured trailer", () => {
  // Arrange
  const description =
    "Runtime: Bun é só um exemplo.\n\nStack: Frontend: SvelteKit; Backend: Fastify; Runtime: Node.js; Banco de dados: SQLite; ORM: Drizzle; Autenticação: Nenhuma.";

  // Act
  const target = codebaseStackFromDescription(description);

  // Assert
  assert.deepEqual(target, {
    frontend: "svelte",
    backend: "fastify",
    runtime: "node",
    database: "sqlite",
    orm: "drizzle",
    auth: "none",
  });
});

test("should use no separate runtime for a Next API backend", () => {
  // Arrange
  const description =
    "Projeto\n\nStack: Frontend: Next.js; Backend: API do Next; Runtime: Node.js; Banco de dados: PostgreSQL; ORM: Prisma; Autenticação: Better Auth.";

  // Act
  const target = codebaseStackFromDescription(description);

  // Assert
  assert.equal(target.backend, "self");
  assert.equal(target.runtime, "none");
});

test("should produce a valid repository slug from accented project names", () => {
  // Arrange
  const name = "  Café & ações — landing!  ";

  // Act
  const target = codebaseRepositoryName(name, "12345678-abcd");

  // Assert
  assert.equal(target, "cafe-acoes-landing");
});

test("should use a stable fallback when the project name has no slug characters", () => {
  // Arrange
  const name = "🚀✨";

  // Act
  const target = codebaseRepositoryName(name, "12345678-abcd");

  // Assert
  assert.equal(target, "projeto-12345678");
});

test("should bound the generated repository name to one hundred characters", () => {
  // Arrange
  const name = "a".repeat(120);

  // Act
  const target = codebaseRepositoryName(name, "12345678-abcd");

  // Assert
  assert.equal(target, "a".repeat(100));
});
