# Architecture et guide des tests

Ce document décrit l'organisation du code source dans `src/`, la stratégie de tests avec le runner natif `node:test` et les solutions aux problèmes courants.

---

## 1. Architecture modulaire

```text
src/
├── types.ts             # Types métier, options CLI, ReleaseReport et ReleaseNotesError
├── config.ts            # Lecture YAML/JSON et validation stricte de la configuration
├── git.ts               # Primitives Git (clone/fetch, rev-list, show, ls-tree, merge-base)
├── extractor.ts         # Parseur JSON (getByDotPath), extraction Regex et normalisation SemVer/SHA1
├── resolver.ts          # Orchestration récursive des commits, submodules, manifestes et cycles
├── formatter.ts         # Mise en forme Markdown (Conventional Commits + Breaking Changes) et JSON
├── cli.ts               # Parseur d'arguments CLI, gestion des flux stdout/stderr et exit codes
├── extractor.test.ts    # Tests unitaires de getByDotPath et normalizeVersionToRef
├── formatter.test.ts    # Tests unitaires du formateur Markdown/JSON, dry-run et Breaking Changes
├── resolver-e2e.test.ts # Test E2E multi-dépôts : parent -> submodule -> package.json -> 3e dépôt
└── cli.test.ts          # Tests d'intégration du processus CLI (--help, --dry-run, codes 0, 1, 2, 3)
```

### Responsabilités clés

* **`git.ts`** : isole tous les appels `child_process.execFile("git", ...)`. Utilise des séparateurs ASCII (`\x1e` et `\x1f`) pour parser `git rev-list` sans ambiguïté sur les messages multilignes.
* **`extractor.ts`** : découpe les chemins JSON complexes (ex. `dependencies['@acme/design-tokens']` ou `releases[0].tags[1]`) et normalise les versions avant résolution Git.
* **`resolver.ts`** : maintient un ensemble `activeStack` des dépôts en cours de traversée pour interrompre immédiatement tout cycle (`ReleaseNotesError("cycle")`, code de sortie `3`).
* **`formatter.ts`** : reste purement fonctionnel (aucun accès disque ni réseau), ce qui facilite les tests unitaires sur des objets `ReleaseReport` synthétiques.

---

## 2. Exécuter les tests

Le projet n'utilise aucun framework de test tiers : tout repose sur `node:test` et `node:assert/strict`.

### Lancer toute la suite

```bash
npm test
```

Cette commande exécute `tsc -p tsconfig.json` pour produire `dist/`, puis lance `node --test dist/**/*.test.js`.

### Lancer un fichier ou un scénario ciblé

```bash
# Un seul fichier de test
node --test dist/extractor.test.js
node --test dist/formatter.test.js
node --test dist/resolver-e2e.test.js
node --test dist/cli.test.js

# Filtrer par nom de test
node --test --test-name-pattern="breaking changes" dist/formatter.test.js
```

### Mesurer la couverture de code

```bash
npm run build && node --test --experimental-test-coverage dist/**/*.test.js
```

---

## 3. Fonctionnement des tests d'intégration Git

Les fichiers `resolver-e2e.test.ts` et `cli.test.ts` créent de véritables dépôts Git éphémères dans `os.tmpdir()` (`fs.mkdtemp`), créent des commits, des tags et des submodules locaux, exécutent le résolveur ou le binaire `dist/cli.js`, puis nettoient systématiquement le répertoire temporaire dans un bloc `finally`.

Pour garantir que Git autorise le clonage local de submodules en environnement de test sans modifier la configuration globale de la machine, les appels Git utilisent `-c protocol.file.allow=always` et `GIT_ALLOW_PROTOCOL=file`.

---

## 4. Dépannage

### Erreur `[unresolved-ref]` (code `2`) sur un dépôt CI *shallow clone*
Si un dépôt présent dans `--repos-dir` a été initialisé avec `--depth 1`, l'historique nécessaire pour résoudre `fromRef..toRef` peut être absent.
* **Solution** : supprime le sous-dossier concerné dans `--repos-dir` pour laisser l'outil effectuer un clone complet, ou exécute `git fetch --unshallow` dans ce dépôt.

### Tag non trouvé malgré sa présence dans `package.json`
Vérifie l'alignement entre le format de version du manifeste et la nomenclature des tags du dépôt cible :
* Si `package.json` indique `"^1.2.0"` et que les tags Git sont nommés `v1.2.0`, configure `strategy: semver-tag` et `addPrefix: v`.
* Si les tags n'ont pas de préfixe `v` (`1.2.0`), omets `addPrefix`.

### Clé JSON contenant un point ou un scope (`@acme/pkg`, `lodash.debounce`)
Une écriture sans crochets comme `dependencies.lodash.debounce` serait interprétée comme deux niveaux imbriqués (`dependencies` → `lodash` → `debounce`).
* **Solution** : entoure la clé de crochets et de guillemets : `dependencies['lodash.debounce']` ou `dependencies['@acme/design-tokens']`.