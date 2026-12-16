import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  ReleaseNotesError,
  type CommitInfo,
  type SubmoduleEntry,
} from "./types.js";

const execFileAsync = promisify(execFile);

const RECORD_SEP = "\x1e";
const FIELD_SEP = "\x1f";

export async function execGit(
  cwd: string,
  args: string[],
  extraEnv?: Record<string, string>
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-c", "protocol.file.allow=always", ...args],
      {
        cwd,
        maxBuffer: 25 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_ALLOW_PROTOCOL: "file",
          ...extraEnv,
        },
      }
    );
    return stdout.trimEnd();
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = (e.stderr || e.stdout || e.message || "Erreur git").trim();
    throw new Error(`git ${args.join(" ")} a échoué dans ${cwd} : ${detail}`);
  }
}

export async function isGitRepo(dirPath: string): Promise<boolean> {
  try {
    const inside = await execGit(dirPath, ["rev-parse", "--is-inside-work-tree"]);
    return inside.trim() === "true";
  } catch {
    return false;
  }
}

export async function syncCleanRepo(
  localPath: string,
  url: string,
  remoteName = "origin",
  options: { offline?: boolean } = {}
): Promise<void> {
  await fs.mkdir(path.dirname(localPath), { recursive: true });

  const exists = await isGitRepo(localPath);
  if (!exists) {
    await fs.rm(localPath, { recursive: true, force: true });
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    await execGit(path.dirname(localPath), ["clone", "--origin", remoteName, url, localPath]);
  } else {
    try {
      await execGit(localPath, ["remote", "get-url", remoteName]);
      await execGit(localPath, ["remote", "set-url", remoteName, url]);
    } catch {
      await execGit(localPath, ["remote", "add", remoteName, url]);
    }
  }

  if (!options.offline) {
    await execGit(localPath, ["fetch", remoteName, "--prune", "--prune-tags", "--force"]);
  }

  await execGit(localPath, ["reset", "--hard"]);
  await execGit(localPath, ["clean", "-fd"]);
}

export async function resolveCommitSha(
  repoPath: string,
  refOrSha: string,
  remoteName = "origin"
): Promise<string> {
  const trimmed = refOrSha.trim();
  if (!trimmed) {
    throw new ReleaseNotesError("unresolved-ref", `Référence Git vide dans ${repoPath}`);
  }

  const candidates = [
    trimmed,
    `refs/tags/${trimmed}`,
    `refs/remotes/${remoteName}/${trimmed}`,
    `refs/heads/${trimmed}`,
  ];

  for (const candidate of candidates) {
    try {
      const sha = await execGit(repoPath, ["rev-parse", "--verify", `${candidate}^{commit}`]);
      if (/^[0-9a-f]{7,40}$/i.test(sha.trim())) {
        return sha.trim();
      }
    } catch {
      // Essaie le candidat suivant
    }
  }

  throw new ReleaseNotesError(
    "unresolved-ref",
    `Référence Git introuvable "${trimmed}" dans ${repoPath}`
  );
}

export async function isAncestor(
  repoPath: string,
  ancestorSha: string,
  descendantSha: string
): Promise<boolean> {
  try {
    await execFileAsync(
      "git",
      ["-c", "protocol.file.allow=always", "merge-base", "--is-ancestor", ancestorSha, descendantSha],
      {
        cwd: repoPath,
        env: { ...process.env, GIT_ALLOW_PROTOCOL: "file" },
      }
    );
    return true;
  } catch {
    return false;
  }
}

export async function getCommitRange(
  repoPath: string,
  fromSha: string,
  toSha: string
): Promise<CommitInfo[]> {
  if (fromSha === toSha) {
    return [];
  }

  const format = `${RECORD_SEP}%H${FIELD_SEP}%h${FIELD_SEP}%s${FIELD_SEP}%b${FIELD_SEP}%an${FIELD_SEP}%aI`;
  const raw = await execGit(repoPath, [
    "rev-list",
    "--no-merges",
    `--format=${format}`,
    `${fromSha}..${toSha}`,
  ]);

  if (!raw.trim()) {
    return [];
  }

  const commits: CommitInfo[] = [];
  const entries = raw.split(RECORD_SEP).filter((chunk) => chunk.trim().length > 0);

  for (const entry of entries) {
    const parts = entry.split(FIELD_SEP);
    if (parts.length < 6) continue;
    const [hash, shortHash, subject, body, author, date] = parts;
    commits.push({
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      subject: subject.trim(),
      body: body.trim() || undefined,
      author: author.trim(),
      date: date.trim(),
    });
  }

  return commits;
}

export async function readFileAtCommit(
  repoPath: string,
  sha: string,
  filePath: string
): Promise<string | null> {
  const normalized = filePath.replace(/^\/+/, "");
  try {
    const content = await execGit(repoPath, ["show", `${sha}:${normalized}`]);
    return content;
  } catch {
    return null;
  }
}

export function parseGitmodules(gitmodulesContent: string): Map<string, { name: string; url: string }> {
  const map = new Map<string, { name: string; url: string }>();
  let currentName = "";
  let currentPath = "";
  let currentUrl = "";

  const flush = () => {
    if (currentPath && currentUrl) {
      map.set(currentPath, { name: currentName || currentPath, url: currentUrl });
    }
  };

  for (const rawLine of gitmodulesContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("[submodule ")) {
      flush();
      currentName = "";
      currentPath = "";
      currentUrl = "";
      const match = line.match(/^\[submodule\s+"(.+)"\]$/);
      if (match) {
        currentName = match[1];
      }
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx !== -1) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      if (key === "path") currentPath = val;
      if (key === "url") currentUrl = val;
    }
  }
  flush();

  return map;
}

export async function listSubmodulesAtCommit(
  repoPath: string,
  sha: string
): Promise<SubmoduleEntry[]> {
  const treeOut = await execGit(repoPath, ["ls-tree", "-r", sha]);
  if (!treeOut.trim()) {
    return [];
  }

  const gitmodulesRaw = await readFileAtCommit(repoPath, sha, ".gitmodules");
  const moduleMeta = gitmodulesRaw ? parseGitmodules(gitmodulesRaw) : new Map();

  const entries: SubmoduleEntry[] = [];
  for (const line of treeOut.split(/\r?\n/)) {
    // Format git ls-tree : <mode> <type> <object>\t<file>
    const tabIdx = line.indexOf("\t");
    if (tabIdx === -1) continue;
    const metaPart = line.slice(0, tabIdx).trim().split(/\s+/);
    const subPath = line.slice(tabIdx + 1).trim();
    const [mode, objectType, objectSha] = metaPart;

    if (objectType === "commit") {
      const meta = moduleMeta.get(subPath);
      entries.push({
        mode,
        sha: objectSha,
        path: subPath,
        name: meta?.name ?? subPath,
        url: meta?.url,
      });
    }
  }

  return entries;
}
