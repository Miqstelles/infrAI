import { createHash } from "node:crypto";
import {
  cachedFileAnalysisSchema,
  type CachedFileAnalysis,
} from "../contracts.js";
import { analyzeFile } from "../static-analysis/file-analyzer.js";
export class FileAnalysisCache {
  private readonly cached = new Map<string, CachedFileAnalysis>();
  constructor(
    previous: unknown[] = [],
    private readonly analyzer = analyzeFile,
  ) {
    for (const value of previous) {
      const parsed = cachedFileAnalysisSchema.safeParse(value);
      if (parsed.success) this.cached.set(parsed.data.path, parsed.data);
    }
  }
  analyze(path: string, source: string, component: string) {
    const hash = createHash("sha256").update(source).digest("hex");
    const previous = this.cached.get(path);
    if (previous?.hash === hash && previous.component === component)
      return { analysis: previous, hit: true, durationMs: 0 };
    const started = performance.now();
    const analysis = this.analyzer(path, source, component, hash);
    this.cached.set(path, analysis);
    return { analysis, hit: false, durationMs: performance.now() - started };
  }
}
