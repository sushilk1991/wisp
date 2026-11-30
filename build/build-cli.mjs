#!/usr/bin/env node
/**
 * Bundle the CLI ahead of time so `bin/wisp.mjs` starts in plain Node instead of
 * transforming TypeScript through tsx on every call.
 *
 *   node build/build-cli.mjs            (also: pnpm build:cli)
 *
 * Output: `dist/cli/wisp.mjs` (the entry), its lazily imported chunks, and
 * `dist/cli/manifest.json` (the source files the bundle was built from, so `bin/wisp.mjs`
 * can tell when it is stale, plus the esbuild metafile that test/cli/bundle.test.ts reads). `dist/cli/` sits at the
 * same depth as `src/cli/`, so paths the CLI resolves relative to `import.meta.url`
 * (`../..` = the package root) stay correct. Packages stay external: they resolve from
 * the checkout's node_modules and the heavy ones (the canvas binding, the MCP SDK, font
 * and SVG parsers) are imported lazily by the commands that need them.
 *
 * Writes are atomic (temp file + rename), so concurrent CLI calls never see half a file, and
 * chunks stay on disk for a day after the last build that used them.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEsbuild } from "./load-esbuild.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CLI_OUT_DIR = join(ROOT, "dist", "cli");
export const CLI_BUNDLE = join(CLI_OUT_DIR, "wisp.mjs");
export const CLI_MANIFEST = join(CLI_OUT_DIR, "manifest.json");
const KEEP_MS = 24 * 60 * 60 * 1000;

/** The version in the root package.json, compiled into the CLI as `__WISP_VERSION__`. */
function rootVersion() {
  return JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
}

/** Build the bundle; returns sizes and timing. Throws on a build error. */
export async function buildCli({ quiet = false } = {}) {
  const started = Date.now();
  // Stamp the outputs with the build *start* time: a source saved while the build runs
  // is then newer than the bundle and the next call rebuilds.
  const stamp = new Date(started);
  const { build } = await loadEsbuild();
  const result = await build({
    entryPoints: { wisp: join(ROOT, "src", "cli", "main.ts") },
    // Metafile paths are relative to this; the bin may rebuild from any working directory.
    absWorkingDir: ROOT,
    bundle: true,
    // Splitting turns every `await import()` into its own chunk, so a command only loads
    // (and only links the packages of) the code it runs. Without it esbuild would hoist
    // the canvas binding and the MCP SDK into the entry and `validate` would pay for them.
    splitting: true,
    // Flat chunks: code from export/dev/install-skill resolves the package root as `../..`.
    chunkNames: "[name]-[hash]",
    outExtension: { ".js": ".mjs" },
    write: false,
    format: "esm",
    platform: "node",
    target: ["node18"],
    packages: "external",
    // The CLI and the MCP server report this; read with a package.json fallback when the
    // TypeScript sources run unbundled (tests, WISP_CLI=tsx).
    define: { __WISP_VERSION__: JSON.stringify(rootVersion()) },
    metafile: true,
    legalComments: "none",
    logLevel: quiet ? "silent" : "warning",
    outdir: CLI_OUT_DIR,
  });
  // The build script itself counts as a source: changing how the bundle is made remakes it.
  // So does package.json, whose version is compiled in.
  const inputs = [...Object.keys(result.metafile.inputs).filter((p) => !p.includes("node_modules")), "build/build-cli.mjs", "package.json"]
    .map((p) => relative(ROOT, resolve(ROOT, p)))
    .sort()
    .map((path) => ({ path, size: statSync(join(ROOT, path)).size }));
  const entry = result.outputFiles.find((f) => f.path === CLI_BUNDLE);
  if (!entry) throw new Error("esbuild produced no entry");
  mkdirSync(CLI_OUT_DIR, { recursive: true });
  const atomic = (path, data) => {
    const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(tmp, data);
    utimesSync(tmp, stamp, stamp);
    renameSync(tmp, path);
  };
  // Chunks are content-hashed, so an existing one is already right: touch it (so cleanup
  // by age never takes a chunk that is in use again) or write it. Then the manifest, and
  // the entry last: a reader that sees the new entry finds everything it imports.
  const chunks = result.outputFiles.filter((f) => f !== entry);
  for (const f of chunks) {
    if (existsSync(f.path)) { try { utimesSync(f.path, new Date(), new Date()); continue; } catch {} }
    atomic(f.path, f.contents);
  }
  // Long-running processes (`wisp mcp`, `check --watch`, `dev`) import chunks lazily from
  // the build they started with, so a chunk is kept while any build of the last day used it.
  const now = Date.now();
  const chunkNames = chunks.map((f) => basename(f.path));
  let history = [];
  try { history = JSON.parse(readFileSync(CLI_MANIFEST, "utf8")).history ?? []; } catch {}
  history = [{ at: now, chunks: chunkNames }, ...history.filter((h) => now - h.at < KEEP_MS)].slice(0, 200);
  atomic(CLI_MANIFEST, JSON.stringify({ entry: "src/cli/main.ts", inputs, history, metafile: result.metafile }) + "\n");
  atomic(CLI_BUNDLE, entry.contents);
  const keep = new Set([basename(CLI_BUNDLE), basename(CLI_MANIFEST), ...history.flatMap((h) => h.chunks)]);
  for (const name of readdirSync(CLI_OUT_DIR)) {
    if (keep.has(name) || !/\.(mjs|tmp)$/.test(name)) continue;
    const path = join(CLI_OUT_DIR, name);
    try { if (now - statSync(path).mtimeMs > KEEP_MS) rmSync(path, { force: true }); } catch {}
  }
  const bytes = statSync(CLI_BUNDLE).size;
  const chunkBytes = chunks.reduce((n, f) => n + f.contents.length, 0);
  return { bytes, chunkBytes, chunks: chunks.length, inputs: inputs.length, ms: Date.now() - started };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `--if-possible` (the install hook): a failed build is not an install failure, because
  // bin/wisp.mjs falls back to running the TypeScript sources.
  let r;
  try { r = await buildCli(); }
  catch (error) {
    if (!process.argv.includes("--if-possible")) throw error;
    console.warn(`[build:cli] skipped (${error.message.split("\n")[0]}); bin/wisp.mjs will run the sources through tsx`);
    process.exit(0);
  }
  console.log(`[build:cli] ${relative(ROOT, CLI_BUNDLE)} ${(r.bytes / 1024).toFixed(0)} KiB entry + ${r.chunks} lazy chunks ${(r.chunkBytes / 1024).toFixed(0)} KiB, from ${r.inputs} sources in ${r.ms} ms`);
}
