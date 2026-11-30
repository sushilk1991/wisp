#!/usr/bin/env node
// Primary CLI entry: run it directly (./bin/wisp.mjs <command> …) so failing
// commands print only Wisp's own diagnostics — `pnpm wisp` wraps failures in
// an extra ERR_PNPM/ELIFECYCLE line. `pnpm -s wisp …` is the quiet wrapper.
// Runs the TypeScript CLI through tsx so there is no build step.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// Resolve symlinks (e.g. a linked `wisp` bin) back to the real package root.
let selfPath = fileURLToPath(import.meta.url);
try { selfPath = realpathSync(selfPath); } catch { /* keep unresolved path */ }
const root = join(dirname(selfPath), "..");
const tsx = join(root, "node_modules", ".bin", "tsx");
if (!existsSync(tsx)) {
  console.error(`wisp: tsx not found at ${tsx} — run "pnpm install" in ${root} first.`);
  process.exit(2);
}
const r = spawnSync(tsx, [join(root, "src", "cli", "main.ts"), ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
