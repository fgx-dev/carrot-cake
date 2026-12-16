import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getByDotPath, normalizeVersionToRef } from "./extractor.js";

describe("getByDotPath", () => {
  const sampleManifest = {
    dependencies: {
      "@acme/design-tokens": "^2.1.0",
      "lodash.debounce": "~4.0.8",
      "pkg.with.dots": "1.2.3",
    },
    releases: [
      { channel: "stable", version: "1.0.0", tags: ["v1.0.0", "latest"] },
      { channel: "beta", version: "1.1.0-beta.1", tags: ["v1.1.0-beta.1"] },
    ],
    nested: {
      "a.b": {
        "c.d": "deep-value",
      },
    },
  };

  it("extrait une valeur via des crochets avec guillemets simples ou doubles", () => {
    assert.equal(
      getByDotPath(sampleManifest, "dependencies['@acme/design-tokens']"),
      "^2.1.0"
    );
    assert.equal(
      getByDotPath(sampleManifest, 'dependencies["@acme/design-tokens"]'),
      "^2.1.0"
    );
  });

  it("gère les clés contenant des points lorsqu'elles sont entourées de crochets", () => {
    assert.equal(getByDotPath(sampleManifest, "dependencies['lodash.debounce']"), "~4.0.8");
    assert.equal(getByDotPath(sampleManifest, 'dependencies["pkg.with.dots"]'), "1.2.3");
    assert.equal(getByDotPath(sampleManifest, "nested['a.b']['c.d']"), "deep-value");
  });

  it("accède aux éléments de tableaux et combine tableaux, points et crochets", () => {
    assert.equal(getByDotPath(sampleManifest, "releases[0].version"), "1.0.0");
    assert.equal(getByDotPath(sampleManifest, "releases[1].tags[0]"), "v1.1.0-beta.1");
    assert.equal(getByDotPath(sampleManifest, "releases[0]['version']"), "1.0.0");
  });

  it("retourne undefined pour des chemins inexistants, des index invalides ou des valeurs nulles", () => {
    assert.equal(getByDotPath(sampleManifest, "dependencies['@acme/missing']"), undefined);
    assert.equal(getByDotPath(sampleManifest, "releases[99].version"), undefined);
    assert.equal(getByDotPath(sampleManifest, "releases[-1].version"), undefined);
    assert.equal(getByDotPath(sampleManifest, "releases[0].version.sub"), undefined);
    assert.equal(getByDotPath(null, "dependencies['@acme/design-tokens']"), undefined);
    assert.equal(getByDotPath("not-an-object", "dependencies['@acme/design-tokens']"), undefined);
  });

  it("retourne l'objet racine si le chemin est vide", () => {
    assert.deepEqual(getByDotPath(sampleManifest, ""), sampleManifest);
    assert.deepEqual(getByDotPath(sampleManifest, "   "), sampleManifest);
  });

  it("normalise les plages semver et conserve les SHA1 courts/longs", () => {
    assert.equal(
      normalizeVersionToRef("^1.4.2", { strategy: "semver-tag", addPrefix: "v" }),
      "v1.4.2"
    );
    assert.equal(
      normalizeVersionToRef("a1b2c3d", { strategy: "smart-ref", addPrefix: "v" }),
      "a1b2c3d"
    );
  });
});
