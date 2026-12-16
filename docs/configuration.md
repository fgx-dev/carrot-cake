# Guide de configuration

Le générateur accepte un fichier de configuration au format **YAML** (`.yaml`, `.yml`) ou **JSON** (`.json`), spécifié via `--config <chemin>` (par défaut `release-notes.yaml`).

---

## 1. Structure globale

Un fichier de configuration contient deux sections obligatoires :

* `repositories` : catalogue des dépôts Git connus (dépôt racine et dépendances).
* `profiles` : scénarios de génération définissant le dépôt de départ (`rootRepo`) et les règles de parcours (`rulesByRepo`).

```yaml
repositories:
  parent-app:
    url: https://example.org/acme/parent-app.git
    localPath: parent-app
    remote: origin
  ui-kit:
    url: https://example.org/acme/ui-kit.git
    localPath: ui-kit
  design-tokens:
    url: https://example.org/acme/design-tokens.git
    localPath: design-tokens

profiles:
  production:
    rootRepo: parent-app
    splitCommitLimit: 50
    rulesByRepo:
      parent-app:
        - type: submodule
          name: ui-kit
          path: packages/ui-kit
          targetRepo: ui-kit
      ui-kit:
        - type: file
          name: "@acme/design-tokens"
          paths:
            - packages/tokens/package.json
            - package.json
          extract:
            format: json
            path: dependencies['@acme/design-tokens']
          versionToRef:
            strategy: semver-tag
            addPrefix: v
          targetRepo: design-tokens
      design-tokens: []
```

---

## 2. Section `repositories`

Chaque clé de `repositories` est un identifiant logique interne (ex. `parent-app`, `ui-kit`) référencé ensuite par `rootRepo` et `targetRepo`.

| Champ | Requis | Description |
| :--- | :---: | :--- |
| `url` | Oui | URL distante ou chemin local du dépôt Git. |
| `localPath` | Non | Sous-dossier relatif dans `--repos-dir` (ou chemin absolu). Par défaut : la clé du dépôt. |
| `remote` | Non | Nom du remote Git à synchroniser (défaut : `origin`). |

---

## 3. Section `profiles`

| Champ | Requis | Description |
| :--- | :---: | :--- |
| `rootRepo` | Oui | Clé du dépôt racine (doit exister dans `repositories`). |
| `splitCommitLimit` | Non | Seuil d'avertissement lorsque l'historique d'un submodule *split-repo* n'est pas linéaire. |
| `rulesByRepo` | Oui | Dictionnaire associant à chaque clé de dépôt la liste de ses règles de dépendances. |

---

## 4. Règles de dépendances (`rulesByRepo`)

### 4.1 Règle de type `submodule`

Suit un submodule Git déclaré dans le dépôt parent aux révisions `from` et `to` (`git ls-tree -r` et `.gitmodules`).

```yaml
- type: submodule
  name: ui-kit
  path: packages/ui-kit
  targetRepo: ui-kit
```

* `path` : chemin du submodule dans le dépôt parent (défaut : `name`).
* `targetRepo` : clé du dépôt cible dans `repositories`.
* Si l'URL du submodule dans `.gitmodules` change entre `from` et `to` (*split-repo*), l'outil synchronise automatiquement vers la nouvelle URL et ajoute une note explicative dans le rapport.

### 4.2 Règle de type `file`

Extrait une version depuis un fichier suivi par Git (`git show <sha>:<path>`) aux révisions `from` et `to`.

```yaml
- type: file
  name: "@acme/design-tokens"
  paths:
    - packages/tokens/package.json
    - package.json
  extract:
    format: json
    path: dependencies['@acme/design-tokens']
  versionToRef:
    strategy: semver-tag
    addPrefix: v
  targetRepo: design-tokens
```

#### Recherche en cascade (`paths[]`)
L'outil teste chaque chemin de `paths` dans l'ordre, indépendamment pour la révision `from` et la révision `to`. Cela permet de suivre une dépendance même si le manifeste a été déplacé entre deux versions.

#### Extraction JSON (`extract.format: json`)
Le parseur `getByDotPath` supporte :
* les chemins pointés classiques : `version`, `packages.core.version` ;
* les clés contenant `@`, `/` ou `.` entre crochets : `dependencies['@acme/design-tokens']`, `dependencies["lodash.debounce"]` ;
* les index de tableaux : `releases[0].version`.

#### Extraction Regex (`extract.format: regex`)
```yaml
extract:
  format: regex
  pattern: '^APP_VERSION\s*=\s*"?([0-9]+\.[0-9]+\.[0-9]+)"?'
  group: 1
```

---

## 5. Normalisation des versions (`versionToRef`)

| Stratégie | Comportement | Exemple (`raw` → `ref`) |
| :--- | :--- | :--- |
| `semver-tag` | Retire les opérateurs SemVer (`^`, `~`, `>=`, etc.) et applique `stripPrefix` / `addPrefix`. | `^1.4.2` + `addPrefix: v` → `v1.4.2` |
| `exact-tag` | Conserve la valeur extraite sans nettoyage SemVer, en appliquant uniquement les préfixes/templates. | `release-2026.12` → `release-2026.12` |
| `direct-ref` | Utilise la chaîne extraite directement comme référence Git. | `main` → `main` |
| `smart-ref` *(défaut)* | Détecte automatiquement les SHA1 hexadécimaux (7 à 40 caractères) et les laisse intacts ; sinon applique `semver-tag`. | `a1b2c3d` → `a1b2c3d` ; `^2.0.0` → `v2.0.0` |

Tu peux également définir un modèle personnalisé avec `template` en utilisant `{version}` (version nettoyée) ou `{raw}` (valeur brute extraite) :

```yaml
versionToRef:
  strategy: semver-tag
  template: "pkg-core@{version}"
```