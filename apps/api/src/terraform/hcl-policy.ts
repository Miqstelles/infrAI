import { Parser, Language, type Node, type Tree } from "web-tree-sitter";
import { createRequire } from "node:module";
import type { ArtifactFile } from "./aws-template.js";
import type { DynamicArchitecture } from "./architecture.contracts.js";
import { GenerationError } from "./dynamic-files.js";
import { dependencyRepairHint } from "./dependency-diagnostic.js";
import {
  functionsRepairHint,
  isAllowedHclFunction,
} from "./function-policy.js";

const require = createRequire(import.meta.url);
let language: Promise<Language> | undefined;
function loadLanguage() {
  // Load the npm package's precompiled WASM only, never its native Node binding.
  return (language ??= Parser.init().then(() =>
    Language.load(
      require.resolve("@tree-sitter-grammars/tree-sitter-hcl/tree-sitter-hcl.wasm"),
    ),
  ));
}
const topLevelBlocks = new Set(["resource", "variable", "output", "locals"]);
const deniedBlocks = new Set(["provisioner", "connection", "dynamic"]);
const deniedAttributes = new Set([
  "user_data",
  "user_data_base64",
  "access_key",
  "secret_key",
  "token",
  "password",
  "master_password",
  "private_key",
  "secret_string",
  "secret_binary",
]);
const knownSecret =
  /-----BEGIN .*PRIVATE KEY|\bAKIA[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{16,}\b|\bgithub_pat_[A-Za-z0-9_]+/;
function fail(code: string): never {
  throw new GenerationError(code);
}
function children(node: Node): Node[] {
  return node.children.filter(
    (item): item is Node => item !== null && item.type !== "comment",
  );
}
function child(node: Node, type: string): Node | undefined {
  return children(node).find((item) => item.type === type);
}
function attributes(block: Node): Map<string, Node> {
  const body = child(block, "body");
  return new Map(
    (body ? children(body) : [])
      .filter((item) => item.type === "attribute")
      .map((item) => [
        child(item, "identifier")!.text,
        child(item, "expression")!,
      ]),
  );
}

/** Static policy only: does not evaluate HCL or replace Terraform validation. */
export async function checkHclPolicy(
  files: ArtifactFile[],
  architecture: DynamicArchitecture,
) {
  await loadLanguage();
  const parser = new Parser();
  const approved = new Map(
    architecture.resources.map((r) => [`${r.type}.${r.name}`, r]),
  );
  const actual = new Map<string, number>();
  // Collect distinct failures across the whole artifact, not one per paid retry.
  const blockedFunctions = new Map<
    string,
    { name: string; fileIndex: number; line: number }
  >();
  try {
    parser.setLanguage(await loadLanguage());
    for (const [fileIndex, file] of files.entries()) {
      if (knownSecret.test(file.content)) fail("KNOWN_SECRET_NOT_ALLOWED");
      let tree: Tree | null;
      try {
        tree = parser.parse(file.content);
      } catch {
        fail("HCL_PARSE_ERROR");
      }
      if (!tree) fail("HCL_PARSE_ERROR");
      try {
        const root = tree.rootNode;
        // Tree-sitter recovers invalid syntax for editors; policy rejects ALL recovery.
        if (root.hasError) fail("HCL_PARSE_ERROR");
        const stack = [root];
        while (stack.length) {
          const node = stack.pop()!;
          if (node.isMissing || node.isError) fail("HCL_PARSE_ERROR");
          if (node.type === "function_call") {
            const name = child(node, "identifier")?.text ?? "";
            if (!isAllowedHclFunction(name) && !blockedFunctions.has(name))
              blockedFunctions.set(name, {
                name,
                fileIndex,
                line: node.startPosition.row + 1,
              });
          }
          if (
            node.type === "block" &&
            deniedBlocks.has(child(node, "identifier")!.text)
          )
            fail("EXECUTION_BLOCK_NOT_ALLOWED");
          if (
            node.type === "attribute" &&
            deniedAttributes.has(child(node, "identifier")!.text)
          )
            fail("SECRET_OR_EXECUTION_ATTRIBUTE_NOT_ALLOWED");
          if (node.type === "body") {
            const seen = new Set<string>();
            for (const attribute of children(node).filter(
              (item) => item.type === "attribute",
            )) {
              const name = child(attribute, "identifier")!.text;
              if (seen.has(name)) fail("DUPLICATE_ATTRIBUTE");
              seen.add(name);
            }
          }
          stack.push(...children(node));
        }
        for (const rootChild of children(root)) {
          if (rootChild.type !== "body") fail("TOP_LEVEL_BLOCK_NOT_ALLOWED");
          for (const block of children(rootChild)) {
            if (block.type !== "block") fail("TOP_LEVEL_ATTRIBUTE_NOT_ALLOWED");
            const kind = child(block, "identifier")!.text;
            if (!topLevelBlocks.has(kind)) fail("TOP_LEVEL_BLOCK_NOT_ALLOWED");
            const labelNodes = children(block)
              .filter(
                (item) =>
                  item.type === "identifier" || item.type === "string_lit",
              )
              .slice(1);
            const labels = labelNodes.map((label): string => {
              if (label.type === "identifier") return label.text;
              try {
                return JSON.parse(label.text) as string;
              } catch {
                return fail("HCL_PARSE_ERROR");
              }
            });
            const expectedLabels =
              kind === "resource" ? 2 : kind === "locals" ? 0 : 1;
            if (labels.length !== expectedLabels) fail("HCL_PARSE_ERROR");
            const attrs = attributes(block);
            if (
              kind === "variable" &&
              attrs.has("default") &&
              /secret|password|token|key|credential/i.test(labels[0]!)
            )
              fail("SECRET_DEFAULT_NOT_ALLOWED");
            if (kind !== "resource") continue;
            const address = `${labels[0]}.${labels[1]}`;
            const resource = approved.get(address);
            if (!resource || actual.has(address))
              fail("RESOURCE_NOT_APPROVED_OR_DUPLICATE");
            const countExpression = attrs.get("count");
            let count = 1;
            if (countExpression) {
              const parts = children(countExpression);
              const number =
                parts.length === 1 && parts[0]?.type === "literal_value"
                  ? child(parts[0], "numeric_lit")
                  : undefined;
              if (!number) fail("RESOURCE_COUNT_NOT_APPROVED");
              count = Number(number.text);
            }
            if (
              !Number.isInteger(count) ||
              count !== resource.quantity ||
              attrs.has("for_each")
            )
              fail("RESOURCE_COUNT_NOT_APPROVED");
            const dependencyExpression = attrs.get("depends_on");
            const dependencies: string[] = [];
            const rejectDependencies: (
              actualDependencies: string[] | null,
            ) => never = (actualDependencies) => {
              throw new GenerationError(
                "DEPENDENCIES_NOT_APPROVED",
                dependencyRepairHint(
                  address,
                  resource.dependsOn,
                  actualDependencies,
                  new Set(approved.keys()),
                ),
              );
            };
            if (dependencyExpression) {
              const parts = children(dependencyExpression);
              const tuple =
                parts.length === 1 && parts[0]?.type === "collection_value"
                  ? child(parts[0], "tuple")
                  : undefined;
              if (!tuple) rejectDependencies(null);
              for (const expression of children(tuple).filter(
                (item) => item.type === "expression",
              )) {
                const traversal = children(expression);
                if (
                  traversal.length !== 2 ||
                  traversal[0]?.type !== "variable_expr" ||
                  traversal[1]?.type !== "get_attr"
                )
                  rejectDependencies(null);
                dependencies.push(
                  `${child(traversal[0], "identifier")!.text}.${child(traversal[1], "identifier")!.text}`,
                );
              }
            }
            if (
              JSON.stringify(dependencies.sort()) !==
              JSON.stringify([...resource.dependsOn].sort())
            )
              rejectDependencies(dependencies);
            actual.set(address, count);
          }
        }
      } finally {
        tree.delete();
      }
    }
    if (blockedFunctions.size) {
      const failures = [...blockedFunctions.values()];
      throw new GenerationError(
        failures.some(({ name }) => name.startsWith("provider::"))
          ? "PROVIDER_FUNCTION_NOT_ALLOWED"
          : "FUNCTION_NOT_ALLOWED",
        functionsRepairHint(failures),
      );
    }
    if (actual.size !== approved.size) fail("APPROVED_RESOURCE_MISSING");
    return { valid: true as const, resources: Object.fromEntries(actual) };
  } finally {
    parser.delete();
  }
}
