import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(CLI_DIR, "..", "..");
const DEFAULT_SKILL_SOURCE = join(REPO_ROOT, "skills", "wisp");

export interface InstallSkillOptions {
  dir?: string;
  dryRun?: boolean;
  yes?: boolean;
  sourceDir?: string;
}

export interface InstallSkillFilePlan {
  relativePath: string;
  source: string;
  destination: string;
  bytes: number;
  action: "create" | "overwrite";
}

export interface InstallSkillResult {
  dryRun: boolean;
  source: string;
  target: string;
  files: InstallSkillFilePlan[];
}

function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith(`~${sep}`)) {
    return join(homedir(), p.slice(2));
  }
  return p;
}

function collectFiles(dir: string, baseDir = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(abs, baseDir));
    } else if (entry.isFile()) {
      out.push(relative(baseDir, abs));
    }
  }
  return out.sort();
}

/**
 * Copy `skills/wisp/` into a skills directory (default `~/.agents/skills/wisp`).
 * Dry-run is the default unless `yes: true` is passed (and `dryRun: true` always
 * forces dry-run).
 */
export function installSkill(opts: InstallSkillOptions = {}): InstallSkillResult {
  const source = resolve(opts.sourceDir ?? DEFAULT_SKILL_SOURCE);
  if (!existsSync(source)) {
    throw new Error(`Skill source directory not found at "${source}".`);
  }

  const target = opts.dir
    ? resolve(expandHome(opts.dir))
    : join(homedir(), ".agents", "skills", "wisp");

  const dryRun = opts.dryRun === true || opts.yes !== true;

  const relFiles = collectFiles(source);
  const files: InstallSkillFilePlan[] = relFiles.map((rel) => {
    const src = join(source, rel);
    const dst = join(target, rel);
    return {
      relativePath: rel.split(sep).join("/"),
      source: src,
      destination: dst,
      bytes: statSync(src).size,
      action: existsSync(dst) ? "overwrite" : "create",
    };
  });

  if (!dryRun) {
    for (const f of files) {
      mkdirSync(dirname(f.destination), { recursive: true });
      copyFileSync(f.source, f.destination);
    }
  }

  return {
    dryRun,
    source,
    target,
    files,
  };
}
