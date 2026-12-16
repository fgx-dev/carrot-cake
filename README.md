# Release Notes Generator

Outil CLI modulaire en TypeScript conçu pour automatiser la génération de notes de version multi-dépôts à partir d'un dépôt Git racine. Il analyse les commits entre deux références (`from` → `to`) et descend récursivement dans les **submodules Git** ainsi que dans les **fichiers manifestes** (`package.json`, fichiers de versions, etc.).

## Sommaire de la documentation

* **[`README.md`](README.md)** : Présentation générale, installation rapide et premier lancement.
* **[`docs/configuration.md`](docs/configuration.md)** : Référence complète de configuration (`repositories`, `profiles`, règles `submodule` et `file`, chemins JSON/Regex, stratégies `versionToRef`).
* **[`docs/utilisation-cli.md`](docs/utilisation-cli.md)** : Guide détaillé des options CLI, formats de sortie (`markdown`, `json`, `--dry-run`), codes de sortie (`0`, `1`, `2`, `3`) et intégration CI/CD.
* **[`docs/tests-et-architecture.md`](docs/tests-et-architecture.md)** : Architecture modulaire (`src/`), exécution et écriture des tests avec `node:test`, et guide de dépannage.

---

## Prérequis et installation

* **Node.js** : version 22+ recommandée (pour le support natif de `node:test` et ESM).
* **Git** : installé et accessible dans le `PATH`.

```bash
npm install
npm run build
```

---

## Démarrage rapide

1. Crée un fichier `release-notes.yaml` à la racine de ton espace de travail :

```yaml
repositories:
  mon-app:
    url: https://example.org/acme/mon-app.git
    localPath: mon-app
  ui-kit:
    url: https://example.org/acme/ui-kit.git
    localPath: ui-kit

profiles:
  default:
    rootRepo: mon-app
    rulesByRepo:
      mon-app:
        - type: submodule
          name: ui-kit
          path: packages/ui-kit
          targetRepo: ui-kit
      ui-kit: []
```

2. Génère les release notes entre deux tags ou SHA1 :

```bash
node dist/cli.js \
  --config release-notes.yaml \
  --profile default \
  --from v1.0.0 \
  --to v1.1.0
```

3. Lance la suite de tests pour vérifier ton environnement :

```bash
npm test
```