#!/usr/bin/env node
/**
 * Build a publishable npm package into `dist/npm/`.
 *
 * Produces:
 *   index.js / core.js / canvas.js / player.js   ESM bundles (+ .d.ts)
 *   dist/wisp.player.min.js                      ESM, minified
 *   dist/wisp.player.iife.min.js                 IIFE, minified, global `Wisp`
 *   lib/cli/wisp.mjs (+ lazy chunks)             the CLI, plain Node ESM (no tsx)
 *   skills/wisp/SKILL.md, docs/SPEC.md, README.md, LICENSE
 *   package.json with exports/types/bin/files/engines
 *
 * Light by design: esbuild (already a vite dependency) and the TypeScript compiler
 * that the repo already uses. No new toolchain, no bundler config to trust.
 *
 *   node build/npm/build.mjs [--keep-temp]
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";

/**
 * esbuild ships as a transitive dependency (through vite) in a pnpm store, so a plain
 * `import "esbuild"` can fail from this directory. Resolve it, then fall back to
 * vite's own nested copy.
 */
async function loadEsbuild() {
  const require = createRequire(import.meta.url);
  try {
    return await import(pathToFileURL(require.resolve("esbuild")).href);
  } catch {}
  // pnpm layout: node_modules/vite -> .pnpm/vite@x/node_modules/vite, and esbuild is a
  // sibling inside the same .pnpm/<pkg>/node_modules directory.
  const viteEntry = realpathSync(require.resolve("vite"));
  const storeModules = resolve(dirname(viteEntry), "..", "..", ".."); // .../node_modules
  const nested = join(storeModules, "esbuild", "lib", "main.js");
  return await import(pathToFileURL(nested).href);
}

const esbuild = await loadEsbuild();
const { build } = esbuild;

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..", "..");
const OUT = join(PKG_ROOT, "dist", "npm");
const TYPES_TMP = join(OUT, ".types-tmp");

const VERSION = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8")).version ?? "0.1.0";
const SPEC_VERSION = (() => {
  const spec = readFileSync(join(PKG_ROOT, "docs", "SPEC.md"), "utf8");
  return (spec.match(/revision (\d+\.\d+\.\d+)/i) ?? [])[1] ?? VERSION;
})();

/** Everything the platform bundles must not swallow: native, optional, or CLI-only. */
const EXTERNAL = ["@napi-rs/canvas", "@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*"];

const log = (...a) => console.log("[build:npm]", ...a);

function clean() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
}

/** One library entry point as an ESM bundle plus its declarations. */
async function libraryEntry(name, entry) {
  await build({
    entryPoints: [join(PKG_ROOT, entry)],
    outfile: join(OUT, `${name}.js`),
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2021"],
    external: EXTERNAL,
    legalComments: "none",
    sourcemap: false,
    logLevel: "warning",
  });
  log(`${name}.js`);
}

/**
 * Browser runtime bundles: ESM + IIFE, both minified, for `<script>` and `import`.
 * These are the slim runtime produced by `build/build-runtime.mjs` (validation kept,
 * authoring-only lint and long hint tables left out) — the same files `dist/SIZE.md`
 * measures, so the size the docs quote is the size the package ships.
 */
async function browserRuntimes() {
  execFileSync(process.execPath, [join(PKG_ROOT, "build", "build-runtime.mjs")], {
    cwd: PKG_ROOT,
    stdio: ["ignore", "ignore", "inherit"],
  });
  mkdirSync(join(OUT, "dist"), { recursive: true });
  for (const file of ["wisp.player.min.js", "wisp.player.iife.min.js"]) {
    writeFileSync(join(OUT, "dist", file), readFileSync(join(PKG_ROOT, "dist", file)));
  }
  log("dist/wisp.player.min.js, dist/wisp.player.iife.min.js (slim runtime)");
}

/**
 * The CLI as a single Node bundle. It lands in `lib/cli/` because the CLI resolves
 * shared assets (skill, docs, the IIFE runtime) relative to `import.meta.url` with
 * `../..` — from `lib/cli/` that is the package root, which is where we put them.
 */
async function cli() {
  await build({
    entryPoints: { wisp: join(PKG_ROOT, "src", "cli", "main.ts") },
    outExtension: { ".js": ".mjs" },
    outdir: join(OUT, "lib", "cli"),
    bundle: true,
    // One chunk per lazily imported command module: `validate`, `lint` and `sim` never
    // load the canvas binding, the MCP SDK or the font and SVG parsers. Chunks stay flat
    // in lib/cli/ so `../..` from any of them is still the package root.
    splitting: true,
    chunkNames: "[name]-[hash]",
    format: "esm",
    platform: "node",
    target: ["node18"],
    // Only the checkout's `wisp dev` loads Vite.
    external: [...EXTERNAL, "vite"],
    legalComments: "none",
    banner: { js: "#!/usr/bin/env node" },
    logLevel: "warning",
  });
  log("lib/cli/wisp.mjs (+ lazy chunks)");
}

/** Declarations for the four entry points, with `.ts` specifiers rewritten to `.js`. */
function types() {
  const tsconfig = join(OUT, ".tsconfig.npm.json");
  writeFileSync(
    tsconfig,
    JSON.stringify(
      {
        extends: join(PKG_ROOT, "tsconfig.json"),
        compilerOptions: {
          declaration: true,
          emitDeclarationOnly: true,
          outDir: TYPES_TMP,
          rootDir: join(PKG_ROOT, "src"),
          noEmit: false,
          allowImportingTsExtensions: true,
        },
        include: [
          join(PKG_ROOT, "src/index.ts"),
          join(PKG_ROOT, "src/core/**/*.ts"),
          join(PKG_ROOT, "src/canvas/**/*.ts"),
          join(PKG_ROOT, "src/player/**/*.ts"),
        ],
        exclude: [join(PKG_ROOT, "src/**/*.test.ts")],
      },
      null,
      2,
    ),
  );
  const tsc = join(PKG_ROOT, "node_modules", ".bin", "tsc");
  try {
    execFileSync(existsSync(tsc) ? tsc : "tsc", ["-p", tsconfig], { stdio: "inherit", cwd: PKG_ROOT });
  } catch (error) {
    // tsc emits declarations even when a *type* error is reported, and the error may come
    // from code that is still being written elsewhere in the repo. Ship what was emitted and
    // say so loudly instead of failing the package for someone else's in-flight change.
    const emitted = existsSync(TYPES_TMP) && [...walk(TYPES_TMP)].some((f) => f.endsWith(".d.ts"));
    if (!emitted) throw error;
    log("! tsc reported type errors (see above) but declarations were emitted; continuing.");
    log("! report those errors to the code owner — they are not packaging defects.");
  }

  // Publish `types/` with the same shape, but make the files importable by consumers:
  // `.ts` specifiers are not resolvable from a published .d.ts.
  const outTypes = join(OUT, "types");
  rmSync(outTypes, { recursive: true, force: true });
  cpSync(TYPES_TMP, outTypes, { recursive: true });
  let rewritten = 0;
  for (const file of walk(outTypes)) {
    if (!file.endsWith(".d.ts")) continue;
    const before = readFileSync(file, "utf8");
    const after = before.replace(/(from\s+["'][^"']+)\.ts(["'])/g, "$1.js$2").replace(/(import\(["'][^"']+)\.ts(["']\))/g, "$1.js$2");
    if (after !== before) {
      writeFileSync(file, after);
      rewritten++;
    }
  }
  rmSync(TYPES_TMP, { recursive: true, force: true });
  rmSync(tsconfig, { force: true });
  log(`types/ (${rewritten} declaration files had .ts specifiers rewritten)`);
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

/** Assets the CLI and docs need at runtime. */
function assets() {
  const copies = [
    ["skills/wisp/SKILL.md", "skills/wisp/SKILL.md"],
    ["docs/SPEC.md", "docs/SPEC.md"],
    ["docs/FORMAT.md", "docs/FORMAT.md"],
    ["docs/AUTHORING.md", "docs/AUTHORING.md"],
    ["docs/COOKBOOK.md", "docs/COOKBOOK.md"],
    ["README.md", "README.md"],
    ["LICENSE", "LICENSE"],
    ["examples/cookbook", "examples/cookbook"],
  ];
  for (const [from, to] of copies) {
    const source = join(PKG_ROOT, from);
    if (!existsSync(source)) {
      log(`! missing ${from} (skipped)`);
      continue;
    }
    mkdirSync(dirname(join(OUT, to)), { recursive: true });
    cpSync(source, join(OUT, to), { recursive: true });
    log(to);
  }
  // The repo may not carry a LICENSE at the package root; fall back to the repository's.
  if (!existsSync(join(OUT, "LICENSE"))) {
    const repoLicense = resolve(PKG_ROOT, "..", "..", "LICENSE");
    if (existsSync(repoLicense)) {
      cpSync(repoLicense, join(OUT, "LICENSE"));
      log("LICENSE (from the repo root)");
    }
  }
}

/** The published manifest: runtime deps only, explicit exports, no dev surface. */
function manifest() {
  const pkg = {
    name: "wisp-anim",
    version: `${VERSION}`,
    description:
      "Agent-first interactive animation: vector art, timeline clips, a layered state machine and pointer interactivity in one readable JSON document.",
    license: "MIT",
    type: "module",
    // Browser bundles and the CLI are self-contained; only the native raster backend is optional.
    exports: {
      ".": { types: "./types/index.d.ts", default: "./index.js" },
      "./core": { types: "./types/core/index.d.ts", default: "./core.js" },
      "./canvas": { types: "./types/canvas/index.d.ts", default: "./canvas.js" },
      "./player": { types: "./types/player/index.d.ts", default: "./player.js" },
      "./types": { types: "./types/core/types.d.ts", default: "./types/core/types.d.ts" },
      "./skills/wisp/SKILL.md": "./skills/wisp/SKILL.md",
      "./docs/*": "./docs/*",
      "./package.json": "./package.json",
    },
    main: "./index.js",
    types: "./types/index.d.ts",
    bin: { wisp: "./lib/cli/wisp.mjs" },
    sideEffects: false,
    files: [
      "index.js",
      "core.js",
      "canvas.js",
      "player.js",
      "lib/",
      "dist/",
      "types/",
      "skills/",
      "docs/",
      "examples/",
      "README.md",
      "LICENSE",
    ],
    engines: { node: ">=18" },
    dependencies: {
      // `wisp mcp` only; everything else is bundled.
      "@modelcontextprotocol/sdk": "^1.32.2",
    },
    optionalDependencies: {
      // The CLI's raster commands (`render`, `sheet`, `sim` snapshots) need a canvas.
      // The library and the browser bundles work without it.
      "@napi-rs/canvas": "^0.1.60",
    },
    keywords: ["animation", "vector", "state-machine", "interactive", "agent", "canvas", "json"],
    repository: { type: "git", url: "https://github.com/wisp-anim/wisp.git" },
    wisp: { spec: SPEC_VERSION },
  };
  writeFileSync(join(OUT, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  log(`package.json (spec ${SPEC_VERSION})`);
}

function report() {
  const files = [...walk(OUT)].filter((f) => !f.includes("/.types-tmp/"));
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
  log(`package ready: ${files.length} files, ${(bytes / 1024).toFixed(0)} KiB unpacked`);
  for (const f of files.sort((a, b) => statSync(b).size - statSync(a).size).slice(0, 6)) {
    log(`  ${relative(OUT, f).padEnd(34)} ${(statSync(f).size / 1024).toFixed(1)} KiB`);
  }
}

clean();
await libraryEntry("index", "src/index.ts");
await libraryEntry("core", "src/core/index.ts");
await libraryEntry("canvas", "src/canvas/index.ts");
await libraryEntry("player", "src/player/index.ts");
await browserRuntimes();
await cli();
types();
assets();
manifest();
report();
