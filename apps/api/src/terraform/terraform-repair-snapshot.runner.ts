import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Parser, Language, type Node } from "web-tree-sitter";
import type { ArtifactFile } from "./aws-template.js";
import { generatedFilesSchema } from "./dynamic-files.js";

const require = createRequire(import.meta.url);
let repairLanguage: Promise<Language> | undefined;
const language = () =>
  (repairLanguage ??= Parser.init().then(() =>
    Language.load(
      require.resolve("@tree-sitter-grammars/tree-sitter-hcl/tree-sitter-hcl.wasm"),
    ),
  ));

function named(node: Node, type: string) {
  return node.children.find((item) => item?.type === type);
}

// This AST is only used to compare rejected artifacts and describe their
// symbols. The isolated validator remains the policy/security boundary.
function canonicalHcl(node: Node): string {
  if (node.type === "comment") return "";
  if (
    node.type === "attribute" &&
    named(node, "identifier")?.text === "depends_on" &&
    node.parent?.parent?.type === "block" &&
    named(node.parent.parent, "identifier")?.text === "resource"
  )
    return ""; // The server supplies the approved dependency list.
  const parts = node.children
    .filter((item): item is Node => item !== null)
    .map(canonicalHcl)
    .filter(Boolean);
  if (!node.childCount)
    return createHash("sha256")
      .update(JSON.stringify([node.type, node.text]))
      .digest("hex");
  // Declarations and attributes are unordered in HCL; tuples/expressions are not.
  if (node.type === "body" || node.type === "config_file") parts.sort();
  // Hash each node once; embedding JSON strings recursively causes escaping
  // to grow exponentially for deeply nested IAM/container expressions.
  return createHash("sha256")
    .update(JSON.stringify([node.type, parts]))
    .digest("hex");
}

async function repairSnapshot(files: ArtifactFile[]) {
  const hcl = await language();
  const parser = new Parser();
  parser.setLanguage(hcl);
  const canonical: Array<{ path: string; content: string }> = [];
  const declarations: Array<{
    path: string;
    kind: string;
    name: string;
  }> = [];
  try {
    for (const file of files) {
      const tree = parser.parse(file.content);
      try {
        if (!tree) throw new Error("HCL snapshot unavailable");
        canonical.push({
          path: file.path,
          content: createHash("sha256")
            .update(canonicalHcl(tree.rootNode))
            .digest("hex"),
        });
        for (const block of tree.rootNode.descendantsOfType("block")) {
          if (!block) continue;
          if (
            block.parent?.type !== "body" ||
            block.parent.parent?.type !== "config_file"
          )
            continue;
          const kind = named(block, "identifier")?.text;
          const labels = block.children
            .filter((item): item is Node => item?.type === "string_lit")
            .flatMap((item) => {
              try {
                return [JSON.parse(item.text) as string];
              } catch {
                return [];
              }
            });
          if (kind === "locals") {
            const body = named(block, "body");
            for (const attribute of body?.children ?? []) {
              const name =
                attribute?.type === "attribute"
                  ? named(attribute, "identifier")?.text
                  : undefined;
              if (name) declarations.push({ path: file.path, kind, name });
            }
          } else if (kind && labels.length) {
            declarations.push({
              path: file.path,
              kind,
              name: labels.join("."),
            });
          }
        }
      } finally {
        tree?.delete();
      }
    }
  } finally {
    parser.delete();
  }
  canonical.sort((a, b) => a.path.localeCompare(b.path));
  return { canonical, declarations };
}

// Untrusted HCL parsing remains isolated from the Nest event loop.
try {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 1_500_000) throw new Error("Snapshot input too large");
    chunks.push(buffer);
  }
  const { files } = generatedFilesSchema.parse(
    JSON.parse(Buffer.concat(chunks).toString("utf8")),
  );
  process.stdout.write(JSON.stringify(await repairSnapshot(files)));
} catch {
  process.exitCode = 1;
}
