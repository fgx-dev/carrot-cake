import {
  ReleaseNotesError,
  type ExtractConfig,
  type VersionToRefConfig,
} from "./types.js";

function tokenizeJsonPath(jsonPath: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let i = 0;

  while (i < jsonPath.length) {
    const ch = jsonPath[i];

    if (ch === ".") {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      i++;
      continue;
    }

    if (ch === "[") {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      i++; // dépasse '['

      while (i < jsonPath.length && /\s/.test(jsonPath[i])) {
        i++;
      }

      const quote = jsonPath[i];
      if (quote === "'" || quote === '"') {
        i++; // dépasse le guillemet ouvrant
        let quotedKey = "";
        while (i < jsonPath.length) {
          const inner = jsonPath[i];
          if (inner === "\\" && i + 1 < jsonPath.length) {
            quotedKey += jsonPath[i + 1];
            i += 2;
            continue;
          }
          if (inner === quote) {
            i++; // dépasse le guillemet fermant
            break;
          }
          quotedKey += inner;
          i++;
        }
        while (i < jsonPath.length && /\s/.test(jsonPath[i])) {
          i++;
        }
        if (jsonPath[i] === "]") {
          i++;
        }
        tokens.push(quotedKey);
        continue;
      }

      let bracketKey = "";
      while (i < jsonPath.length && jsonPath[i] !== "]") {
        bracketKey += jsonPath[i];
        i++;
      }
      if (jsonPath[i] === "]") {
        i++;
      }
      const trimmed = bracketKey.trim();
      if (trimmed.length > 0) {
        tokens.push(trimmed);
      }
      continue;
    }

    current += ch;
    i++;
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function getByDotPath(obj: unknown, jsonPath: string): unknown {
  if (!jsonPath.trim()) {
    return obj;
  }

  const tokens = tokenizeJsonPath(jsonPath);
  let current: unknown = obj;

  for (const token of tokens) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }

    if (Array.isArray(current)) {
      const index = Number(token);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(current, token)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[token];
  }

  return current;
}

export function extractVersionFromContent(
  content: string,
  extract: ExtractConfig
): string | null {
  if (extract.format === "json") {
    if (!extract.path) {
      throw new ReleaseNotesError("fatal", "extract.path est requis pour format: json");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      return null;
    }
    const raw = getByDotPath(parsed, extract.path);
    if (typeof raw === "string" || typeof raw === "number") {
      const str = String(raw).trim();
      return str.length > 0 ? str : null;
    }
    return null;
  }

  if (extract.format === "regex") {
    if (!extract.pattern) {
      throw new ReleaseNotesError("fatal", "extract.pattern est requis pour format: regex");
    }
    const regex = new RegExp(extract.pattern, "m");
    const match = content.match(regex);
    if (!match) {
      return null;
    }
    const groupIdx = extract.group ?? 1;
    const value = match[groupIdx];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  }

  return null;
}

export function cleanSemverRange(rawVersion: string): string {
  return rawVersion
    .trim()
    .replace(/^[~^>=<\s]+/, "")
    .split(/\s+/)[0]
    .trim();
}

export function normalizeVersionToRef(
  rawVersion: string,
  versionToRef?: VersionToRefConfig
): string {
  const trimmed = rawVersion.trim();
  const strategy = versionToRef?.strategy ?? "smart-ref";

  if (/^[0-9a-f]{7,40}$/i.test(trimmed) && strategy !== "exact-tag") {
    return trimmed;
  }

  if (versionToRef?.template) {
    const cleaned = cleanSemverRange(trimmed);
    return versionToRef.template.replaceAll("{version}", cleaned).replaceAll("{raw}", trimmed);
  }

  let value = trimmed;
  if (versionToRef?.stripPrefix && value.startsWith(versionToRef.stripPrefix)) {
    value = value.slice(versionToRef.stripPrefix.length);
  }

  if (strategy === "semver-tag" || strategy === "smart-ref") {
    value = cleanSemverRange(value);
  }

  const prefix = versionToRef?.addPrefix ?? "";
  if (prefix && !value.startsWith(prefix)) {
    value = `${prefix}${value}`;
  }

  return value;
}
