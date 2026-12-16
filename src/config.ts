import fs from "node:fs/promises";
import path from "node:path";
import {
  ReleaseNotesError,
  type DependencyRule,
  type ProfileConfig,
  type ReleaseNotesConfig,
  type RepositoryConfig,
} from "./types.js";

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseScalar(raw: string): string | number | boolean {
  const val = raw.trim();
  if (val === "true") return true;
  if (val === "false") return false;
  if (/^-?\d+$/.test(val)) return Number(val);
  return unquote(val);
}

/**
 * Parseur YAML léger supportant objets imbriqués, listes de scalaires et listes d'objets
 * pour les fichiers de configuration de release notes.
 */
function parseSimpleYaml(content: string): unknown {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+#.*$/, ""))
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    return {};
  }

  type Frame = { indent: number; container: Record<string, unknown> | unknown[] };
  const root: Record<string, unknown> = {};
  const stack: Frame[] = [{ indent: -1, container: root }];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.search(/\S/);
    const trimmed = line.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }

    const top = stack[stack.length - 1];

    if (trimmed.startsWith("- ")) {
      if (!Array.isArray(top.container)) {
        throw new ReleaseNotesError("fatal", `Élément de liste inattendu à la ligne : ${line}`);
      }
      const itemText = trimmed.slice(2).trim();
      const colonIdx = itemText.indexOf(":");
      if (colonIdx !== -1 && !itemText.startsWith("http")) {
        const key = unquote(itemText.slice(0, colonIdx).trim());
        const rest = itemText.slice(colonIdx + 1).trim();
        const obj: Record<string, unknown> = {};
        if (rest.length > 0) {
          obj[key] = parseScalar(rest);
        } else {
          obj[key] = {};
        }
        top.container.push(obj);
        stack.push({ indent, container: obj });
      } else {
        top.container.push(parseScalar(itemText));
      }
      continue;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) {
      throw new ReleaseNotesError("fatal", `Ligne YAML invalide : ${line}`);
    }

    const key = unquote(trimmed.slice(0, colonIdx).trim());
    const rest = trimmed.slice(colonIdx + 1).trim();

    if (Array.isArray(top.container)) {
      throw new ReleaseNotesError("fatal", `Clé inattendue dans une liste : ${line}`);
    }

    if (rest.length > 0) {
      top.container[key] = parseScalar(rest);
    } else {
      const nextLine = lines[i + 1];
      const nextIndent = nextLine ? nextLine.search(/\S/) : -1;
      const nextTrimmed = nextLine ? nextLine.trim() : "";
      if (nextLine && nextIndent > indent && nextTrimmed.startsWith("- ")) {
        const arr: unknown[] = [];
        top.container[key] = arr;
        stack.push({ indent, container: arr });
      } else {
        const childObj: Record<string, unknown> = {};
        top.container[key] = childObj;
        stack.push({ indent, container: childObj });
      }
    }
  }

  return root;
}

export function validateConfig(raw: unknown, configPath: string): ReleaseNotesConfig {
  if (!raw || typeof raw !== "object") {
    throw new ReleaseNotesError("fatal", `Configuration invalide dans ${configPath}`);
  }

  const obj = raw as Record<string, unknown>;
  if (!obj.repositories || typeof obj.repositories !== "object") {
    throw new ReleaseNotesError("fatal", `Section "repositories" manquante dans ${configPath}`);
  }
  if (!obj.profiles || typeof obj.profiles !== "object") {
    throw new ReleaseNotesError("fatal", `Section "profiles" manquante dans ${configPath}`);
  }

  const repositories: Record<string, RepositoryConfig> = {};
  for (const [repoKey, repoVal] of Object.entries(obj.repositories as Record<string, unknown>)) {
    if (!repoVal || typeof repoVal !== "object") {
      throw new ReleaseNotesError("fatal", `Dépôt "${repoKey}" invalide dans ${configPath}`);
    }
    const r = repoVal as Record<string, unknown>;
    if (typeof r.url !== "string" || r.url.trim().length === 0) {
      throw new ReleaseNotesError("fatal", `URL manquante pour le dépôt "${repoKey}"`);
    }
    repositories[repoKey] = {
      url: r.url.trim(),
      localPath: typeof r.localPath === "string" ? r.localPath.trim() : undefined,
      remote: typeof r.remote === "string" ? r.remote.trim() : undefined,
    };
  }

  const profiles: Record<string, ProfileConfig> = {};
  for (const [profileName, profileVal] of Object.entries(
    obj.profiles as Record<string, unknown>
  )) {
    if (!profileVal || typeof profileVal !== "object") {
      throw new ReleaseNotesError("fatal", `Profil "${profileName}" invalide dans ${configPath}`);
    }
    const p = profileVal as Record<string, unknown>;
    if (typeof p.rootRepo !== "string" || p.rootRepo.trim().length === 0) {
      throw new ReleaseNotesError("fatal", `rootRepo manquant pour le profil "${profileName}"`);
    }
    if (!repositories[p.rootRepo]) {
      throw new ReleaseNotesError(
        "fatal",
        `rootRepo "${p.rootRepo}" introuvable dans repositories pour le profil "${profileName}"`
      );
    }

    const rulesByRepo: Record<string, DependencyRule[]> = {};
    if (p.rulesByRepo && typeof p.rulesByRepo === "object") {
      for (const [repoKey, rulesVal] of Object.entries(
        p.rulesByRepo as Record<string, unknown>
      )) {
        if (!Array.isArray(rulesVal)) {
          throw new ReleaseNotesError(
            "fatal",
            `rulesByRepo["${repoKey}"] doit être un tableau dans le profil "${profileName}"`
          );
        }
        rulesByRepo[repoKey] = rulesVal as DependencyRule[];
      }
    }

    profiles[profileName] = {
      rootRepo: p.rootRepo,
      splitCommitLimit:
        typeof p.splitCommitLimit === "number" ? p.splitCommitLimit : undefined,
      rulesByRepo,
    };
  }

  return { repositories, profiles };
}

export async function loadConfig(configPath: string): Promise<ReleaseNotesConfig> {
  const resolvedPath = path.resolve(process.cwd(), configPath);
  let rawText: string;
  try {
    rawText = await fs.readFile(resolvedPath, "utf8");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ReleaseNotesError("fatal", `Impossible de lire la configuration "${resolvedPath}" : ${msg}`);
  }

  let parsed: unknown;
  const ext = path.extname(resolvedPath).toLowerCase();
  if (ext === ".json") {
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ReleaseNotesError("fatal", `JSON invalide dans "${resolvedPath}" : ${msg}`);
    }
  } else {
    parsed = parseSimpleYaml(rawText);
  }

  return validateConfig(parsed, resolvedPath);
}
