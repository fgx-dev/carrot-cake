import os from "node:os";
import path from "node:path";
import { loadConfig } from "./config.js";
import { formatReport } from "./formatter.js";
import { ReleaseResolver } from "./resolver.js";
import {
  ReleaseNotesError,
  type CliOptions,
  type OutputFormat,
} from "./types.js";

function printHelp(): void {
  console.log(`Usage: release-notes [options]

Options:
  --config <path>          Chemin vers le fichier de configuration (défaut: release-notes.yaml)
  --profile <name>         Nom du profil à exécuter (défaut: default)
  --from <ref>             Référence de départ (tag, branche, SHA1)
  --to <ref>               Référence d'arrivée (tag, branche, SHA1)
  --repos-dir <dir>        Répertoire local de cache des dépôts (défaut: <tmpdir>/release-notes-repos)
  --format <fmt>           Format de sortie : markdown | json (défaut: markdown)
  --max-depth <n>          Profondeur maximale de récursion (défaut: 10)
  --include-unchanged      Inclure les dépendances inchangées
  --dry-run                Prévisualiser sans lister le détail des commits
  --offline                Ne pas exécuter git fetch sur les dépôts locaux
  --verbose                Afficher les journaux détaillés sur stderr
  --help, -h               Afficher cette aide

Codes de sortie:
  0  Succès
  1  Erreur fatale / configuration ou arguments invalides
  2  Référence Git introuvable (unresolved-ref)
  3  Cycle de dépendances détecté (cycle)
`);
}

export function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    help: false,
    configPath: "release-notes.yaml",
    profile: "default",
    fromRef: "",
    toRef: "",
    reposDir: path.join(os.tmpdir(), "release-notes-repos"),
    format: "markdown",
    maxDepth: 10,
    includeUnchanged: false,
    dryRun: false,
    offline: false,
    verbose: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--include-unchanged") {
      opts.includeUnchanged = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--offline") {
      opts.offline = true;
    } else if (arg === "--verbose") {
      opts.verbose = true;
    } else if (arg === "--config" && argv[i + 1]) {
      opts.configPath = argv[++i];
    } else if (arg.startsWith("--config=")) {
      opts.configPath = arg.slice("--config=".length);
    } else if (arg === "--profile" && argv[i + 1]) {
      opts.profile = argv[++i];
    } else if (arg.startsWith("--profile=")) {
      opts.profile = arg.slice("--profile=".length);
    } else if (arg === "--from" && argv[i + 1]) {
      opts.fromRef = argv[++i];
    } else if (arg.startsWith("--from=")) {
      opts.fromRef = arg.slice("--from=".length);
    } else if (arg === "--to" && argv[i + 1]) {
      opts.toRef = argv[++i];
    } else if (arg.startsWith("--to=")) {
      opts.toRef = arg.slice("--to=".length);
    } else if (arg === "--repos-dir" && argv[i + 1]) {
      opts.reposDir = argv[++i];
    } else if (arg.startsWith("--repos-dir=")) {
      opts.reposDir = arg.slice("--repos-dir=".length);
    } else if (arg === "--format" && argv[i + 1]) {
      opts.format = argv[++i] as OutputFormat;
    } else if (arg.startsWith("--format=")) {
      opts.format = arg.slice("--format=".length) as OutputFormat;
    } else if (arg === "--max-depth" && argv[i + 1]) {
      opts.maxDepth = Number(argv[++i]);
    } else if (arg.startsWith("--max-depth=")) {
      opts.maxDepth = Number(arg.slice("--max-depth=".length));
    } else {
      throw new ReleaseNotesError("fatal", `Option inconnue ou valeur manquante : ${arg}`);
    }
  }

  if (opts.format !== "markdown" && opts.format !== "json") {
    throw new ReleaseNotesError("fatal", `Format non supporté : ${opts.format}`);
  }

  if (!Number.isInteger(opts.maxDepth) || opts.maxDepth < 1) {
    throw new ReleaseNotesError("fatal", `--max-depth doit être un entier positif`);
  }

  if (!opts.help) {
    if (!opts.fromRef.trim() || !opts.toRef.trim()) {
      throw new ReleaseNotesError("fatal", "Les options --from et --to sont obligatoires");
    }
  }

  return opts;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseCliArgs(argv);
    if (options.help) {
      printHelp();
      return 0;
    }

    if (options.verbose) {
      console.error(`[verbose] Chargement de la configuration : ${options.configPath}`);
    }

    const config = await loadConfig(options.configPath);
    const profile = config.profiles[options.profile];
    if (!profile) {
      throw new ReleaseNotesError("fatal", `Profil "${options.profile}" introuvable`);
    }

    const resolver = new ReleaseResolver(config, options);
    const report = await resolver.resolveReport(options.profile, profile);
    const output = formatReport(report, options.format, options.includeUnchanged, {
      dryRun: options.dryRun,
    });

    console.log(output);
    return 0;
  } catch (err: unknown) {
    if (err instanceof ReleaseNotesError) {
      console.error(`[${err.code}] ${err.message}`);
      return err.exitCode;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[fatal] ${msg}`);
    return 1;
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  main().then((code) => {
    process.exitCode = code;
  });
}
