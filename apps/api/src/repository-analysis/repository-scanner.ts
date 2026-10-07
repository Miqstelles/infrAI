import {
  classifyFile,
  isRelevantFile,
  type RepositoryFileType,
} from "./file-classifier.js";
import type { TreeEntry } from "../source/source-policy.js";
export interface RelevantRepositoryFile extends TreeEntry {
  category: RepositoryFileType;
}
export function scanRepository(
  entries: TreeEntry[],
  maxFiles = 1000,
  maxBytes = 20_000_000,
  maxFileBytes = 256_000,
) {
  const files = entries.filter((e) => e.type === "blob");
  const relevant = files
    .filter(
      (e) =>
        ["100644", "100755"].includes(e.mode) &&
        e.path.length <= 1024 &&
        isRelevantFile(e.path) &&
        e.size &&
        e.size <= maxFileBytes,
    )
    .map((e) => ({ ...e, category: classifyFile(e.path) }))
    .sort(
      (a, b) =>
        priority(a.category) - priority(b.category) ||
        a.path.localeCompare(b.path),
    );
  let bytes = 0,
    selectedCount = 0;
  const selected = relevant.filter((e) => {
    if (bytes + e.size! > maxBytes || selectedCount >= maxFiles) return false;
    bytes += e.size!;
    selectedCount++;
    return true;
  });
  return {
    files: selected,
    repositoryFiles: files.length,
    relevantFiles: relevant.length,
    ignoredFiles: files.length - relevant.length,
    deferredFiles: relevant.length - selected.length,
    totalBytes: files.reduce((n, f) => n + (f.size ?? 0), 0),
    analyzedBytes: bytes,
  };
}
function priority(type: RepositoryFileType) {
  return [
    "dependency-manifest",
    "database-schema",
    "container",
    "environment",
    "framework-config",
    "iac",
    "ci-cd",
    "source",
  ].indexOf(type);
}
