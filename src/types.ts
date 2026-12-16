export type OutputFormat = "markdown" | "json";

export type VersionStrategy = "semver-tag" | "exact-tag" | "direct-ref" | "smart-ref";

export type DependencyRuleType = "submodule" | "file";

export type ExtractFormat = "json" | "regex";

export type DependencyStatus = "ok" | "unchanged" | "error" | "cycle";

export type ErrorCode = "fatal" | "unresolved-ref" | "cycle";

export class ReleaseNotesError extends Error {
  public readonly code: ErrorCode;
  public readonly exitCode: number;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "ReleaseNotesError";
    this.code = code;
    this.exitCode = code === "unresolved-ref" ? 2 : code === "cycle" ? 3 : 1;
  }
}

export interface RepositoryConfig {
  url: string;
  localPath?: string;
  remote?: string;
}

export interface ExtractConfig {
  format: ExtractFormat;
  path?: string;
  pattern?: string;
  group?: number;
}

export interface VersionToRefConfig {
  strategy: VersionStrategy;
  addPrefix?: string;
  stripPrefix?: string;
  template?: string;
}

export interface DependencyRule {
  type: DependencyRuleType;
  name: string;
  path?: string;
  paths?: string[];
  extract?: ExtractConfig;
  versionToRef?: VersionToRefConfig;
  targetRepo: string;
  fromRefOverride?: string;
  toRefOverride?: string;
}

export interface ProfileConfig {
  rootRepo: string;
  splitCommitLimit?: number;
  rulesByRepo: Record<string, DependencyRule[]>;
}

export interface ReleaseNotesConfig {
  repositories: Record<string, RepositoryConfig>;
  profiles: Record<string, ProfileConfig>;
}

export interface CliOptions {
  help: boolean;
  configPath: string;
  profile: string;
  fromRef: string;
  toRef: string;
  reposDir: string;
  format: OutputFormat;
  maxDepth: number;
  includeUnchanged: boolean;
  dryRun: boolean;
  offline: boolean;
  verbose: boolean;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  subject: string;
  body?: string;
  author: string;
  date: string;
}

export interface SubmoduleEntry {
  mode: string;
  sha: string;
  path: string;
  name: string;
  url?: string;
}

export interface ResolvedDependency {
  name: string;
  type: DependencyRuleType;
  repoKey: string;
  status: DependencyStatus;
  fromRef?: string;
  toRef?: string;
  fromSha?: string;
  toSha?: string;
  matchedPathFrom?: string;
  matchedPathTo?: string;
  notes?: string[];
  error?: string;
  commits: CommitInfo[];
  children: ResolvedDependency[];
}

export interface ReleaseReport {
  profile: string;
  rootRepo: string;
  fromRef: string;
  toRef: string;
  fromSha: string;
  toSha: string;
  commits: CommitInfo[];
  dependencies: ResolvedDependency[];
}
