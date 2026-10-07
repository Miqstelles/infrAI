import ts from "typescript";
import { redact } from "../agent/agent.contracts.js";
import { parseSource, isScript } from "./static-analysis/ast-analyzer.js";
import { environmentNames } from "./static-analysis/environment-analyzer.js";
// The model sees control flow/imports/symbols. Literal infrastructure values
// come exclusively from the allowlisted static analysis, never raw configuration.
export function sanitizeAnalysisSource(path: string, content: string): string {
  if (/(^|\/)\.env(?:\.|$)/.test(path))
    return environmentNames(path, content)
      .map((n) => `${n}=`)
      .join("\n");
  if (path.endsWith("package.json")) {
    try {
      const data = JSON.parse(content);
      const names = (v: unknown) =>
        Array.isArray(v)
          ? v.filter((n) => typeof n === "string").sort()
          : Object.keys(v ?? {}).sort();
      return JSON.stringify({
        dependencies: names(data.dependencies),
        devDependencies: names(data.devDependencies),
      });
    } catch {
      return "[INVALID MANIFEST]";
    }
  }
  if (!isScript(path))
    return content
      .split("\n")
      .map(() => "[CONFIGURATION VALUE REMOVED]")
      .join("\n");
  const source = parseSource(path, content);
  const preserved = new Set<number>();
  const edits: Array<{ start: number; end: number; value: string }> = [];
  const comments = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node) => {
    for (const c of [
      ...(ts.getLeadingCommentRanges(content, node.getFullStart()) ?? []),
      ...(ts.getTrailingCommentRanges(content, node.end) ?? []),
    ])
      comments.set(c.pos, c);
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /^[@\w./-]+$/.test(node.moduleSpecifier.text)
    )
      preserved.add(node.moduleSpecifier.getStart(source));
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "require"
    ) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteral(arg) && /^[@\w./-]+$/.test(arg.text))
        preserved.add(arg.getStart(source));
    }
    if (
      ts.isElementAccessExpression(node) &&
      node.expression.getText(source) === "process.env" &&
      node.argumentExpression &&
      ts.isStringLiteral(node.argumentExpression) &&
      /^[A-Z_][A-Z0-9_]*$/.test(node.argumentExpression.text)
    )
      preserved.add(node.argumentExpression.getStart(source));
    if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) {
      edits.push({ start: node.getStart(source), end: node.end, value: "0" });
      return;
    }
    if (
      ts.isTemplateExpression(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isJsxText(node) ||
      (ts.isStringLiteral(node) && !preserved.has(node.getStart(source)))
    ) {
      const start = node.getStart(source),
        end = node.end;
      edits.push({
        start,
        end,
        value:
          (ts.isJsxText(node) ? "[TEXT REMOVED]" : '"[VALUE REMOVED]"') +
          "\n".repeat(content.slice(start, end).split("\n").length - 1),
      });
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const c of comments.values())
    if (!edits.some((e) => c.pos >= e.start && c.end <= e.end))
      edits.push({
        start: c.pos,
        end: c.end,
        value:
          " " + "\n".repeat(content.slice(c.pos, c.end).split("\n").length - 1),
      });
  let result = content;
  for (const e of edits.sort((a, b) => b.start - a.start))
    result = result.slice(0, e.start) + e.value + result.slice(e.end);
  return result
    .split("\n")
    .map((line) =>
      /^\s*(?:const|let|var)\s+(?:token|password|secret|credential|api[_-]?key|JWT_SECRET|AWS_SECRET_ACCESS_KEY)\s*=/i.test(
        line,
      )
        ? "[LINHA SENSÍVEL REMOVIDA]"
        : line,
    )
    .join("\n");
}
export function sanitizeLlmText(text: string) {
  const safe = text.replace(
    /(["']?[\w.-]*(?:secret|token|password|credential|api[_-]?key|private[_-]?key|access[_-]?key)[\w.-]*["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}\r\n]+)/gi,
    '$1"[REMOVED]"',
  );
  return redact(safe)
    .replace(
      /\b(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s"'`<>]+/gi,
      "[URL REMOVED]",
    )
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[KEY REMOVED]")
    .replace(/[A-Za-z0-9_+\/-]{48,}={0,2}/g, "[OPAQUE VALUE REMOVED]");
}
