import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { ReleaseResolver } from "./resolver.js";
import type { CliOptions, ReleaseNotesConfig } from "./types.js";

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-c", "protocol.file.allow=always", ...args], {
    cwd,
  });
  return stdout.trim();
}

async function initRepo(repoPath: string): Promise<void> {
  await fs.mkdir(repoPath, { recursive: true });
  await runGit(repoPath, ["init"]);
  await runGit(repoPath, ["config", "user.name", "Test Bot"]);
  await runGit(repoPath, ["config", "user.email", "test@example.com"]);
  await runGit(repoPath, ["config", "commit.gpgsign", "false"]);
}

describe("ReleaseResolver E2E : parent -> submodule (package.json) -> 3e dépôt Git", () => {
  it("résout récursivement les commits du submodule et du 3e dépôt via package.json", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "rng-e2e-"));
    const tokensRepoPath = path.join(workDir, "remotes/design-tokens");
    const uiKitRepoPath = path.join(workDir, "remotes/ui-kit");
    const parentRepoPath = path.join(workDir, "remotes/parent-app");
    const cacheDir = path.join(workDir, "cache");

    try {
      await initRepo(tokensRepoPath);
      await fs.writeFile(path.join(tokensRepoPath, "tokens.json"), '{"primary":"#000"}\n', "utf8");
      await runGit(tokensRepoPath, ["add", "."]);
      await runGit(tokensRepoPath, ["commit", "-m", "chore: initial tokens"]);
      await runGit(tokensRepoPath, ["tag", "v1.0.0"]);

      await fs.writeFile(path.join(tokensRepoPath, "tokens.json"), '{"primary":"#111"}\n', "utf8");
      await runGit(tokensRepoPath, ["add", "."]);
      await runGit(tokensRepoPath, ["commit", "-m", "feat: update primary token"]);

      await fs.writeFile(path.join(tokensRepoPath, "tokens.json"), '{"primary":"#222"}\n', "utf8");
      await runGit(tokensRepoPath, ["add", "."]);
      await runGit(tokensRepoPath, ["commit", "-m", "fix: refine contrast token"]);
      await runGit(tokensRepoPath, ["tag", "v1.1.0"]);

      await initRepo(uiKitRepoPath);
      await fs.writeFile(
        path.join(uiKitRepoPath, "package.json"),
        JSON.stringify(
          {
            name: "@acme/ui-kit",
            dependencies: { "@acme/design-tokens": "^1.0.0" },
          },
          null,
          2
        ),
        "utf8"
      );
      await runGit(uiKitRepoPath, ["add", "."]);
      await runGit(uiKitRepoPath, ["commit", "-m", "feat: ui-kit using tokens v1.0.0"]);
      const uiSha1 = await runGit(uiKitRepoPath, ["rev-parse", "HEAD"]);

      await fs.writeFile(
        path.join(uiKitRepoPath, "package.json"),
        JSON.stringify(
          {
            name: "@acme/ui-kit",
            dependencies: { "@acme/design-tokens": "^1.1.0" },
          },
          null,
          2
        ),
        "utf8"
      );
      await runGit(uiKitRepoPath, ["add", "."]);
      await runGit(uiKitRepoPath, ["commit", "-m", "feat: bump @acme/design-tokens to ^1.1.0"]);
      const uiSha2 = await runGit(uiKitRepoPath, ["rev-parse", "HEAD"]);

      await runGit(uiKitRepoPath, ["checkout", uiSha1]);

      await initRepo(parentRepoPath);
      await fs.writeFile(path.join(parentRepoPath, "app.ts"), "console.log('init');\n", "utf8");
      await runGit(parentRepoPath, ["add", "app.ts"]);
      await runGit(parentRepoPath, ["commit", "-m", "chore: init parent-app"]);

      await runGit(parentRepoPath, ["submodule", "add", uiKitRepoPath, "packages/ui-kit"]);
      await runGit(parentRepoPath, ["commit", "-m", "feat: add ui-kit submodule"]);
      const parentShaFrom = await runGit(parentRepoPath, ["rev-parse", "HEAD"]);

      const subDir = path.join(parentRepoPath, "packages/ui-kit");
      await runGit(subDir, ["fetch", "origin"]);
      await runGit(subDir, ["checkout", uiSha2]);
      await runGit(parentRepoPath, ["add", "packages/ui-kit"]);
      await runGit(parentRepoPath, ["commit", "-m", "chore: update ui-kit submodule to uiSha2"]);
      const parentShaTo = await runGit(parentRepoPath, ["rev-parse", "HEAD"]);

      const config: ReleaseNotesConfig = {
        repositories: {
          "parent-app": { url: parentRepoPath, localPath: "parent-app" },
          "ui-kit": { url: uiKitRepoPath, localPath: "ui-kit" },
          "design-tokens": { url: tokensRepoPath, localPath: "design-tokens" },
        },
        profiles: {
          release: {
            rootRepo: "parent-app",
            rulesByRepo: {
              "parent-app": [
                {
                  type: "submodule",
                  name: "ui-kit",
                  path: "packages/ui-kit",
                  targetRepo: "ui-kit",
                },
              ],
              "ui-kit": [
                {
                  type: "file",
                  name: "@acme/design-tokens",
                  paths: ["packages/tokens/package.json", "package.json"],
                  extract: {
                    format: "json",
                    path: "dependencies['@acme/design-tokens']",
                  },
                  versionToRef: {
                    strategy: "semver-tag",
                    addPrefix: "v",
                  },
                  targetRepo: "design-tokens",
                },
              ],
              "design-tokens": [],
            },
          },
        },
      };

      const options: CliOptions = {
        help: false,
        configPath: path.join(workDir, "config.yaml"),
        profile: "release",
        fromRef: parentShaFrom,
        toRef: parentShaTo,
        reposDir: cacheDir,
        format: "markdown",
        maxDepth: 10,
        includeUnchanged: false,
        dryRun: false,
        offline: false,
        verbose: false,
      };

      const resolver = new ReleaseResolver(config, options);
      const report = await resolver.resolveReport("release", config.profiles.release);

      assert.deepEqual(
        report.commits.map((c) => c.subject),
        ["chore: update ui-kit submodule to uiSha2"]
      );

      assert.equal(report.dependencies.length, 1);
      const uiKitDep = report.dependencies[0];
      assert.equal(uiKitDep.name, "ui-kit");
      assert.equal(uiKitDep.status, "ok");
      assert.deepEqual(
        uiKitDep.commits.map((c) => c.subject),
        ["feat: bump @acme/design-tokens to ^1.1.0"]
      );

      assert.equal(uiKitDep.children.length, 1);
      const tokensDep = uiKitDep.children[0];
      assert.equal(tokensDep.name, "@acme/design-tokens");
      assert.equal(tokensDep.status, "ok");
      assert.equal(tokensDep.fromRef, "v1.0.0");
      assert.equal(tokensDep.toRef, "v1.1.0");
      assert.equal(tokensDep.matchedPathFrom, "package.json");
      assert.equal(tokensDep.matchedPathTo, "package.json");
      assert.deepEqual(
        tokensDep.commits.map((c) => c.subject),
        ["fix: refine contrast token", "feat: update primary token"]
      );
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});
