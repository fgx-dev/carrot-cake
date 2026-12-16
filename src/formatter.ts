import type {
  CommitInfo,
  OutputFormat,
  ReleaseReport,
  ResolvedDependency,
} from "./types.js";

export interface FormatOptions {
  dryRun?: boolean;
}

type ConventionalCategory = "feat" | "fix" | "refactor" | "other";

interface ParsedCommit {
  category: ConventionalCategory;
  rawType?: string;
  scope?: string;
  breaking: boolean;
  description: string;
  commit: CommitInfo;
}

interface BreakingChangeItem {
  sourceName: string;
  parsed: ParsedCommit;
}

const CONVENTIONAL_REGEX =
  /^(feat|fix|refactor|[a-zA-Z0-9_-]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;

function parseConventionalCommit(commit: CommitInfo): ParsedCommit {
  const match = commit.subject.trim().match(CONVENTIONAL_REGEX);
  const hasBodyBreaking =
    typeof commit.body === "string" && /BREAKING[ -]CHANGE:/i.test(commit.body);

  if (!match) {
    return {
      category: "other",
      breaking: /BREAKING[ -]CHANGE:/i.test(commit.subject) || hasBodyBreaking,
      description: commit.subject.trim(),
      commit,
    };
  }

  const [, rawType, scope, bang, description] = match;
  const normalizedType = rawType.toLowerCase();

  let category: ConventionalCategory = "other";
  if (normalizedType === "feat") {
    category = "feat";
  } else if (normalizedType === "fix") {
    category = "fix";
  } else if (normalizedType === "refactor") {
    category = "refactor";
  }

  return {
    category,
    rawType: normalizedType,
    scope: scope?.trim(),
    breaking:
      Boolean(bang) ||
      /BREAKING[ -]CHANGE:/i.test(commit.subject) ||
      hasBodyBreaking,
    description: description.trim(),
    commit,
  };
}

function collectBreakingChangesFromCommits(
  sourceName: string,
  commits: CommitInfo[],
  target: BreakingChangeItem[]
): void {
  for (const commit of commits) {
    const parsed = parseConventionalCommit(commit);
    if (parsed.breaking) {
      target.push({ sourceName, parsed });
    }
  }
}

function collectBreakingChangesFromDependencies(
  deps: ResolvedDependency[],
  target: BreakingChangeItem[]
): void {
  for (const dep of deps) {
    collectBreakingChangesFromCommits(dep.name, dep.commits, target);
    if (dep.children.length > 0) {
      collectBreakingChangesFromDependencies(dep.children, target);
    }
  }
}

function collectAllBreakingChanges(report: ReleaseReport): BreakingChangeItem[] {
  const items: BreakingChangeItem[] = [];
  collectBreakingChangesFromCommits(report.rootRepo, report.commits, items);
  collectBreakingChangesFromDependencies(report.dependencies, items);
  return items;
}

function renderGroupedCommitsMarkdown(
  commits: CommitInfo[],
  lines: string[],
  indent = ""
): void {
  if (commits.length === 0) {
    lines.push(`${indent}- Aucun commit.`);
    return;
  }

  const groups: Record<ConventionalCategory, ParsedCommit[]> = {
    feat: [],
    fix: [],
    refactor: [],
    other: [],
  };

  for (const commit of commits) {
    const parsed = parseConventionalCommit(commit);
    groups[parsed.category].push(parsed);
  }

  const orderedSections: Array<{ key: ConventionalCategory; label: string }> = [
    { key: "feat", label: "Fonctionnalités (`feat`)" },
    { key: "fix", label: "Corrections (`fix`)" },
    { key: "refactor", label: "Refactoring (`refactor`)" },
    { key: "other", label: "Autres changements" },
  ];

  for (const section of orderedSections) {
    const items = groups[section.key];
    if (items.length === 0) continue;

    lines.push(`${indent}- **${section.label}**`);
    for (const item of items) {
      const scopePrefix = item.scope ? `**${item.scope}:** ` : "";
      const breakingBadge = item.breaking ? " `[BREAKING]`" : "";
      lines.push(
        `${indent}  - \`${item.commit.shortHash}\` ${scopePrefix}${item.description}${breakingBadge}`
      );
    }
  }
}

function renderDependencyMarkdown(
  dep: ResolvedDependency,
  lines: string[],
  depth: number,
  includeUnchanged: boolean,
  dryRun: boolean
): void {
  if (dep.status === "unchanged" && !includeUnchanged) {
    return;
  }

  const headingPrefix = "#".repeat(Math.min(depth + 2, 6));
  const rangeLabel =
    dep.fromRef && dep.toRef ? ` (\`${dep.fromRef}\` → \`${dep.toRef}\`)` : "";
  lines.push(`${headingPrefix} Dépendance \`${dep.name}\`${rangeLabel} — \`${dep.status}\``);

  if (dep.notes && dep.notes.length > 0) {
    for (const note of dep.notes) {
      lines.push(`> ${note}`);
    }
  }

  if (dep.error) {
    lines.push(`> Erreur : ${dep.error}`);
  }

  if (!dryRun && dep.commits.length > 0) {
    renderGroupedCommitsMarkdown(dep.commits, lines);
  }

  for (const child of dep.children) {
    renderDependencyMarkdown(child, lines, depth + 1, includeUnchanged, dryRun);
  }
}

export function formatReport(
  report: ReleaseReport,
  format: OutputFormat,
  includeUnchanged = false,
  options?: FormatOptions
): string {
  const dryRun = Boolean(options?.dryRun);

  if (format === "json") {
    const payload = dryRun ? { dryRun: true, ...report } : report;
    return JSON.stringify(payload, null, 2);
  }

  const lines: string[] = [];
  const dryPrefix = dryRun ? "[DRY-RUN] " : "";
  lines.push(`# ${dryPrefix}Release Notes — Profil \`${report.profile}\``);
  lines.push("");
  lines.push(
    `- **Dépôt racine :** \`${report.rootRepo}\` (\`${report.fromRef}\` → \`${report.toRef}\`)`
  );
  lines.push(
    `- **SHA1 résolus :** \`${report.fromSha.slice(0, 8)}\` → \`${report.toSha.slice(0, 8)}\``
  );

  const breakingChanges = collectAllBreakingChanges(report);
  if (!dryRun && breakingChanges.length > 0) {
    lines.push("");
    lines.push("## Breaking Changes");
    lines.push("");
    for (const item of breakingChanges) {
      const scopePart = item.parsed.scope ? ` (**${item.parsed.scope}**)` : "";
      lines.push(
        `- **${item.sourceName}**${scopePart} : \`${item.parsed.commit.shortHash}\` ${item.parsed.description}`
      );
    }
  }

  if (!dryRun) {
    lines.push("");
    lines.push(`## Commits \`${report.rootRepo}\``);
    renderGroupedCommitsMarkdown(report.commits, lines);
  }

  for (const dep of report.dependencies) {
    lines.push("");
    renderDependencyMarkdown(dep, lines, 1, includeUnchanged, dryRun);
  }

  return lines.join("\n");
}
