export function environmentNames(path: string, content: string): string[] {
  if (!/(^|\/)\.env(?:\.|$)/.test(path)) return [];
  return [
    ...new Set(
      [
        ...content.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm),
      ].map((m) => m[1]!),
    ),
  ].sort();
}
