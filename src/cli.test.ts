import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const CLI_ENTRY = path.resolve(process.cwd(), "dist/cli.js");

async function runCli(args: string[], cwd?: string): Promise<CliRunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: cwd ?? process.cwd(),
      env: {
        ...process.env,
        GIT_ALLOW_PROTOCOL: "file",
      },
    });
    return { exitCode: 0, stdout, stderr };
  } catch (err: unknown) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    const exitCode = typeof e.code === "number" ? e.code : 1;
    return {
      exitCode,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-c", "protocol.file.allow=always", ...args], {
    cwd,
  });
  return stdout.trim();
}

describe("CLI — options et codes de sortie", () => {
  it("affiche l'aide et retourne le code 0 avec --help", async () => {
    const res = await runCli(["--help"]);

    assert.equal(res.exitCode, 0);
    assert.match(res.stdout, /--dry-run/);
    assert.match(res.stdout, /--config/);
    assert.match(res.stdout, /--profile/);
  });

  it("retourne le code 1 en cas de configuration introuvable ou invalide", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cli-err1-"));
    try {
      const missingConfig = path.join(workDir, "does-not-exist.yaml");
      const res = await runCli([
        "--config",
        missingConfig,
        "--profile",
        "default",
        "--from",
        "HEAD~1",
        "--to",
        "HEAD",
      ]);

      assert.equal(res.exitCode, 1);
      assert.ok(res.stderr.length > 0 || res.stdout.length > 0);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  it("retourne le code 2 (unresolved-ref) si fromRef ou toRef est introuvable", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cli-err2-"));
    const repoPath = path.join(workDir, "repo");
    const configPath = path.join(workDir, "config.json");

    try {
      await fs.mkdir(repoPath, { recursive: true });
      await runGit(repoPath, ["init"]);
      await runGit(repoPath, ["config", "user.name", "Test Bot"]);
      await runGit(repoPath, ["config", "user.email", "test@example.com"]);
      await runGit(repoPath, ["config", "commit.gpgsign", "false"]);
      await fs.writeFile(path.join(repoPath, "index.ts"), "export const x = 1;\n", "utf8");
      await runGit(repoPath, ["add", "."]);
      await runGit(repoPath, ["commit", "-m", "feat: initial commit"]);

      const config = {
        repositories: {
          app: { url: repoPath, localPath: "app" },
        },
        profiles: {
          default: {
            rootRepo: "app",
            rulesByRepo: { app: [] },
          },
        },
      };
      await fs.writeFile(configPath, JSON.stringify(config), "utf8");

      const res = await runCli([
        "--config",
        configPath,
        "--profile",
        "default",
        "--from",
        "tag-inexistant-999",
        "--to",
        "HEAD",
        "--repos-dir",
        path.join(workDir, "cache"),
      ]);

      assert.equal(res.exitCode, 2);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  it("retourne le code 3 (cycle) lorsqu'un cycle de dépendances est détecté", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cli-err3-"));
    const repoAPath = path.join(workDir, "repo-a");
    const repoBPath = path.join(workDir, "repo-b");
    const configPath = path.join(workDir, "config.json");

    try {
      for (const [dir, file] of [
        [repoAPath, "a.json"],
        [repoBPath, "b.json"],
      ] as const) {
        await fs.mkdir(dir, { recursive: true });
        await runGit(dir, ["init"]);
        await runGit(dir, ["config", "user.name", "Test Bot"]);
        await runGit(dir, ["config", "user.email", "test@example.com"]);
        await runGit(dir, ["config", "commit.gpgsign", "false"]);
        await fs.writeFile(path.join(dir, file), '{"version":"1.0.0"}\n', "utf8");
        await runGit(dir, ["add", "."]);
        await runGit(dir, ["commit", "-m", "chore: v1.0.0"]);
        await runGit(dir, ["tag", "v1.0.0"]);

        await fs.writeFile(path.join(dir, file), '{"version":"1.1.0"}\n', "utf8");
        await runGit(dir, ["add", "."]);
        await runGit(dir, ["commit", "-m", "feat: v1.1.0"]);
        await runGit(dir, ["tag", "v1.1.0"]);
      }

      const config = {
        repositories: {
          "repo-a": { url: repoAPath, localPath: "repo-a" },
          "repo-b": { url: repoBPath, localPath: "repo-b" },
        },
        profiles: {
          default: {
            rootRepo: "repo-a",
            rulesByRepo: {
              "repo-a": [
                {
                  type: "file",
                  name: "repo-b",
                  paths: ["a.json"],
                  extract: { format: "json", path: "version" },
                  versionToRef: { strategy: "semver-tag", addPrefix: "v" },
                  targetRepo: "repo-b",
                },
              ],
              "repo-b": [
                {
                  type: "file",
                  name: "repo-a",
                  paths: ["b.json"],
                  extract: { format: "json", path: "version" },
                  versionToRef: { strategy: "semver-tag", addPrefix: "v" },
                  targetRepo: "repo-a",
                },
              ],
            },
          },
        },
      };
      await fs.writeFile(configPath, JSON.stringify(config), "utf8");

      const res = await runCli([
        "--config",
        configPath,
        "--profile",
        "default",
        "--from",
        "v1.0.0",
        "--to",
        "v1.1.0",
        "--repos-dir",
        path.join(workDir, "cache"),
      ]);

      assert.equal(res.exitCode, 3);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  it("exécute --dry-run et retourne le code 0 sur une plage valide", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "cli-dry-"));
    const repoPath = path.join(workDir, "repo");
    const configPath = path.join(workDir, "config.json");

    try {
      await fs.mkdir(repoPath, { recursive: true });
      await runGit(repoPath, ["init"]);
      await runGit(repoPath, ["config", "user.name", "Test Bot"]);
      await runGit(repoPath, ["config", "user.email", "test@example.com"]);
      await runGit(repoPath, ["config", "commit.gpgsign", "false"]);

      await fs.writeFile(path.join(repoPath, "app.ts"), "export const v = 1;\n", "utf8");
      await runGit(repoPath, ["add", "."]);
      await runGit(repoPath, ["commit", "-m", "chore: start"]);
      await runGit(repoPath, ["tag", "v0.1.0"]);

      await fs.writeFile(path.join(repoPath, "app.ts"), "export const v = 2;\n", "utf8");
      await runGit(repoPath, ["add", "."]);
      await runGit(repoPath, ["commit", "-m", "feat: add dry-run support"]);
      await runGit(repoPath, ["tag", "v0.2.0"]);

      const config = {
        repositories: {
          app: { url: repoPath, localPath: "app" },
        },
        profiles: {
          default: {
            rootRepo: "app",
            rulesByRepo: { app: [] },
          },
        },
      };
      await fs.writeFile(configPath, JSON.stringify(config), "utf8");

      const res = await runCli([
        "--config",
        configPath,
        "--profile",
        "default",
        "--from",
        "v0.1.0",
        "--to",
        "v0.2.0",
        "--dry-run",
        "--repos-dir",
        path.join(workDir, "cache"),
      ]);

      assert.equal(res.exitCode, 0);
      assert.match(res.stdout, /\[DRY-RUN\]/);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});
