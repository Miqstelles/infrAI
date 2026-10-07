import ts from "typescript";
import { parseSource, isScript } from "../static-analysis/ast-analyzer.js";
import { sanitizeAnalysisSource } from "../source-sanitizer.js";
export type IndexedSource = { path: string; content: string | null };
export class RepositoryCodeAccess {
  private readonly files: IndexedSource[];
  constructor(files: IndexedSource[]) {
    this.files = files
      .filter((f) => f.content !== null)
      .map((f) => ({
        path: f.path,
        content: sanitizeAnalysisSource(f.path, f.content!),
      }));
  }
  searchCode(query: string) {
    if (!query.trim()) return [];
    return this.files
      .filter((f) => f.path.includes(query) || f.content!.includes(query))
      .slice(0, 20)
      .map((f) => ({ path: f.path }));
  }
  readFile(path: string, offset = 0) {
    const file = this.files.find((f) => f.path === path);
    if (!file) throw new Error("SOURCE_NOT_INDEXED");
    return {
      path,
      offset,
      literalValuesRemoved: true,
      content: file.content!.slice(offset, offset + 4000),
      nextOffset: offset + 4000 < file.content!.length ? offset + 4000 : null,
    };
  }
  findSymbol(symbol: string) {
    return this.findIdentifiers(symbol, true);
  }
  findReferences(symbol: string) {
    return this.findIdentifiers(symbol, false);
  }
  private findIdentifiers(symbol: string, declarations: boolean) {
    const matches: Array<{
      path: string;
      line: number;
      symbol: string;
      resolution: "syntactic";
    }> = [];
    for (const file of this.files.filter((f) => isScript(f.path))) {
      const source = parseSource(file.path, file.content!);
      const visit = (node: ts.Node) => {
        if (matches.length >= 40) return;
        if (ts.isIdentifier(node) && node.text === symbol) {
          const parent = node.parent;
          const isDeclaration =
            (ts.isClassDeclaration(parent) ||
              ts.isFunctionDeclaration(parent) ||
              ts.isMethodDeclaration(parent) ||
              ts.isVariableDeclaration(parent) ||
              ts.isInterfaceDeclaration(parent)) &&
            parent.name === node;
          if (!declarations || isDeclaration)
            matches.push({
              path: file.path,
              line:
                source.getLineAndCharacterOfPosition(node.getStart(source))
                  .line + 1,
              symbol,
              resolution: "syntactic",
            });
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    return matches;
  }
}
