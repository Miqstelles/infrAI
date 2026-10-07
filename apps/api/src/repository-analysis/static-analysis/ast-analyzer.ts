import ts from "typescript";
import type { InfrastructureTrait } from "../contracts.js";
import { dependencySignals, dependencyTrait } from "./dependency-analyzer.js";
import { makeTrait } from "./trait-factory.js";
export const isScript = (path: string) => /\.[cm]?[jt]sx?$/.test(path);
export function parseSource(path: string, content: string) {
  return ts.createSourceFile(
    path,
    content,
    ts.ScriptTarget.Latest,
    true,
    /x$/.test(path)
      ? ts.ScriptKind.TSX
      : /\.[cm]?js$/.test(path)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS,
  );
}
type Binding = { module: string; imported: string };
export function importedBindings(source: ts.SourceFile) {
  const bindings = new Map<string, Binding>();
  const bind = (name: ts.BindingName, module: string) => {
    if (ts.isIdentifier(name))
      bindings.set(name.text, { module, imported: "*" });
    else if (ts.isObjectBindingPattern(name))
      for (const e of name.elements)
        if (ts.isIdentifier(e.name))
          bindings.set(e.name.text, {
            module,
            imported: e.propertyName?.getText(source) ?? e.name.text,
          });
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const module = node.moduleSpecifier.text,
        clause = node.importClause;
      if (clause?.name)
        bindings.set(clause.name.text, { module, imported: "default" });
      const imports = clause?.namedBindings;
      if (imports && ts.isNamespaceImport(imports))
        bindings.set(imports.name.text, { module, imported: "*" });
      if (imports && ts.isNamedImports(imports))
        for (const e of imports.elements)
          bindings.set(e.name.text, {
            module,
            imported: e.propertyName?.text ?? e.name.text,
          });
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      node.initializer.expression.getText(source) === "require"
    ) {
      const arg = node.initializer.arguments[0];
      if (arg && ts.isStringLiteral(arg)) bind(node.name, arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return bindings;
}
export function analyzeAst(path: string, content: string, component: string) {
  const source = parseSource(path, content),
    bindings = importedBindings(source);
  const traits: InfrastructureTrait[] = [],
    names = new Set<string>();
  const resolve = (expression: ts.Expression): Binding | undefined => {
    if (ts.isIdentifier(expression)) return bindings.get(expression.text);
    if (
      ts.isPropertyAccessExpression(expression) &&
      ts.isIdentifier(expression.expression)
    ) {
      const binding = bindings.get(expression.expression.text);
      if (binding)
        return { module: binding.module, imported: expression.name.text };
    }
    return undefined;
  };
  const envName = (node: ts.Node): string | undefined => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ["process.env", "import.meta.env", "Deno.env"].includes(
        node.expression.getText(source),
      )
    )
      return node.name.text;
    if (
      ts.isElementAccessExpression(node) &&
      ["process.env", "import.meta.env"].includes(
        node.expression.getText(source),
      ) &&
      node.argumentExpression &&
      ts.isStringLiteral(node.argumentExpression)
    )
      return node.argumentExpression.text;
    return undefined;
  };
  const add = (
    node: ts.Node,
    category: InfrastructureTrait["category"],
    technology: string,
    confidence: number,
    description: string,
    metadata: InfrastructureTrait["metadata"] = {},
    provider: InfrastructureTrait["provider"] = "generic",
  ) => {
    const line =
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    let parent: ts.Node | undefined = node;
    let symbol: string | undefined;
    while (parent) {
      if (
        (ts.isClassDeclaration(parent) ||
          ts.isFunctionDeclaration(parent) ||
          ts.isMethodDeclaration(parent)) &&
        parent.name
      ) {
        symbol = parent.name.getText(source);
        break;
      }
      parent = parent.parent;
    }
    traits.push(
      makeTrait(
        component,
        category,
        technology,
        { file: path, line, ...(symbol ? { symbol } : {}), description },
        confidence,
        metadata,
        provider,
      ),
    );
  };
  const resourceKey = (
    node: ts.NewExpression | ts.CallExpression,
  ): string | undefined => {
    const arg = node.arguments?.[0];
    if (!arg) return undefined;
    let expression: ts.Node = arg;
    if (ts.isObjectLiteralExpression(arg)) {
      const prop = arg.properties.find(
        (p) =>
          ts.isPropertyAssignment(p) &&
          /^(QueueUrl|Bucket|TopicArn|StreamName|name)$/.test(
            p.name.getText(source),
          ),
      );
      if (prop && ts.isPropertyAssignment(prop)) expression = prop.initializer;
    }
    const env = envName(expression);
    if (env) {
      names.add(env);
      return `env:${env}`;
    }
    // Literal identities can contain credentials: only accept simple logical names.
    if (
      ts.isStringLiteral(expression) &&
      /^[a-z][a-z0-9-]{0,79}$/.test(expression.text) &&
      !/secret|token|password|key/i.test(expression.text)
    )
      return `name:${expression.text}`;
    return undefined;
  };
  const visit = (node: ts.Node) => {
    const env = envName(node);
    if (env && /^[A-Za-z_][A-Za-z0-9_]*$/.test(env)) names.add(env);
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const trait = dependencyTrait(
        node.moduleSpecifier.text,
        component,
        path,
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      );
      if (trait) traits.push(trait);
    }
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const binding = resolve(node.expression);
      if (binding) {
        const signal = dependencySignals[binding.module];
        if (signal) {
          const role = /SendMessage|Publish|PutRecord|producer/.test(
            binding.imported,
          )
            ? "producer"
            : /ReceiveMessage|consumer|Worker|Consumer/.test(binding.imported)
              ? "consumer"
              : undefined;
          const identity = resourceKey(node);
          add(
            node,
            signal.category,
            signal.technology,
            1,
            `Calls ${binding.imported} from ${binding.module}`,
            {
              ...(signal.runtime ? { runtime: signal.runtime } : {}),
              ...(signal.framework ? { framework: signal.framework } : {}),
              ...(role ? { role } : {}),
              ...(identity ? { resourceKey: identity } : {}),
            },
            signal.provider,
          );
          if (role === "consumer")
            add(
              node,
              "worker",
              signal.technology,
              1,
              `Queue consumer: ${binding.imported}`,
              { role },
            );
        }
        if (["typeorm", "sequelize"].includes(binding.module)) {
          for (const arg of node.arguments ?? [])
            if (ts.isObjectLiteralExpression(arg))
              for (const property of arg.properties) {
                if (
                  ts.isPropertyAssignment(property) &&
                  /^(type|dialect)$/.test(property.name.getText(source)) &&
                  ts.isStringLiteral(property.initializer)
                ) {
                  const technology = (
                    {
                      postgres: "postgresql",
                      postgresql: "postgresql",
                      mysql: "mysql",
                      mariadb: "mysql",
                      mongodb: "mongodb",
                      sqlite: "sqlite",
                      mssql: "sqlserver",
                    } as Record<string, string>
                  )[property.initializer.text];
                  if (technology)
                    add(
                      property,
                      "database",
                      technology,
                      1,
                      `Explicit ${binding.module} database dialect`,
                    );
                }
              }
        }
        if (
          ["fs", "node:fs", "fs/promises", "node:fs/promises"].includes(
            binding.module,
          ) &&
          /writeFile|appendFile|createWriteStream|mkdir/.test(binding.imported)
        )
          add(
            node,
            "object-storage",
            "filesystem",
            0.7,
            `Filesystem write: ${binding.imported}; persistence requires confirmation`,
          );
      }
      if (ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        if (method === "listen") {
          const port = node.arguments?.[0];
          const value =
            port && ts.isNumericLiteral(port) ? Number(port.text) : undefined;
          add(
            node,
            "network",
            "http",
            0.9,
            "Application listen call; public exposure unresolved",
            {
              protocol: "http",
              ...(value && value <= 65535 ? { port: value } : {}),
            },
          );
        }
        if (
          ["producer", "consumer", "send", "subscribe", "publish"].includes(
            method,
          )
        ) {
          const receiver = node.expression.expression;
          if (ts.isIdentifier(receiver)) {
            // Trace a local instance back to its imported constructor, without executing code.
            const declaration = source.statements
              .flatMap((s) =>
                ts.isVariableStatement(s)
                  ? [...s.declarationList.declarations]
                  : [],
              )
              .find((d) => d.name.getText(source) === receiver.text);
            const initializer = declaration?.initializer;
            const origin =
              initializer &&
              (ts.isNewExpression(initializer) ||
                ts.isCallExpression(initializer))
                ? resolve(initializer.expression)
                : undefined;
            const signal = origin && dependencySignals[origin.module];
            if (signal && ["queue", "event-bus"].includes(signal.category))
              add(
                node,
                signal.category,
                signal.technology,
                0.9,
                `Messaging ${method}`,
                {
                  role: /consumer|subscribe/.test(method)
                    ? "consumer"
                    : "producer",
                },
                signal.provider,
              );
          }
        }
        if (node.expression.getText(source) === "Deno.env.get") {
          const arg = node.arguments?.[0];
          if (arg && ts.isStringLiteral(arg)) names.add(arg.text);
        }
      }
      if (node.expression.getText(source) === "setInterval")
        add(
          node,
          "scheduled-job",
          "interval",
          0.8,
          "Periodic callback; job semantics require confirmation",
          { role: "scheduler" },
        );
    }
    if (ts.isDecorator(node) && ts.isCallExpression(node.expression)) {
      const binding = resolve(node.expression.expression);
      if (binding?.module === "@nestjs/schedule")
        add(
          node,
          "scheduled-job",
          "cron",
          1,
          `Schedule decorator ${binding.imported}`,
          { role: "scheduler" },
        );
      if (
        binding?.module === "@nestjs/bullmq" &&
        binding.imported === "Processor"
      )
        add(node, "worker", "bullmq", 1, "BullMQ Processor decorator", {
          role: "consumer",
        });
      if (binding?.module === "@nestjs/common" && binding.imported === "Sse")
        add(node, "network", "sse", 1, "SSE endpoint decorator", {
          protocol: "sse",
        });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { traits, environmentVariables: [...names].sort() };
}
