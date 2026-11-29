const sensitiveKey =
  /password|passwd|senha|secret|credential|private[_-]?key|api[_-]?key|access[_-]?key|authorization|cookie|token|database[_-]?url|connection[_-]?string|cpf|cnpj|card[_-]?number|reasoning_content|system_prompt|repository_content/i;
const marker = "[REMOVIDO]";

function variableEnd(text: string, start: number): number {
  let depth = 1;
  let quote = "";
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (text.startsWith("<<", i)) {
      const header = /^<<-?([A-Za-z_][\w]*)[^\n]*\n/.exec(text.slice(i));
      if (header) {
        const remainder = text.slice(i + header[0].length);
        const end = new RegExp(`^[ \\t]*${header[1]}[ \\t]*$`, "m").exec(
          remainder,
        );
        if (!end) return text.length;
        i += header[0].length + end.index + end[0].length - 1;
        continue;
      }
    }
    if (ch === "{") depth++;
    if (ch === "}" && --depth === 0) return i + 1;
  }
  return text.length;
}

function redactVariables(text: string): string {
  const pattern = /\bvariable\s+"([^"\r\n]+)"\s*\{/g;
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (!sensitiveKey.test(match[1]!)) continue;
    const end = variableEnd(text, match.index + match[0].length);
    edits.push({
      start: match.index,
      end,
      replacement: `${match[0]}\n  # Conteúdo sensível omitido\n}`,
    });
    pattern.lastIndex = end;
  }
  for (const edit of edits.reverse())
    text = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end);
  return text;
}

/** Output only. Inputs, tool results and reasoning never enter this formatter. */
export function redactAiText(
  value: string,
  preserveTerraformMask = false,
): string {
  let text = value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,
      "",
    )
    .replace(
      /-----BEGIN[^\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END[^\r\n]*PRIVATE KEY-----|$)/g,
      marker,
    )
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-(?:proj-)?[A-Za-z0-9_-]{12,}|sk_live_[A-Za-z0-9]+|xox[baprs]-[A-Za-z0-9-]+|sb_secret_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/g,
      marker,
    )
    .replace(/\b[a-f0-9]{32}\.[A-Za-z0-9_-]{12,128}\b/gi, marker)
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, marker)
    .replace(/\b(?:Bearer|Basic)\s+[^\r\n"'<>]+/gi, marker)
    .replace(
      /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|redis):\/\/[^\s"'<>]+/gi,
      marker,
    )
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (candidate) => {
      try {
        const url = new URL(candidate);
        return url.username ||
          url.password ||
          [...url.searchParams.keys()].some((key) => sensitiveKey.test(key))
          ? "[URL COM CREDENCIAIS REMOVIDA]"
          : candidate;
      } catch {
        return candidate;
      }
    });

  // Decode JSON key escapes even when the surrounding response is malformed.
  text = text.replace(
    /("(?:\\.|[^"\\])*")\s*([:=])/g,
    (match, key, separator) => {
      try {
        const decoded = JSON.parse(key) as string;
        if (preserveTerraformMask && !sensitiveKey.test(decoded)) return match;
        return `${JSON.stringify(decoded)}${preserveTerraformMask ? match.slice(key.length, -1) : ""}${separator}`;
      } catch {
        return match;
      }
    },
  );
  text = redactVariables(text);
  // Heredocs assigned to credential fields need their body removed too.
  text = text.replace(
    /(^[ \t]*["']?([\w.-]+)["']?\s*[:=])\s*<<-?[ \t]*([A-Za-z_][\w]*)[^\n]*\n[\s\S]*?(?:^[ \t]*\3[ \t]*$|$(?![\s\S]))/gm,
    (block, prefix, key) =>
      sensitiveKey.test(key) ? `${prefix} ${marker}` : block,
  );
  // On malformed JSON/inline HCL, dropping the remainder of a credential line
  // prevents leaking values with spaces, quotes or a missing closing delimiter.
  const assignment =
    /((?:^|[\s{,])["']?[\w.-]*(?:password|passwd|senha|secret|credential|private[_-]?key|api[_-]?key|access[_-]?key|authorization|cookie|token|database[_-]?url|connection[_-]?string|cpf|cnpj|card[_-]?number)[\w.-]*["']?\s*[:=])[^\r\n]*/gim;
  return text
    .replace(assignment, (line, prefix: string) =>
      preserveTerraformMask &&
      line.slice(prefix.length).trim() === "(sensitive value)"
        ? line
        : `${prefix} ${marker}`,
    )
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, marker);
}

function redactJson(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[ESTRUTURA PROFUNDA OMITIDA]";
  if (typeof value === "string") return redactAiText(value);
  if (Array.isArray(value))
    return value.slice(0, 1000).map((item) => redactJson(item, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 1000)
        .map(([key, item]) => [
          redactAiText(key),
          sensitiveKey.test(key) ? marker : redactJson(item, depth + 1),
        ]),
    );
  return value;
}

export function formatAiOutput(content: string): string {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return redactAiText(content);
  }
  const safe = redactJson(data);
  if (
    safe &&
    typeof safe === "object" &&
    "files" in safe &&
    Array.isArray(safe.files) &&
    safe.files.every(
      (file) =>
        file &&
        typeof file === "object" &&
        typeof file.path === "string" &&
        typeof file.content === "string",
    )
  ) {
    return safe.files
      .map((file) => `--- ${redactAiText(file.path)} ---\n${file.content}`)
      .join("\n\n");
  }
  return JSON.stringify(safe, null, 2);
}

export function aiOutputPreview(content: string, mode: "preview" | "full") {
  const safe = formatAiOutput(content);
  const bytes = Buffer.from(safe, "utf8");
  const limit = mode === "full" ? 32768 : 4096;
  const text = new TextDecoder().decode(bytes.subarray(0, limit), {
    stream: true,
  });
  const parts: string[] = [];
  // Each physical log stays small; full output is emitted in ordered parts.
  let current = "";
  let size = 0;
  for (const character of text) {
    const length = Buffer.byteLength(character);
    if (size + length > 4096) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += character;
    size += length;
  }
  if (current) parts.push(current);
  return {
    parts,
    truncated: bytes.length > limit,
    loggedBytes: Buffer.byteLength(text),
  };
}
