import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const infrastructure = new Set([
  "apps/api/src/database/prisma.service.ts",
  "apps/api/src/database/database.module.ts",
  "apps/api/src/database/maintenance-context.ts",
]);
// Decimal arithmetic only; these files never instantiate or query a client.
const decimalOnly = new Set([
  "apps/api/src/agent/cost-calculator.ts",
  "apps/api/src/terraform/infracost.service.ts",
  "apps/api/test/agent.test.mjs",
]);
const violations = [];
const modelNames = new Set(
  fs
    .readdirSync(path.join(root, "prisma"))
    .filter((name) => name.endsWith(".prisma"))
    .flatMap((name) =>
      [
        ...fs
          .readFileSync(path.join(root, "prisma", name), "utf8")
          .matchAll(/^model\s+(\w+)/gm),
      ].map(([, name]) => name[0].toLowerCase() + name.slice(1)),
    ),
);
let scanned = 0;

function visitFile(file) {
  const relative = path.relative(root, file).split(path.sep).join("/");
  if (!/\.(?:ts|tsx|mjs|js)$/.test(relative)) return;
  scanned++;
  if (relative.endsWith(".repository.ts") || infrastructure.has(relative))
    return;
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const report = (node, reason) => {
    const { line } = source.getLineAndCharacterOfPosition(
      node.getStart(source),
    );
    violations.push(`${relative}:${line + 1}: ${reason}`);
  };
  function visit(node) {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const target = node.moduleSpecifier.text;
      if (
        /prisma\.service|generated\/.*client\.[cm]?[jt]s$|@prisma\/client|@prisma\/adapter/.test(
          target,
        ) &&
        !decimalOnly.has(relative)
      ) {
        report(node, "Importe um repository, não o cliente/adapter Prisma.");
      }
    }
    const expression = ts.isCallExpression(node)
      ? node.expression
      : ts.isTaggedTemplateExpression(node)
        ? node.tag
        : null;
    if (expression && ts.isPropertyAccessExpression(expression)) {
      if (
        /^\$(?:transaction|queryRaw|executeRaw|connect|disconnect)/.test(
          expression.name.text,
        )
      ) {
        report(node, "Operação Prisma fora de repository/infraestrutura.");
      }
      if (
        ts.isPropertyAccessExpression(expression.expression) &&
        modelNames.has(expression.expression.name.text) &&
        /^(?:findUnique|findFirst|findMany|create|createMany|update|updateMany|upsert|delete|deleteMany|count|aggregate|groupBy)/.test(
          expression.name.text,
        )
      ) {
        report(node, "Query de domínio fora de repository.");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      ["node_modules", "generated", "dist", ".next", "migrations"].includes(
        entry.name,
      )
    )
      continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else visitFile(file);
  }
}
for (const dir of ["apps", "prisma"]) walk(path.join(root, dir));
if (violations.length) {
  console.error(violations.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Repositories: ${scanned} arquivos verificados, nenhuma chamada Prisma fora da camada permitida.`,
  );
}
