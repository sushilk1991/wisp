#!/usr/bin/env node
// Primary CLI entry: run it directly (./bin/wisp.mjs <command> …) so failing
// commands print only Wisp's own diagnostics — `pnpm wisp` wraps failures in
// an extra ERR_PNPM/ELIFECYCLE line. `pnpm -s wisp …` is the quiet wrapper.
//
// Runs the ahead-of-time bundle in dist/cli/ (`pnpm build:cli`, also run by
// `pnpm install`) in this process. When a source file is newer than the bundle it
// rebuilds it first (esbuild, ~30 ms); if that is impossible it falls back to running
// the TypeScript through tsx, so a fresh checkout works with no build step.
// WISP_CLI=tsx forces the TypeScript path; WISP_CLI=bundle uses the bundle as it is.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import module from "node:module";

// Resolve symlinks (e.g. a linked `wisp` bin) back to the real package root.
let selfPath = fileURLToPath(import.meta.url);
try { selfPath = realpathSync(selfPath); } catch { /* keep unresolved path */ }
const root = join(dirname(selfPath), "..");
const bundle = join(root, "dist", "cli", "wisp.mjs");
const manifest = join(root, "dist", "cli", "manifest.json");
const mode = process.env.WISP_CLI;

/**
 * The bundle is fresh when every source it was built from is still there, no newer than
 * it and the same size (size catches copies that keep old modification times).
 */
function bundleIsFresh() {
  try {
    const built = statSync(bundle).mtimeMs;
    const { inputs } = JSON.parse(readFileSync(manifest, "utf8"));
    for (const { path, size } of inputs) {
      const st = statSync(join(root, path));
      if (st.mtimeMs > built || st.size !== size) return false;
    }
    return true;
  } catch {
    return false; // missing bundle or manifest, or a source was deleted
  }
}

async function loadRun() {
  if (mode !== "tsx") {
    if (mode === "bundle" || bundleIsFresh()) {
      try { return (await import(pathToFileURL(bundle).href)).run; }
      catch (e) { if (mode === "bundle") throw e; /* a damaged bundle: rebuild it below */ }
    }
    try {
      const { buildCli } = await import(pathToFileURL(join(root, "build", "build-cli.mjs")).href);
      await buildCli({ quiet: true });
      // A fresh URL: a failed import above stays cached under the plain one.
      return (await import(`${pathToFileURL(bundle).href}?built=${Date.now()}`)).run;
    } catch { /* no esbuild or a build error: run the sources instead */ }
  }
  const tsx = join(root, "node_modules", "tsx", "dist", "esm", "api", "index.mjs");
  if (!existsSync(tsx)) {
    console.error(`wisp: no CLI bundle and no tsx in ${root} — run "pnpm install" there first.`);
    process.exit(2);
  }
  const { register } = await import(pathToFileURL(tsx).href);
  register();
  return (await import(pathToFileURL(join(root, "src", "cli", "main.ts")).href)).run;
}

// Cache compiled bytecode between calls (Node 22.1+); a no-op elsewhere.
module.enableCompileCache?.();
const run = await loadRun();
process.exitCode = await run(process.argv.slice(2));
