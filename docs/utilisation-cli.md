# Guide d'utilisation du CLI

Le point d'entrée CLI (`dist/cli.js` ou la commande `release-notes`) génère le rapport sur la sortie standard (`stdout`) et écrit les journaux ou erreurs sur la sortie d'erreur (`stderr`).

---

## 1. Syntaxe et options

```bash
release-notes --config <fichier> --profile <profil> --from <ref> --to <ref> [options]
```

| Option | Obligatoire | Description | Défaut |
| :--- | :---: | :--- | :--- |
| `--config <path>` | Non | Chemin vers le fichier `.yaml`, `.yml` ou `.json`. | `release-notes.yaml` |
| `--profile <name>` | Non | Nom du profil défini dans la configuration. | `default` |
| `--from <ref>` | Oui | Référence Git de départ (tag, branche ou SHA1). | — |
| `--to <ref>` | Oui | Référence Git d'arrivée (tag, branche ou SHA1). | — |
| `--repos-dir <dir>` | Non | Dossier local où sont clonés et synchronisés les dépôts. | `<tmpdir>/release-notes-repos` |
| `--format <fmt>` | Non | Format du rapport : `markdown` ou `json`. | `markdown` |
| `--max-depth <n>` | Non | Profondeur maximale de récursion sur les dépendances. | `10` |
| `--include-unchanged` | Non | Affiche aussi les dépendances dont la révision n'a pas évolué. | `false` |
| `--dry-run` | Non | Génère un aperçu structurel (`[DRY-RUN]`) sans détailler les listes de commits. | `false` |
| `--offline` | Non | Désactive `git fetch` et utilise uniquement les dépôts déjà présents dans `--repos-dir`. | `false` |
| `--verbose` | Non | Affiche la progression détaillée sur `stderr`. | `false` |
| `--help`, `-h` | Non | Affiche l'aide complète et quitte avec le code `0`. | — |

---

## 2. Formats de sortie

### 2.1 Rendu Markdown (`--format markdown`)

Le rapport Markdown organise automatiquement les informations :

1. **En-tête** : profil, dépôt racine, plage de références et SHA1 résolus.
2. **Section `## Breaking Changes`** (si applicable) : collecte récursivement tous les commits cassants (`feat!: ...`, `fix(scope)!: ...` ou `BREAKING CHANGE:`) du dépôt racine et de toutes ses sous-dépendances.
3. **Commits regroupés par type Conventional Commits** :
   * `Fonctionnalités (feat)`
   * `Corrections (fix)`
   * `Refactoring (refactor)`
   * `Autres changements`
4. **Arborescence des dépendances** : chaque dépendance (`submodule` ou `file`) et ses enfants imbriqués disposent de leur propre sous-section hiérarchisée (`###`, `####`, etc.).

### 2.2 Rendu JSON (`--format json`)

Produit un objet `ReleaseReport` structuré, exploitable par un script de publication, un bot Slack/Teams ou un générateur de changelog :

```bash
node dist/cli.js \
  --config release-notes.yaml \
  --profile production \
  --from v1.0.0 \
  --to v1.1.0 \
  --format json > release-report.json
```

### 2.3 Mode prévisualisation (`--dry-run`)

Permet de valider rapidement la résolution des références et l'arbre des dépendances sans afficher la liste complète des commits :

```bash
node dist/cli.js \
  --config release-notes.yaml \
  --profile production \
  --from v1.0.0 \
  --to v1.1.0 \
  --dry-run
```

---

## 3. Codes de sortie

| Code | Signification | Cause fréquente |
| :---: | :--- | :--- |
| `0` | Succès | Rapport généré (ou `--help` affiché). |
| `1` | Erreur fatale (`fatal`) | Fichier de configuration introuvable/mal formé, profil inconnu, option CLI invalide. |
| `2` | Référence non résolue (`unresolved-ref`) | Tag, branche ou SHA1 inexistant dans le dépôt racine ou une dépendance. |
| `3` | Cycle détecté (`cycle`) | Boucle dans `rulesByRepo` (ex. `repo-a` → `repo-b` → `repo-a`). |

---

## 4. Exemple d'intégration CI/CD

```bash
# Génère le fichier RELEASE_NOTES.md et échoue proprement si une ref est invalide
node dist/cli.js \
  --config .github/release-notes.yaml \
  --profile release \
  --from "$PREVIOUS_TAG" \
  --to "$CURRENT_TAG" \
  --repos-dir .cache/release-notes-repos > RELEASE_NOTES.md
```

Conserver le répertoire `--repos-dir` dans le cache de la CI accélère fortement les exécutions suivantes puisque `syncCleanRepo` met uniquement à jour les dépôts existants via `git fetch --prune --prune-tags --force`.