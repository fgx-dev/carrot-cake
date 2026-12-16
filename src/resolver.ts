import path from "node:path";
import { extractVersionFromContent, normalizeVersionToRef } from "./extractor.js";
import {
  getCommitRange,
  isAncestor,
  listSubmodulesAtCommit,
  readFileAtCommit,
  resolveCommitSha,
  syncCleanRepo,
} from "./git.js";
import {
  ReleaseNotesError,
  type CliOptions,
  type CommitInfo,
  type DependencyRule,
  type ProfileConfig,
  type ReleaseNotesConfig,
  type ReleaseReport,
  type ResolvedDependency,
} from "./types.js";

export class ReleaseResolver {
  private readonly config: ReleaseNotesConfig;
  private readonly options: CliOptions;
  private readonly syncedRepos = new Set<string>();

  constructor(config: ReleaseNotesConfig, options: CliOptions) {
    this.config = config;
    this.options = options;
  }

  private getLocalRepoPath(repoKey: string): string {
    const repoCfg = this.config.repositories[repoKey];
    if (!repoCfg) {
      throw new ReleaseNotesError("fatal", `Dépôt "${repoKey}" absent de la configuration`);
    }
    const relOrAbs = repoCfg.localPath ?? repoKey;
    return path.resolve(this.options.reposDir, relOrAbs);
  }

  private async ensureRepoSynced(repoKey: string, overrideUrl?: string): Promise<string> {
    const repoCfg = this.config.repositories[repoKey];
    if (!repoCfg) {
      throw new ReleaseNotesError("fatal", `Dépôt "${repoKey}" absent de la configuration`);
    }

    const localPath = this.getLocalRepoPath(repoKey);
    const url = overrideUrl ?? repoCfg.url;
    const remoteName = repoCfg.remote ?? "origin";
    const cacheKey = `${repoKey}::${localPath}::${url}`;

    if (!this.syncedRepos.has(cacheKey)) {
      await syncCleanRepo(localPath, url, remoteName, { offline: this.options.offline });
      this.syncedRepos.add(cacheKey);
    }

    return localPath;
  }

  private async extractAcrossPaths(
    repoPath: string,
    sha: string,
    rule: DependencyRule
  ): Promise<{ version: string | null; matchedPath?: string }> {
    const candidatePaths =
      rule.paths && rule.paths.length > 0
        ? rule.paths
        : rule.path
          ? [rule.path]
          : [];

    if (!rule.extract) {
      return { version: null };
    }

    for (const candidatePath of candidatePaths) {
      const content = await readFileAtCommit(repoPath, sha, candidatePath);
      if (content === null) continue;
      const version = extractVersionFromContent(content, rule.extract);
      if (version) {
        return { version, matchedPath: candidatePath };
      }
    }

    return { version: null };
  }

  private async resolveDependencyRule(
    profile: ProfileConfig,
    parentRepoKey: string,
    parentRepoPath: string,
    fromSha: string,
    toSha: string,
    rule: DependencyRule,
    activeStack: Set<string>,
    depth: number
  ): Promise<ResolvedDependency> {
    if (depth > this.options.maxDepth) {
      return {
        name: rule.name,
        type: rule.type,
        repoKey: rule.targetRepo,
        status: "error",
        error: `Profondeur maximale (${this.options.maxDepth}) atteinte`,
        commits: [],
        children: [],
      };
    }

    if (activeStack.has(rule.targetRepo)) {
      throw new ReleaseNotesError(
        "cycle",
        `Cycle de dépendances détecté : ${[...activeStack, rule.targetRepo].join(" -> ")}`
      );
    }

    const notes: string[] = [];

    if (rule.type === "submodule") {
      const subPath = rule.path ?? rule.name;
      const fromSubs = await listSubmodulesAtCommit(parentRepoPath, fromSha);
      const toSubs = await listSubmodulesAtCommit(parentRepoPath, toSha);

      const subFrom = fromSubs.find((s) => s.path === subPath || s.name === rule.name);
      const subTo = toSubs.find((s) => s.path === subPath || s.name === rule.name);

      if (!subFrom && !subTo) {
        return {
          name: rule.name,
          type: "submodule",
          repoKey: rule.targetRepo,
          status: "unchanged",
          commits: [],
          children: [],
        };
      }

      const subFromSha = rule.fromRefOverride ?? subFrom?.sha;
      const subToSha = rule.toRefOverride ?? subTo?.sha;

      if (!subFromSha || !subToSha) {
        return {
          name: rule.name,
          type: "submodule",
          repoKey: rule.targetRepo,
          status: "error",
          error: `Pointeur de submodule incomplet pour "${subPath}"`,
          commits: [],
          children: [],
        };
      }

      const targetRepoCfg = this.config.repositories[rule.targetRepo];
      const urlFrom = subFrom?.url ?? targetRepoCfg?.url;
      const urlTo = subTo?.url ?? targetRepoCfg?.url;

      if (urlFrom && urlTo && urlFrom !== urlTo) {
        notes.push(
          `Submodule split-repo détecté (${urlFrom} -> ${urlTo}), utilisation de ${urlTo}`
        );
      }

      const targetLocalPath = await this.ensureRepoSynced(
        rule.targetRepo,
        urlTo ?? targetRepoCfg?.url
      );
      const remoteName = targetRepoCfg?.remote ?? "origin";

      const resolvedFromSha = await resolveCommitSha(targetLocalPath, subFromSha, remoteName);
      const resolvedToSha = await resolveCommitSha(targetLocalPath, subToSha, remoteName);

      if (resolvedFromSha === resolvedToSha) {
        return {
          name: rule.name,
          type: "submodule",
          repoKey: rule.targetRepo,
          status: "unchanged",
          fromRef: subFromSha,
          toRef: subToSha,
          fromSha: resolvedFromSha,
          toSha: resolvedToSha,
          notes: notes.length > 0 ? notes : undefined,
          commits: [],
          children: [],
        };
      }

      const ancestorOk = await isAncestor(targetLocalPath, resolvedFromSha, resolvedToSha);
      if (!ancestorOk && profile.splitCommitLimit) {
        notes.push(
          `Historique non linéaire ou split : plage ${resolvedFromSha.slice(0, 8)}..${resolvedToSha.slice(0, 8)}`
        );
      }

      const commits = await getCommitRange(targetLocalPath, resolvedFromSha, resolvedToSha);
      const nextStack = new Set(activeStack);
      nextStack.add(rule.targetRepo);

      const childRules = profile.rulesByRepo[rule.targetRepo] ?? [];
      const children = await this.resolveRulesForRange(
        profile,
        rule.targetRepo,
        targetLocalPath,
        resolvedFromSha,
        resolvedToSha,
        childRules,
        nextStack,
        depth + 1
      );

      return {
        name: rule.name,
        type: "submodule",
        repoKey: rule.targetRepo,
        status: "ok",
        fromRef: subFromSha,
        toRef: subToSha,
        fromSha: resolvedFromSha,
        toSha: resolvedToSha,
        notes: notes.length > 0 ? notes : undefined,
        commits,
        children,
      };
    }

    // Règle de type "file"
    const fromExtraction = await this.extractAcrossPaths(parentRepoPath, fromSha, rule);
    const toExtraction = await this.extractAcrossPaths(parentRepoPath, toSha, rule);

    const rawFromVersion = rule.fromRefOverride ?? fromExtraction.version;
    const rawToVersion = rule.toRefOverride ?? toExtraction.version;

    if (!rawFromVersion || !rawToVersion) {
      return {
        name: rule.name,
        type: "file",
        repoKey: rule.targetRepo,
        status: "error",
        error: `Version introuvable dans ${parentRepoKey} pour "${rule.name}"`,
        matchedPathFrom: fromExtraction.matchedPath,
        matchedPathTo: toExtraction.matchedPath,
        commits: [],
        children: [],
      };
    }

    const fromRef = normalizeVersionToRef(rawFromVersion, rule.versionToRef);
    const toRef = normalizeVersionToRef(rawToVersion, rule.versionToRef);

    const targetRepoCfg = this.config.repositories[rule.targetRepo];
    if (!targetRepoCfg) {
      throw new ReleaseNotesError(
        "fatal",
        `Dépôt cible "${rule.targetRepo}" introuvable pour la règle "${rule.name}"`
      );
    }

    const targetLocalPath = await this.ensureRepoSynced(rule.targetRepo);
    const remoteName = targetRepoCfg.remote ?? "origin";

    const resolvedFromSha = await resolveCommitSha(targetLocalPath, fromRef, remoteName);
    const resolvedToSha = await resolveCommitSha(targetLocalPath, toRef, remoteName);

    if (resolvedFromSha === resolvedToSha) {
      return {
        name: rule.name,
        type: "file",
        repoKey: rule.targetRepo,
        status: "unchanged",
        fromRef,
        toRef,
        fromSha: resolvedFromSha,
        toSha: resolvedToSha,
        matchedPathFrom: fromExtraction.matchedPath,
        matchedPathTo: toExtraction.matchedPath,
        commits: [],
        children: [],
      };
    }

    const commits = await getCommitRange(targetLocalPath, resolvedFromSha, resolvedToSha);
    const nextStack = new Set(activeStack);
    nextStack.add(rule.targetRepo);

    const childRules = profile.rulesByRepo[rule.targetRepo] ?? [];
    const children = await this.resolveRulesForRange(
      profile,
      rule.targetRepo,
      targetLocalPath,
      resolvedFromSha,
      resolvedToSha,
      childRules,
      nextStack,
      depth + 1
    );

    return {
      name: rule.name,
      type: "file",
      repoKey: rule.targetRepo,
      status: "ok",
      fromRef,
      toRef,
      fromSha: resolvedFromSha,
      toSha: resolvedToSha,
      matchedPathFrom: fromExtraction.matchedPath,
      matchedPathTo: toExtraction.matchedPath,
      notes: notes.length > 0 ? notes : undefined,
      commits,
      children,
    };
  }

  private async resolveRulesForRange(
    profile: ProfileConfig,
    repoKey: string,
    repoPath: string,
    fromSha: string,
    toSha: string,
    rules: DependencyRule[],
    activeStack: Set<string>,
    depth: number
  ): Promise<ResolvedDependency[]> {
    const resolved: ResolvedDependency[] = [];
    for (const rule of rules) {
      const dep = await this.resolveDependencyRule(
        profile,
        repoKey,
        repoPath,
        fromSha,
        toSha,
        rule,
        activeStack,
        depth
      );
      resolved.push(dep);
    }
    return resolved;
  }

  public async resolveReport(
    profileName: string,
    profile: ProfileConfig
  ): Promise<ReleaseReport> {
    const rootRepoKey = profile.rootRepo;
    const rootRepoCfg = this.config.repositories[rootRepoKey];
    const rootLocalPath = await this.ensureRepoSynced(rootRepoKey);
    const remoteName = rootRepoCfg?.remote ?? "origin";

    const fromSha = await resolveCommitSha(rootLocalPath, this.options.fromRef, remoteName);
    const toSha = await resolveCommitSha(rootLocalPath, this.options.toRef, remoteName);

    const commits: CommitInfo[] = await getCommitRange(rootLocalPath, fromSha, toSha);
    const activeStack = new Set<string>([rootRepoKey]);
    const rootRules = profile.rulesByRepo[rootRepoKey] ?? [];

    const dependencies = await this.resolveRulesForRange(
      profile,
      rootRepoKey,
      rootLocalPath,
      fromSha,
      toSha,
      rootRules,
      activeStack,
      1
    );

    return {
      profile: profileName,
      rootRepo: rootRepoKey,
      fromRef: this.options.fromRef,
      toRef: this.options.toRef,
      fromSha,
      toSha,
      commits,
      dependencies,
    };
  }
}
