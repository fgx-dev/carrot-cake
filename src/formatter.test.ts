import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatReport } from "./formatter.js";
import type { ReleaseReport } from "./types.js";

function createSampleReport(): ReleaseReport {
  return {
    profile: "production",
    rootRepo: "mon-app",
    fromRef: "v1.0.0",
    toRef: "v1.1.0",
    fromSha: "1111111111111111111111111111111111111111",
    toSha: "2222222222222222222222222222222222222222",
    commits: [
      {
        hash: "2222222222222222222222222222222222222222",
        shortHash: "22222222",
        subject: "feat: add release notes generator",
        author: "Florian",
        date: "2026-12-16T10:00:00Z",
      },
    ],
    dependencies: [
      {
        name: "ui-kit",
        type: "submodule",
        repoKey: "ui-kit",
        status: "ok",
        fromRef: "3333333333333333333333333333333333333333",
        toRef: "4444444444444444444444444444444444444444",
        fromSha: "3333333333333333333333333333333333333333",
        toSha: "4444444444444444444444444444444444444444",
        commits: [
          {
            hash: "4444444444444444444444444444444444444444",
            shortHash: "44444444",
            subject: "fix: button contrast",
            author: "Florian",
            date: "2026-12-16T09:00:00Z",
          },
        ],
        children: [
          {
            name: "@acme/design-tokens",
            type: "file",
            repoKey: "design-tokens",
            status: "ok",
            fromRef: "v1.0.0",
            toRef: "v1.2.0",
            fromSha: "5555555555555555555555555555555555555555",
            toSha: "6666666666666666666666666666666666666666",
            commits: [
              {
                hash: "6666666666666666666666666666666666666666",
                shortHash: "66666666",
                subject: "feat: new spacing tokens",
                author: "Florian",
                date: "2026-12-16T08:00:00Z",
              },
            ],
            children: [],
          },
        ],
      },
      {
        name: "unchanged-lib",
        type: "file",
        repoKey: "unchanged-lib",
        status: "unchanged",
        fromRef: "v2.0.0",
        toRef: "v2.0.0",
        fromSha: "7777777777777777777777777777777777777777",
        toSha: "7777777777777777777777777777777777777777",
        commits: [],
        children: [],
      },
    ],
  };
}

describe("formatReport", () => {
  it("formate en markdown et masque les dépendances unchanged par défaut", () => {
    const report = createSampleReport();
    const output = formatReport(report, "markdown", false);

    assert.match(output, /# Release Notes — Profil `production`/);
    assert.match(output, /feat: add release notes generator/);
    assert.match(output, /ui-kit/);
    assert.match(output, /@acme\/design-tokens/);
    assert.match(output, /feat: new spacing tokens/);
    assert.doesNotMatch(output, /unchanged-lib/);
  });

  it("inclut les dépendances unchanged lorsque includeUnchanged vaut true", () => {
    const report = createSampleReport();
    const output = formatReport(report, "markdown", true);

    assert.match(output, /unchanged-lib/);
  });

  it("produit un JSON valide et fidèle au rapport en mode json", () => {
    const report = createSampleReport();
    const raw = formatReport(report, "json", false);
    const parsed = JSON.parse(raw) as ReleaseReport;

    assert.equal(parsed.profile, "production");
    assert.equal(parsed.rootRepo, "mon-app");
    assert.equal(parsed.commits.length, 1);
    assert.equal(parsed.dependencies.length, 2);
    assert.equal(parsed.dependencies[0].children[0].name, "@acme/design-tokens");
  });

  it("adapte la sortie en mode dryRun (markdown et json)", () => {
    const report = createSampleReport();

    const mdDry = formatReport(report, "markdown", false, { dryRun: true });
    assert.match(mdDry, /\[DRY-RUN\]/);
    assert.doesNotMatch(mdDry, /## Commits `mon-app`/);

    const jsonDry = JSON.parse(
      formatReport(report, "json", false, { dryRun: true })
    ) as ReleaseReport & { dryRun?: boolean };
    assert.equal(jsonDry.dryRun, true);
    assert.equal(jsonDry.profile, "production");
  });

  it("extrait et affiche en tête les breaking changes du dépôt racine et des sous-dépendances", () => {
    const report = createSampleReport();

    report.commits.unshift({
      hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      shortHash: "aaaaaaaa",
      subject: "feat(api)!: remove legacy /v1/auth endpoint",
      author: "Florian",
      date: "2026-12-16T11:00:00Z",
    });

    report.dependencies[0].commits.unshift({
      hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      shortHash: "bbbbbbbb",
      subject: "fix!: drop deprecated theme prop",
      author: "Florian",
      date: "2026-12-16T09:30:00Z",
    });

    report.dependencies[0].children[0].commits.unshift({
      hash: "cccccccccccccccccccccccccccccccccccccccc",
      shortHash: "cccccccc",
      subject: "feat(tokens)!: rename spacing scale keys",
      author: "Florian",
      date: "2026-12-16T08:30:00Z",
    });

    const output = formatReport(report, "markdown", false);

    assert.match(output, /## Breaking Changes/);
    assert.match(
      output,
      /## Breaking Changes[\s\S]*\*\*mon-app\*\* \(\*\*api\*\*\) : `aaaaaaaa` remove legacy \/v1\/auth endpoint/
    );
    assert.match(
      output,
      /## Breaking Changes[\s\S]*\*\*ui-kit\*\* : `bbbbbbbb` drop deprecated theme prop/
    );
    assert.match(
      output,
      /## Breaking Changes[\s\S]*\*\*@acme\/design-tokens\*\* \(\*\*tokens\*\*\) : `cccccccc` rename spacing scale keys/
    );

    const breakingIndex = output.indexOf("## Breaking Changes");
    const rootCommitsIndex = output.indexOf("## Commits `mon-app`");
    assert.ok(breakingIndex !== -1);
    assert.ok(rootCommitsIndex !== -1);
    assert.ok(breakingIndex < rootCommitsIndex);
  });

  it("omet la section Breaking Changes lorsqu'aucun commit cassant n'est présent", () => {
    const report = createSampleReport();
    const output = formatReport(report, "markdown", false);

    assert.doesNotMatch(output, /## Breaking Changes/);
  });
});
