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

// These exact AWS 6.0.0 arguments are documented JSON documents. Do not infer
// encoding from a generic attribute named "policy" or from a string schema type.
// Source: terraform-provider-aws/v6.0.0/website/docs/r/<resource>.html.markdown.
const jsonDocumentAttributes: Readonly<
  Record<string, Readonly<Record<string, "object" | "tuple">>>
> = {
  aws_iam_role: { assume_role_policy: "object" },
  aws_iam_policy: { policy: "object" },
  aws_iam_role_policy: { policy: "object" },
  aws_iam_group_policy: { policy: "object" },
  aws_iam_user_policy: { policy: "object" },
  aws_ecs_task_definition: { container_definitions: "tuple" },
  aws_s3_bucket_policy: { policy: "object" },
};

export type HclEncodingCorrection = {
  fileIndex: number;
  line: number;
  functionName: string;
  replacement: string;
};

/**
 * Repair one unambiguous model typo, never evaluate HCL. Production callers must
 * run this inside the policy subprocess and check the complete result afterwards.
 * `encode` remains forbidden everywhere in checkHclPolicy.
 */
export async function normalizeHclJsonEncoding(
  files: ArtifactFile[],
  architecture: DynamicArchitecture,
): Promise<{ files: ArtifactFile[]; corrections: HclEncodingCorrection[] }> {
  await loadLanguage();
  const parser = new Parser();
  const approved = new Set(
    architecture.resources.map(
      (resource) => `${resource.type}.${resource.name}`,
    ),
  );
  const corrections: HclEncodingCorrection[] = [];
  const normalized: ArtifactFile[] = [];
  try {
    parser.setLanguage(await loadLanguage());
    for (const [fileIndex, file] of files.entries()) {
      let tree: Tree | null;
      try {
        tree = parser.parse(file.content);
      } catch {
        fail("HCL_PARSE_ERROR");
      }
      if (!tree) fail("HCL_PARSE_ERROR");
      const edits: Array<{ start: number; end: number; replacement: string }> =
        [];
      try {
        if (tree.rootNode.hasError) fail("HCL_PARSE_ERROR");
        for (const body of children(tree.rootNode)) {
          if (body.type !== "body") continue;
          for (const block of children(body)) {
            if (
              block.type !== "block" ||
              child(block, "identifier")?.text !== "resource"
            )
              continue;
            const labels = children(block)
              .filter(
                (item) =>
                  item.type === "identifier" || item.type === "string_lit",
              )
              .slice(1);
            if (labels.length !== 2) continue;
            const names = labels.map((label): string => {
              if (label.type === "identifier") return label.text;
              try {
                return JSON.parse(label.text) as string;
              } catch {
                return fail("HCL_PARSE_ERROR");
              }
            });
            const [resourceType, resourceName] = names;
            if (
              !resourceType ||
              !resourceName ||
              !approved.has(`${resourceType}.${resourceName}`) ||
              !Object.hasOwn(jsonDocumentAttributes, resourceType)
            )
              continue;
            const expected = jsonDocumentAttributes[resourceType]!;
            for (const [attribute, expression] of attributes(block)) {
              if (!Object.hasOwn(expected, attribute)) continue;
              const expressionParts = children(expression);
              const call = expressionParts[0];
              if (
                expressionParts.length !== 1 ||
                call?.type !== "function_call"
              )
                continue;
              const identifier = child(call, "identifier");
              if (
                !identifier ||
                !["encode", "core::encode"].includes(identifier.text)
              )
                continue;
              const args = child(call, "function_arguments");
              if (!args) continue;
              const argumentParts = children(args);
              const expressions = argumentParts.filter(
                (item) => item.type === "expression",
              );
              // A trailing comma is harmless; argument expansion (...) is not.
              if (
                expressions.length !== 1 ||
                argumentParts.some(
                  (item) => !["expression", ","].includes(item.type),
                )
              )
                continue;
              const argument = children(expressions[0]!);
              const collection = argument[0];
              if (
                argument.length !== 1 ||
                collection?.type !== "collection_value"
              )
                continue;
              const values = children(collection);
              if (
                values.length !== 1 ||
                values[0]?.type !== expected[attribute]
              )
                continue;
              const replacement = "jsonencode";
              edits.push({
                start: identifier.startIndex,
                end: identifier.endIndex,
                replacement,
              });
              corrections.push({
                fileIndex,
                line: identifier.startPosition.row + 1,
                functionName: identifier.text,
                replacement,
              });
            }
          }
        }
      } finally {
        tree.delete();
      }
      let content = file.content;
      for (const edit of edits.sort((a, b) => b.start - a.start))
        content =
          content.slice(0, edit.start) +
          edit.replacement +
          content.slice(edit.end);
      normalized.push({ ...file, content });
    }
    return { files: normalized, corrections };
  } finally {
    parser.delete();
  }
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
