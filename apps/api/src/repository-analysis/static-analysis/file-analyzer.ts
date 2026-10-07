import { ANALYZER_VERSION, type CachedFileAnalysis } from "../contracts.js";
import { classifyFile } from "../file-classifier.js";
import { analyzeDependencies } from "./dependency-analyzer.js";
import { analyzeAst, isScript } from "./ast-analyzer.js";
import { analyzeConfiguration } from "./config-analyzer.js";
import { environmentNames } from "./environment-analyzer.js";
import { makeTrait } from "./trait-factory.js";
import { eligibleSource, sanitizeSource } from "../../source/source-policy.js";
export function componentForPath(path: string, manifestPaths: string[]) {
  if (
    /(?:^|\/)(?:[^/]*[.-])?(worker|consumer|processor)\.[cm]?[jt]s$/.test(path)
  )
    return path;
  const root = manifestPaths
    .map((p) => p.slice(0, p.lastIndexOf("/") + 1))
    .filter((p) => path.startsWith(p))
    .sort((a, b) => b.length - a.length)[0];
  return (
    root?.replace(/\/$/, "") ||
    (/^(apps|packages)\/([^/]+)/.exec(path)?.[0] ?? "root")
  );
}
export function analyzeFile(
  path: string,
  content: string,
  component: string,
  hash: string,
): CachedFileAnalysis {
  const category = classifyFile(path);
  const ast = isScript(path)
    ? analyzeAst(path, content, component)
    : { traits: [], environmentVariables: [] };
  const variables = [
    ...new Set([
      ...ast.environmentVariables,
      ...environmentNames(path, content),
      ...(!isScript(path) && category !== "environment"
        ? [...content.matchAll(/(?:env\(["']|\$\{)([A-Z_][A-Z0-9_]*)/g)].map(
            (m) => m[1]!,
          )
        : []),
    ]),
  ].sort();
  const traits = [
    ...ast.traits,
    ...(category === "dependency-manifest"
      ? analyzeDependencies(path, content, component)
      : []),
    ...analyzeConfiguration(path, content, component),
    ...variables.map((variable) =>
      makeTrait(
        component,
        "secret",
        "environment-variable",
        {
          file: path,
          description: `Requires environment variable ${variable}`,
        },
        1,
        { environmentVariable: variable },
      ),
    ),
  ];
  const runtime = path.endsWith("package.json")
    ? "node"
    : /\.py$|requirements.*\.txt$|pyproject\.toml$/.test(path)
      ? "python"
      : /\.java$|pom\.xml$|build\.gradle/.test(path)
        ? "java"
        : undefined;
  if (runtime)
    traits.push(
      makeTrait(
        component,
        "compute",
        runtime,
        { file: path, description: `Runtime signal: ${runtime}` },
        0.8,
        { runtime },
      ),
    );
  if (/\.py$/.test(path)) {
    for (const match of content.matchAll(
      /^(?:from\s+(fastapi|django)\s+import|import\s+(fastapi|django))\b/gm,
    )) {
      const framework = match[1] ?? match[2]!;
      traits.push(
        makeTrait(
          component,
          "compute",
          framework,
          {
            file: path,
            line: content.slice(0, match.index).split("\n").length,
            description: `Python framework import: ${framework}`,
          },
          0.9,
          { runtime: "python", framework },
        ),
      );
    }
    for (const m of content.matchAll(
      /(?:os\.getenv|os\.environ\.get)\(["']([A-Za-z_][A-Za-z0-9_]*)["']|os\.environ\[["']([A-Za-z_][A-Za-z0-9_]*)["']\]/g,
    ))
      variables.push(m[1] ?? m[2]!);
  }
  for (const variable of [...new Set(variables)])
    if (!traits.some((t) => t.metadata?.environmentVariable === variable))
      traits.push(
        makeTrait(
          component,
          "secret",
          "environment-variable",
          {
            file: path,
            description: `Requires environment variable ${variable}`,
          },
          1,
          { environmentVariable: variable },
        ),
      );
  return {
    version: ANALYZER_VERSION,
    path,
    hash,
    component,
    traits,
    environmentVariables: [...new Set(variables)].sort(),
    legacyContextBytes: eligibleSource({
      path,
      type: "blob",
      mode: "100644",
      size: Buffer.byteLength(content),
      sha: "",
    })
      ? Buffer.byteLength(sanitizeSource(path, content).slice(0, 4000))
      : 0,
    analyzedAt: new Date().toISOString(),
  };
}
