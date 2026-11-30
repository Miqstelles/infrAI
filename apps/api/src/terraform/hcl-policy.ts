import { Parser, Language, type Node, type Tree } from "web-tree-sitter";
import { createRequire } from "node:module";
import type { ArtifactFile } from "./aws-template.js";
import type { DynamicArchitecture } from "./architecture.contracts.js";
import { GenerationError } from "./dynamic-files.js";
import { dependencyRepairHint } from "./dependency-diagnostic.js";
import {
  managedEcsPrerequisites,
  type EcsResource,
} from "./ecs-prerequisites.js";
import {
  missingGatewayLambdaPermissions,
  type GatewayPermissionResource,
} from "./gateway-lambda-permissions.js";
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
  "private_key",
]);
export async function requiredDeploymentVariables(
  files: Array<{ path: string; content: string }>,
) {
  return (await inspectDeploymentFiles(files)).requiredVariables;
}

export async function inspectDeploymentFiles(
  files: ArtifactFile[],
  forExecution = false,
  operation: "DEPLOY" | "DESTROY" = "DEPLOY",
) {
  const grammar = await loadLanguage();
  const parser = new Parser();
  parser.setLanguage(grammar);
  const requiredVariables: Array<{
    name: string;
    type: string;
    sensitive: boolean;
  }> = [];
  const bucketVariables = new Map<string, string[]>();
  const indexVariables = new Set<string>();
  const siteBuckets: Array<string | undefined> = [];
  const siteOrigins: Array<
    | { domainName: string | undefined; rootObject: string | undefined }
    | undefined
  > = [];
  const lambdaCode: Array<{
    bucketVariable: string;
    keyVariable: string;
    nodeHandler?: string | undefined;
  }> = [];
  const normalized: ArtifactFile[] = [];
  const prepareDeployment = forExecution && operation === "DEPLOY";
  const resources: GatewayPermissionResource[] = [];
  const invalidTagCharacters = JSON.stringify(
    "/[^\\p{L}\\p{N}\\p{Z}_.:/=+@-]/",
  );
  try {
    for (const file of files) {
      if (!file.path.endsWith(".tf")) {
        normalized.push(file);
        continue;
      }
      const tree = parser.parse(file.content);
      if (!tree || tree.rootNode.hasError) {
        tree?.delete();
        throw new Error("HCL_PARSE_ERROR");
      }
      try {
        const edits: Array<{ start: number; end: number; text: string }> = [];
        for (const block of topLevelBlocksOf(tree)) {
          const attrs = attributes(block);
          if (child(block, "identifier")?.text === "variable") {
            const label = children(block).find((n) => n.type === "string_lit");
            const name = label && (JSON.parse(label.text) as string);
            if (name && attrs.get("default")?.text === '"index.html"')
              indexVariables.add(name);
            if (name && !attrs.has("default"))
              requiredVariables.push({
                name,
                type: attrs.get("type")?.text ?? "string",
                sensitive: attrs.get("sensitive")?.text === "true",
              });
          }
          const resource = resourceIdentity(block);
          if (resource?.type === "aws_cloudfront_distribution") {
            const origins = nestedBlocks(block).filter(
              (node) => child(node, "identifier")?.text === "origin",
            );
            siteOrigins.push(
              origins.length === 1 &&
                !attrs.has("count") &&
                !attrs.has("for_each")
                ? {
                    domainName: attributes(origins[0]!).get("domain_name")
                      ?.text,
                    rootObject: attrs.get("default_root_object")?.text,
                  }
                : undefined,
            );
          }
          if (
            forExecution &&
            resource &&
            [
              "aws_security_group",
              "aws_security_group_rule",
              "aws_vpc_security_group_ingress_rule",
              "aws_vpc_security_group_egress_rule",
            ].includes(resource.type)
          ) {
            const rules = nestedBlocks(block).filter((node) =>
              ["ingress", "egress"].includes(
                child(node, "identifier")?.text ?? "",
              ),
            );
            for (const owner of [block, ...rules]) {
              const description = attributes(owner).get("description");
              if (!description) continue;
              const text = securityGroupDescription(description.text);
              if (text !== description.text)
                edits.push({
                  start: description.startIndex,
                  end: description.endIndex,
                  text,
                });
            }
          }
          if (
            resource &&
            (prepareDeployment ||
              ["aws_ecr_repository", "aws_ecs_task_definition"].includes(
                resource.type,
              ))
          )
            resources.push({
              ...resource,
              attributes: new Map(
                [...attrs].map(([key, expression]) => [key, expression.text]),
              ),
            });
          if (
            resource?.type === "aws_lambda_function" &&
            !attrs.has("image_uri") &&
            !attrs.has("s3_object_version") &&
            (!attrs.has("package_type") ||
              attrs.get("package_type")?.text === '"Zip"')
          ) {
            const bucketVariable = directVariable(attrs.get("s3_bucket")?.text);
            const keyVariable = directVariable(attrs.get("s3_key")?.text);
            if (
              bucketVariable &&
              keyVariable &&
              bucketVariable !== keyVariable
            ) {
              const handler = attrs
                .get("handler")
                ?.text.match(/^"([\w./$-]+)"$/)?.[1];
              lambdaCode.push({
                bucketVariable,
                keyVariable,
                nodeHandler: attrs.get("runtime")?.text.startsWith('"nodejs')
                  ? handler
                  : undefined,
              });
            }
          }
          if (resource?.type !== "aws_s3_bucket") continue;
          siteBuckets.push(
            !attrs.has("count") && !attrs.has("for_each")
              ? `${resource.type}.${resource.name}`
              : undefined,
          );
          const name = attrs.get("bucket")?.text;
          const variable = directVariable(name);
          if (
            variable &&
            !attrs.has("for_each") &&
            (!attrs.has("count") || attrs.get("count")?.text === "1")
          ) {
            const addresses = bucketVariables.get(variable) ?? [];
            addresses.push(`${resource.type}.${resource.name}`);
            bucketVariables.set(variable, addresses);
          }
          const tags = attrs.get("tags");
          if (prepareDeployment && tags) {
            edits.push({
              start: tags.startIndex,
              end: tags.endIndex,
              text: `[for infrai_tags in [(${tags.text})] : infrai_tags == null ? null : { for infrai_tag_key, infrai_tag_value in infrai_tags : infrai_tag_key => infrai_tag_value == null ? null : substr(replace(tostring(infrai_tag_value), ${invalidTagCharacters}, "-"), 0, 256) }][0]`,
            });
          }
        }
        let content = file.content;
        for (const edit of edits.sort((a, b) => b.start - a.start))
          content =
            content.slice(0, edit.start) + edit.text + content.slice(edit.end);
        normalized.push({ ...file, content });
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
  const [firstCode] = lambdaCode;
  const gatewayPermissions = prepareDeployment
    ? missingGatewayLambdaPermissions(normalized, resources)
    : undefined;
  if (gatewayPermissions) normalized.push(gatewayPermissions);
  const lambdaArtifact =
    firstCode &&
    !bucketVariables.has(firstCode.bucketVariable) &&
    lambdaCode.every(
      ({ bucketVariable, keyVariable }) =>
        bucketVariable === firstCode.bucketVariable &&
        keyVariable === firstCode.keyVariable,
    )
      ? {
          bucketVariable: firstCode.bucketVariable,
          keyVariable: firstCode.keyVariable,
          nodeHandlers: lambdaCode.every(({ nodeHandler }) => !!nodeHandler)
            ? [
                ...new Set(
                  lambdaCode.flatMap(({ nodeHandler }) =>
                    nodeHandler ? [nodeHandler] : [],
                  ),
                ),
              ]
            : [],
        }
      : undefined;
  const repositories = resources.filter(
    ({ type }) => type === "aws_ecr_repository",
  );
  const tasks = resources.filter(
    ({ type }) => type === "aws_ecs_task_definition",
  );
  const repository = repositories.length === 1 ? repositories[0] : undefined;
  const task = tasks.length === 1 ? tasks[0] : undefined;
  const images = [
    ...(task?.attributes.get("container_definitions") ?? "").matchAll(
      /\bimage\s*=\s*(?:"\$\{\s*)?var\.([a-zA-Z_][\w]*)\b/g,
    ),
  ];
  const imageVariable = images.length === 1 ? images[0]?.[1] : undefined;
  const containerArtifact =
    repository &&
    task &&
    imageVariable &&
    ![repository, task].some(
      ({ attributes }) => attributes.has("count") || attributes.has("for_each"),
    )
      ? {
          repositoryAddress: `aws_ecr_repository.${repository.name}`,
          taskAddress: `aws_ecs_task_definition.${task.name}`,
          imageVariable,
          manageRepositoryImages: !repository.attributes.has("force_delete"),
        }
      : undefined;
  const [siteBucket] = siteBuckets;
  const [siteOrigin] = siteOrigins;
  const rootVariable = directVariable(siteOrigin?.rootObject);
  const staticSiteTarget =
    siteBuckets.length === 1 &&
    siteOrigins.length === 1 &&
    !!siteBucket &&
    (siteOrigin?.rootObject === '"index.html"' ||
      (!!rootVariable && indexVariables.has(rootVariable))) &&
    (siteOrigin?.domainName === `${siteBucket}.bucket_regional_domain_name` ||
      siteOrigin?.domainName === `${siteBucket}.bucket_domain_name`);
  return {
    files:
      prepareDeployment && containerArtifact
        ? await normalizeEcsExecutionFiles(normalized, containerArtifact)
        : normalized,
    requiredVariables,
    bucketVariables,
    lambdaArtifact,
    containerArtifact,
    staticSiteTarget,
  };
}

function nestedBlocks(block: Node) {
  const body = child(block, "body");
  return body ? children(body).filter((node) => node.type === "block") : [];
}

function securityGroupDescription(expression: string) {
  if (/^"(?:[^"\\]|\\.)*"$/.test(expression) && !/\$\{|%\{/.test(expression)) {
    try {
      const value = JSON.parse(expression) as string;
      const safe = value
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .replace(/[^0-9A-Za-z_ .:/()#,@\[\]+=&;{}!$*-]/g, "-")
        .slice(0, 255);
      return safe === value
        ? expression
        : JSON.stringify(safe || "Security group rule");
    } catch {
      // Terraform also supports HCL-only escapes, which are evaluated below.
    }
  }
  if (expression.startsWith("[for infrai_sg_description in "))
    return expression;
  const invalid = JSON.stringify("/[^0-9A-Za-z_ .:/()#,@\\[\\]+=&;{}!$*-]/");
  return `[for infrai_sg_description in [(${expression})] : infrai_sg_description == null ? null : substr(replace(tostring(infrai_sg_description), ${invalid}, "-"), 0, 255)][0]`;
}

async function normalizeEcsExecutionFiles(
  files: ArtifactFile[],
  container: { repositoryAddress: string; taskAddress: string },
) {
  const parser = new Parser();
  parser.setLanguage(await loadLanguage());
  const trees: Array<Tree | null> = [];
  const resources: EcsResource[] = [];
  const locations = new Map<
    string,
    { index: number; block: Node; attributes: Map<string, Node> }
  >();
  const textAttributes = (block: Node) =>
    new Map([...attributes(block)].map(([name, value]) => [name, value.text]));
  try {
    for (const [index, file] of files.entries()) {
      if (!file.path.endsWith(".tf")) continue;
      const tree = parser.parse(file.content);
      trees.push(tree);
      if (!tree || tree.rootNode.hasError) throw new Error("HCL_PARSE_ERROR");
      for (const block of topLevelBlocksOf(tree)) {
        const resource = resourceIdentity(block);
        if (!resource) continue;
        const address = `${resource.type}.${resource.name}`;
        resources.push({
          address,
          type: resource.type,
          attributes: textAttributes(block),
          blocks: nestedBlocks(block).map((nested) => ({
            type: child(nested, "identifier")?.text ?? "",
            attributes: textAttributes(nested),
          })),
        });
        locations.set(address, { index, block, attributes: attributes(block) });
      }
    }
    const { additions, dependencies, services } = managedEcsPrerequisites(
      resources,
      container,
    );
    const edits = new Map<number, Array<{ offset: number; text: string }>>();
    for (const [address, required] of dependencies) {
      const location = locations.get(address);
      if (!location) continue;
      const dependsOn = location.attributes.get("depends_on");
      const existing = new Set(
        dependsOn?.text.match(/[A-Za-z_][\w-]*\.[A-Za-z_][\w-]*/g) ?? [],
      );
      const missing = [...required].filter((dep) => !existing.has(dep)).sort();
      const fileEdits = edits.get(location.index) ?? [];
      const lines: string[] = [];
      if (missing.length && !dependsOn)
        lines.push(`  depends_on = [${missing.join(", ")}]`);
      else if (missing.length && dependsOn?.text.startsWith("["))
        fileEdits.push({
          offset: dependsOn.startIndex + 1,
          text: `${missing.join(", ")}, `,
        });
      if (
        services.has(address) &&
        !location.attributes.has("wait_for_steady_state")
      )
        lines.push("  wait_for_steady_state = true");
      if (lines.length)
        fileEdits.push({
          offset: location.block.endIndex - 1,
          text: `\n${lines.join("\n")}\n`,
        });
      if (fileEdits.length) edits.set(location.index, fileEdits);
    }
    const result = files.map((file, index) => {
      let content = file.content;
      for (const { offset, text } of (edits.get(index) ?? []).sort(
        (a, b) => b.offset - a.offset,
      ))
        content = content.slice(0, offset) + text + content.slice(offset);
      return content === file.content ? file : { ...file, content };
    });
    if (additions.size) {
      const base = "infra/terraform/infrai_ecs_prerequisites";
      let path = `${base}.tf`;
      for (let i = 2; result.some((file) => file.path === path); i++)
        path = `${base}_${i}.tf`;
      result.push({
        path,
        content: [...additions.values()].join("\n\n") + "\n",
      });
    }
    return result;
  } finally {
    for (const tree of trees) tree?.delete();
    parser.delete();
  }
}

export async function setManagedContainerHealthPath(
  files: ArtifactFile[],
  path: string,
) {
  const grammar = await loadLanguage();
  const parser = new Parser();
  parser.setLanguage(grammar);
  const candidates: Array<{ index: number; start: number; end: number }> = [];
  let count = 0;
  try {
    for (const [index, file] of files.entries()) {
      if (!file.path.endsWith(".tf")) continue;
      const tree = parser.parse(file.content);
      if (!tree) continue;
      try {
        for (const block of topLevelBlocksOf(tree)) {
          if (resourceIdentity(block)?.type !== "aws_lb_target_group") continue;
          count++;
          const body = child(block, "body");
          const health =
            body &&
            children(body).find(
              (node) =>
                node.type === "block" &&
                child(node, "identifier")?.text === "health_check",
            );
          const current = health && attributes(health).get("path");
          if (current?.text === '"/"')
            candidates.push({
              index,
              start: current.startIndex,
              end: current.endIndex,
            });
        }
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
  const edit = count === 1 ? candidates[0] : undefined;
  if (!edit) return files;
  return files.map((file, index) =>
    index === edit.index
      ? {
          ...file,
          content:
            file.content.slice(0, edit.start) +
            JSON.stringify(path) +
            file.content.slice(edit.end),
        }
      : file,
  );
}
function directVariable(expression: string | undefined) {
  return (
    expression?.match(/^var\.([a-zA-Z_][a-zA-Z0-9_]*)$/)?.[1] ??
    expression?.match(/^"\$\{\s*var\.([a-zA-Z_][a-zA-Z0-9_]*)\s*\}"$/)?.[1]
  );
}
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

export type HclDependencyCorrection = {
  fileIndex: number;
  line: number;
  resourceIndex: number;
  attribute: "depends_on";
};

type JsonShape = "object" | "tuple";

// Parentheses are transparent only when they enclose exactly one expression.
function unwrapped(expression: Node): Node | undefined {
  if (expression.type !== "expression") return undefined;
  const parts = children(expression);
  if (parts.length === 1) return parts[0];
  if (
    parts.length === 3 &&
    parts[0]?.type === "(" &&
    parts[1]?.type === "expression" &&
    parts[2]?.type === ")"
  )
    return unwrapped(parts[1]);
  return undefined;
}

function soleArgument(call: Node): Node | undefined {
  const args = child(call, "function_arguments");
  if (!args) return undefined;
  const parts = children(args);
  const expressions = parts.filter((part) => part.type === "expression");
  return expressions.length === 1 &&
    parts.every((part) => part.type === "expression" || part.type === ",")
    ? expressions[0]
    : undefined;
}

function callNamed(expression: Node, name: string): Node | undefined {
  const value = unwrapped(expression);
  return value?.type === "function_call" &&
    child(value, "identifier")?.text === name
    ? value
    : undefined;
}

function literalShape(expression: Node): JsonShape | undefined {
  const value = unwrapped(expression);
  if (value?.type !== "collection_value") return undefined;
  const parts = children(value);
  return parts.length === 1 &&
    (parts[0]?.type === "object" || parts[0]?.type === "tuple")
    ? parts[0].type
    : undefined;
}

function directReference(
  expression: Node,
  namespace: "var" | "local",
): { name: string; node: Node } | undefined {
  // These two AST children correspond to `var.name` or `local.name` only.
  // Indexing, nested attributes and templates are deliberately excluded.
  let value = expression;
  while (
    value.type === "expression" &&
    children(value).length === 3 &&
    children(value)[0]?.type === "(" &&
    children(value)[2]?.type === ")"
  )
    value = children(value)[1]!;
  if (value.type !== "expression") return undefined;
  const parts = children(value);
  if (
    parts.length !== 2 ||
    parts[0]?.type !== "variable_expr" ||
    child(parts[0], "identifier")?.text !== namespace ||
    parts[1]?.type !== "get_attr"
  )
    return undefined;
  const name = child(parts[1], "identifier")?.text;
  return name ? { name, node: value } : undefined;
}

function declaredJsonShape(expression: Node): JsonShape | undefined {
  const object = callNamed(expression, "object");
  const objectArg = object && soleArgument(object);
  if (objectArg && literalShape(objectArg) === "object") return "object";
  const list = callNamed(expression, "list");
  const listArg = list && soleArgument(list);
  const listMember = listArg && callNamed(listArg, "object");
  const listMemberArg = listMember && soleArgument(listMember);
  if (listMemberArg && literalShape(listMemberArg) === "object") return "tuple";
  const tuple = callNamed(expression, "tuple");
  const tupleArg = tuple && soleArgument(tuple);
  if (tupleArg && literalShape(tupleArg) === "tuple") {
    const tupleValues = children(unwrapped(tupleArg)!)[0]!;
    const items = children(tupleValues).filter(
      (item) => item.type === "expression",
    );
    if (
      items.length > 0 &&
      items.every((item) => {
        const member = callNamed(item, "object");
        const argument = member && soleArgument(member);
        return argument && literalShape(argument) === "object";
      })
    )
      return "tuple";
  }
  return undefined;
}

function resourceIdentity(
  block: Node,
): { type: string; name: string } | undefined {
  if (block.type !== "block" || child(block, "identifier")?.text !== "resource")
    return undefined;
  const labels = children(block)
    .filter((item) => item.type === "identifier" || item.type === "string_lit")
    .slice(1);
  if (labels.length !== 2) return undefined;
  const names = labels.map((label): string => {
    if (label.type === "identifier") return label.text;
    try {
      return JSON.parse(label.text) as string;
    } catch {
      return fail("HCL_PARSE_ERROR");
    }
  });
  return names[0] && names[1] ? { type: names[0], name: names[1] } : undefined;
}

function topLevelBlocksOf(tree: Tree): Node[] {
  return children(tree.rootNode)
    .filter((item) => item.type === "body")
    .flatMap((body) => children(body).filter((item) => item.type === "block"));
}

export async function normalizeCloudFrontOutput(files: ArtifactFile[]) {
  if (!files.some(({ content }) => content.includes("[URL REMOVIDA]")))
    return files;
  const grammar = await loadLanguage();
  const parser = new Parser();
  parser.setLanguage(grammar);
  const distributions: Array<string | undefined> = [];
  const placeholders: Array<{
    index: number;
    start: number;
    end: number;
  }> = [];
  try {
    for (const [index, file] of files.entries()) {
      if (!file.path.endsWith(".tf")) continue;
      const tree = parser.parse(file.content);
      try {
        if (!tree || tree.rootNode.hasError) fail("HCL_PARSE_ERROR");
        for (const block of topLevelBlocksOf(tree)) {
          const resource = resourceIdentity(block);
          const attrs = attributes(block);
          if (resource?.type === "aws_cloudfront_distribution") {
            const count = attrs.get("count")?.text;
            const address = `${resource.type}.${resource.name}`;
            distributions.push(
              attrs.has("for_each") || (count && count !== "1")
                ? undefined
                : count
                  ? `${address}[0]`
                  : address,
            );
          }
          const value = attrs.get("value");
          const sensitive = attrs.get("sensitive");
          if (
            child(block, "identifier")?.text === "output" &&
            child(block, "string_lit")?.text === '"cloudfront_domain_name"' &&
            value?.text === '"[URL REMOVIDA]"' &&
            (!sensitive || sensitive.text === "false")
          )
            placeholders.push({
              index,
              start: value.startIndex,
              end: value.endIndex,
            });
        }
      } finally {
        tree?.delete();
      }
    }
  } finally {
    parser.delete();
  }
  const [distribution] = distributions;
  const [output] = placeholders;
  if (
    distributions.length !== 1 ||
    !distribution ||
    !output ||
    placeholders.length !== 1
  )
    return files;
  return files.map((file, index) =>
    index === output.index
      ? {
          ...file,
          content:
            file.content.slice(0, output.start) +
            `${distribution}.domain_name` +
            file.content.slice(output.end),
        }
      : file,
  );
}

function usageKey(fileIndex: number, node: Node) {
  return `${fileIndex}:${node.startIndex}:${node.endIndex}`;
}

/**
 * Treat the model's nonexistent encode(...) as a JSON encoding request. This
 * prototype-wide assumption is intentionally permissive; the generated HCL
 * still passes the complete policy and Terraform validation afterwards.
 * Only parsed function identifiers are changed, never strings or comments.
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
  const trees: Tree[] = [];
  const variables = new Map<string, JsonShape | null>();
  const locals = new Map<
    string,
    {
      shape: JsonShape | undefined;
      encoder: Node | undefined;
      fileIndex: number;
    } | null
  >();
  const plannedEdits: Array<{ fileIndex: number; identifier: Node }> = [];
  const allowedLocalUses = new Map<string, Set<string>>();
  try {
    parser.setLanguage(await loadLanguage());
    for (const file of files) {
      let tree: Tree | null;
      try {
        tree = parser.parse(file.content);
      } catch {
        fail("HCL_PARSE_ERROR");
      }
      if (!tree) fail("HCL_PARSE_ERROR");
      trees.push(tree);
      if (tree.rootNode.hasError) fail("HCL_PARSE_ERROR");
    }

    // Terraform treats every top-level locals block as the same namespace.
    // Duplicates are ambiguous, even when the duplicate is in another file.
    for (const [fileIndex, tree] of trees.entries()) {
      for (const block of topLevelBlocksOf(tree)) {
        const kind = child(block, "identifier")?.text;
        if (kind === "variable") {
          const label = children(block).find(
            (item) => item.type === "string_lit",
          );
          if (!label) continue;
          let name: string;
          try {
            name = JSON.parse(label.text) as string;
          } catch {
            continue;
          }
          const type = attributes(block).get("type");
          variables.set(
            name,
            variables.has(name)
              ? null
              : type
                ? (declaredJsonShape(type) ?? null)
                : null,
          );
        }
        if (kind !== "locals") continue;
        for (const [name, expression] of attributes(block)) {
          const value = unwrapped(expression);
          const identifier =
            value?.type === "function_call" &&
            ["encode", "core::encode"].includes(
              child(value, "identifier")?.text ?? "",
            )
              ? child(value, "identifier")
              : undefined;
          const argument = identifier && soleArgument(value!);
          const shape = argument
            ? literalShape(argument)
            : literalShape(expression);
          locals.set(
            name,
            locals.has(name) ? null : { shape, encoder: identifier, fileIndex },
          );
        }
      }
    }

    function matchesJsonShape(argument: Node, expected: JsonShape) {
      if (literalShape(argument) === expected) return true;
      const variable = directReference(argument, "var");
      if (variable) return variables.get(variable.name) === expected;
      const local = directReference(argument, "local");
      const definition = local && locals.get(local.name);
      return Boolean(
        definition && !definition.encoder && definition.shape === expected,
      );
    }

    function safeEncodingBranches(
      expression: Node,
      expected: JsonShape,
    ): Node[] | undefined {
      const value = unwrapped(expression);
      if (value?.type === "conditional") {
        const branches = children(value).filter(
          (part) => part.type === "expression",
        );
        if (branches.length !== 3) return undefined;
        const yes = safeEncodingBranches(branches[1]!, expected);
        const no = safeEncodingBranches(branches[2]!, expected);
        return yes && no ? [...yes, ...no] : undefined;
      }
      if (value?.type !== "function_call") return undefined;
      const identifier = child(value, "identifier");
      if (
        !identifier ||
        !["encode", "core::encode", "jsonencode", "core::jsonencode"].includes(
          identifier.text,
        )
      )
        return undefined;
      const argument = soleArgument(value);
      if (!argument || !matchesJsonShape(argument, expected)) return undefined;
      return identifier.text.endsWith("jsonencode") ? [] : [identifier];
    }

    for (const [fileIndex, tree] of trees.entries()) {
      for (const block of topLevelBlocksOf(tree)) {
        const identity = resourceIdentity(block);
        if (
          !identity ||
          !approved.has(`${identity.type}.${identity.name}`) ||
          !Object.hasOwn(jsonDocumentAttributes, identity.type)
        )
          continue;
        const expected = jsonDocumentAttributes[identity.type]!;
        for (const [attribute, expression] of attributes(block)) {
          if (!Object.hasOwn(expected, attribute)) continue;
          const shape = expected[attribute]!;
          const edits = safeEncodingBranches(expression, shape);
          if (edits)
            plannedEdits.push(
              ...edits.map((identifier) => ({ fileIndex, identifier })),
            );
          const local = directReference(expression, "local");
          const definition = local && locals.get(local.name);
          if (local && definition?.encoder && definition.shape === shape) {
            const accepted = allowedLocalUses.get(local.name) ?? new Set();
            accepted.add(usageKey(fileIndex, local.node));
            allowedLocalUses.set(local.name, accepted);
          }
        }
      }
    }

    // A local encoder is safe to fix only if EVERY reference to that local is
    // a direct, compatible JSON document attribute. Templates, aliases, nested
    // traversals and outputs disqualify it even if one valid sink also exists.
    const observedLocalUses = new Map<string, Set<string>>();
    let unknownLocalUse = false;
    for (const [fileIndex, tree] of trees.entries()) {
      const stack = [tree.rootNode];
      while (stack.length) {
        const node = stack.pop()!;
        if (
          node.type === "variable_expr" &&
          child(node, "identifier")?.text === "local"
        ) {
          const expression = node.parent;
          const parts =
            expression?.type === "expression" ? children(expression) : [];
          const attr = parts.find((part) => part.type === "get_attr");
          const name = attr && child(attr, "identifier")?.text;
          if (!name) unknownLocalUse = true;
          else if (locals.get(name)?.encoder) {
            const observed = observedLocalUses.get(name) ?? new Set();
            observed.add(usageKey(fileIndex, expression!));
            observedLocalUses.set(name, observed);
          }
        }
        stack.push(...children(node));
      }
    }
    if (!unknownLocalUse) {
      for (const [name, definition] of locals) {
        if (!definition?.encoder || !definition.shape) continue;
        const observed = observedLocalUses.get(name);
        const accepted = allowedLocalUses.get(name);
        if (
          !observed?.size ||
          !accepted ||
          [...observed].some((use) => !accepted.has(use))
        )
          continue;
        plannedEdits.push({
          fileIndex: definition.fileIndex,
          identifier: definition.encoder,
        });
      }
    }

    // The contextual pass above catches certain JSON documents with proof of
    // shape. For the prototype, repair every other exact encode call as well
    // so an otherwise useful artifact does not need a paid model retry.
    const plannedKeys = new Set(
      plannedEdits.map(({ fileIndex, identifier }) =>
        usageKey(fileIndex, identifier),
      ),
    );
    for (const [fileIndex, tree] of trees.entries()) {
      const stack = [tree.rootNode];
      while (stack.length) {
        const node = stack.pop()!;
        if (node.type === "function_call") {
          const identifier = child(node, "identifier");
          if (
            identifier &&
            ["encode", "core::encode"].includes(identifier.text) &&
            !plannedKeys.has(usageKey(fileIndex, identifier))
          ) {
            plannedEdits.push({ fileIndex, identifier });
            plannedKeys.add(usageKey(fileIndex, identifier));
          }
        }
        stack.push(...children(node));
      }
    }

    const corrections: HclEncodingCorrection[] = [];
    const editsByFile = new Map<
      number,
      Array<{ start: number; end: number }>
    >();
    for (const { fileIndex, identifier } of plannedEdits.sort(
      (a, b) =>
        a.fileIndex - b.fileIndex ||
        a.identifier.startIndex - b.identifier.startIndex,
    )) {
      const edits = editsByFile.get(fileIndex) ?? [];
      edits.push({ start: identifier.startIndex, end: identifier.endIndex });
      editsByFile.set(fileIndex, edits);
      corrections.push({
        fileIndex,
        line: identifier.startPosition.row + 1,
        functionName: identifier.text,
        replacement: "jsonencode",
      });
    }
    const normalized = files.map((file, fileIndex) => {
      let content = file.content;
      for (const edit of (editsByFile.get(fileIndex) ?? []).reverse())
        content =
          content.slice(0, edit.start) + "jsonencode" + content.slice(edit.end);
      return { ...file, content };
    });
    return { files: normalized, corrections };
  } finally {
    for (const tree of trees) tree.delete();
    parser.delete();
  }
}

function dependencyAddresses(expression: Node): string[] | null {
  const parts = children(expression);
  const tuple =
    parts.length === 1 && parts[0]?.type === "collection_value"
      ? child(parts[0], "tuple")
      : undefined;
  if (!tuple) return null;
  const addresses: string[] = [];
  for (const item of children(tuple).filter(
    (part) => part.type === "expression",
  )) {
    const traversal = children(item);
    if (
      traversal.length !== 2 ||
      traversal[0]?.type !== "variable_expr" ||
      traversal[1]?.type !== "get_attr"
    )
      return null;
    addresses.push(
      `${child(traversal[0], "identifier")!.text}.${child(traversal[1], "identifier")!.text}`,
    );
  }
  return addresses;
}

/** Creation order is approved input, not something a model needs to regenerate. */
export async function normalizeHclDependencies(
  files: ArtifactFile[],
  architecture: DynamicArchitecture,
) {
  // Check every other rule first: replacing an expression must never hide a
  // forbidden function, credential, unapproved resource or duplicate attribute.
  await checkHclPolicy(files, architecture, { checkDependencies: false });
  const parser = new Parser();
  const approved = new Map(
    architecture.resources.map((resource, resourceIndex) => [
      `${resource.type}.${resource.name}`,
      { resource, resourceIndex },
    ]),
  );
  const dependencyCorrections: HclDependencyCorrection[] = [];
  const normalized: ArtifactFile[] = [];
  try {
    parser.setLanguage(await loadLanguage());
    for (const [fileIndex, file] of files.entries()) {
      const tree = parser.parse(file.content);
      if (!tree || tree.rootNode.hasError) fail("HCL_PARSE_ERROR");
      try {
        const edits: Array<{ start: number; end: number; text: string }> = [];
        for (const block of topLevelBlocksOf(tree)) {
          const identity = resourceIdentity(block);
          if (!identity) continue;
          const { resource, resourceIndex } = approved.get(
            `${identity.type}.${identity.name}`,
          )!;
          const expression = attributes(block).get("depends_on");
          const actual = expression ? dependencyAddresses(expression) : [];
          const expected = [...resource.dependsOn].sort();
          if (
            actual !== null &&
            JSON.stringify([...actual].sort()) === JSON.stringify(expected)
          )
            continue;
          const replacement = `[${expected.join(", ")}]`;
          const start = expression ?? child(block, "block_start")!;
          edits.push(
            expression
              ? {
                  start: expression.startIndex,
                  end: expression.endIndex,
                  text: replacement,
                }
              : {
                  start: start.endIndex,
                  end: start.endIndex,
                  text: `\n  depends_on = ${replacement}\n`,
                },
          );
          if (!expression) {
            const body = child(block, "body");
            const end = child(block, "block_end")!;
            // Inserting an argument makes the block multiline; Terraform then
            // requires a newline before the original closing brace as well.
            if (body && body.endPosition.row === end.startPosition.row)
              edits.push({
                start: end.startIndex,
                end: end.startIndex,
                text: "\n",
              });
          }
          dependencyCorrections.push({
            fileIndex,
            line: start.startPosition.row + 1,
            resourceIndex,
            attribute: "depends_on",
          });
        }
        let content = file.content;
        for (const edit of edits.sort((a, b) => b.start - a.start))
          content =
            content.slice(0, edit.start) + edit.text + content.slice(edit.end);
        normalized.push({ ...file, content });
      } finally {
        tree.delete();
      }
    }
    await checkHclPolicy(normalized, architecture);
    return { files: normalized, dependencyCorrections };
  } finally {
    parser.delete();
  }
}

/** Static policy only: does not evaluate HCL or replace Terraform validation. */
export async function checkHclPolicy(
  files: ArtifactFile[],
  architecture: DynamicArchitecture,
  options: { checkDependencies?: boolean } = {},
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
            const dependencies = dependencyExpression
              ? dependencyAddresses(dependencyExpression)
              : [];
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
            if (
              options.checkDependencies !== false &&
              (dependencies === null ||
                JSON.stringify(dependencies.sort()) !==
                  JSON.stringify([...resource.dependsOn].sort()))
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
