#!/usr/bin/env node
/**
 * Build the publishable npm package into `dist/npm/`.
 *
 *   node build/npm/build.mjs        (also: pnpm build:npm)
 *
 * Produces:
 *   index.js / core.js / canvas.js / player.js   ESM bundles (+ types/**.d.ts)
 *   dist/wisp.player.min.js                      ESM, minified browser player
 *   dist/wisp.player.iife.min.js                 IIFE, minified, global `Wisp`, registers <wisp-player>
 *   lib/cli/wisp.mjs (+ lazy chunks)             the CLI, plain Node ESM (no tsx)
 *   skills/wisp/SKILL.md, docs/*.md, examples/cookbook/, README.md, LICENSE
 *   package.json with exports/types/bin/files/engines
 *
 * The published name lives in PACKAGE_NAME below and nowhere else in the build: the
 * version comes from the root package.json, and the install proof and the workflows read
 * both from the generated dist/npm/package.json.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEsbuild } from "../load-esbuild.mjs";

/** The npm package name. `wisp` on npm is an unrelated project, so the CLI also answers to `wisp-anim`. */
export const PACKAGE_NAME = "wisp-anim";

const REPOSITORY = "sushilk1991/wisp";
const HOMEPAGE = "https://sushilk1991.github.io/wisp/";

const { build } = await loadEsbuild();

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..", "..");
const OUT = join(PKG_ROOT, "dist", "npm");
const TYPES_TMP = join(OUT, ".types-tmp");

const ROOT_PKG = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));
const VERSION = ROOT_PKG.version;
const SPEC_VERSION = (() => {
  const spec = readFileSync(join(PKG_ROOT, "docs", "SPEC.md"), "utf8");
  return (spec.match(/spec revision (\d+\.\d+\.\d+)/i) ?? spec.match(/revision (\d+\.\d+\.\d+)/i) ?? [])[1] ?? VERSION;
})();

/** Everything the bundles must not swallow: the native canvas binding and the MCP SDK. */
const EXTERNAL = ["@napi-rs/canvas", "@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*"];

const log = (...a) => console.log("[build:npm]", ...a);

function clean() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
}

/**
 * The four library entry points in one build, so the engine they share lands once in
 * `lib/shared/` instead of being copied into each (index.js and core.js are otherwise the
 * same 370 kB).
 */
async function libraryEntries() {
  await build({
    entryPoints: {
      index: join(PKG_ROOT, "src", "index.ts"),
      core: join(PKG_ROOT, "src", "core", "index.ts"),
      canvas: join(PKG_ROOT, "src", "canvas", "index.ts"),
      player: join(PKG_ROOT, "src", "player", "index.ts"),
    },
    outdir: OUT,
    bundle: true,
    splitting: true,
    chunkNames: "lib/shared/[name]-[hash]",
    format: "esm",
    platform: "neutral",
    target: ["es2021"],
    external: EXTERNAL,
    legalComments: "none",
    sourcemap: false,
    logLevel: "warning",
  });
  log("index.js, core.js, canvas.js, player.js (+ lib/shared/)");
}

/**
 * Browser runtime bundles: ESM + IIFE, both minified, for `<script>` and `import`. These are
 * the slim runtime from `build/build-runtime.mjs`, the same files `dist/SIZE.md` measures.
 */
function browserRuntimes() {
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
 * The CLI as a Node bundle with one lazy chunk per command module. It lands in `lib/cli/`
 * because the CLI finds the skill, the docs and the IIFE player relative to
 * `import.meta.url` with `../..`, which from `lib/cli/` is the package root.
 */
async function cli() {
  await build({
    entryPoints: { wisp: join(PKG_ROOT, "src", "cli", "main.ts") },
    outExtension: { ".js": ".mjs" },
    outdir: join(OUT, "lib", "cli"),
    bundle: true,
    splitting: true,
    chunkNames: "[name]-[hash]",
    format: "esm",
    platform: "node",
    target: ["node20"],
    // Only the checkout's `wisp dev` loads Vite (it serves the Studio sources).
    external: [...EXTERNAL, "vite"],
    // `--version` and the MCP server's version (same define as build/build-cli.mjs).
    define: { __WISP_VERSION__: JSON.stringify(VERSION) },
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
  } finally {
    rmSync(tsconfig, { force: true });
  }

  // `.ts` specifiers do not resolve from a published .d.ts.
  const outTypes = join(OUT, "types");
  cpSync(TYPES_TMP, outTypes, { recursive: true });
  rmSync(TYPES_TMP, { recursive: true, force: true });
  let rewritten = 0;
  for (const file of walk(outTypes)) {
    if (!file.endsWith(".d.ts")) continue;
    const before = readFileSync(file, "utf8");
    const after = before
      .replace(/(from\s+["'][^"']+)\.ts(["'])/g, "$1.js$2")
      .replace(/(import\(["'][^"']+)\.ts(["']\))/g, "$1.js$2");
    if (after !== before) {
      writeFileSync(file, after);
      rewritten++;
    }
  }
  log(`types/ (${rewritten} declaration files had .ts specifiers rewritten)`);
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

/**
 * Studio, prebuilt, for `wisp dev` from an installed package: the CLI serves `studio-dist/`
 * with node:http when there is no Vite config beside it. Entry: studio-dist/studio/index.html,
 * its assets beside it in the same layout as dist/studio-static/.
 */
function studio() {
  execFileSync(process.execPath, [join(PKG_ROOT, "build", "build-studio.mjs")], {
    cwd: PKG_ROOT,
    stdio: ["ignore", "ignore", "inherit"],
  });
  const source = join(PKG_ROOT, "dist", "studio-static");
  if (!existsSync(join(source, "studio", "index.html"))) throw new Error("build:studio wrote no studio/index.html");
  cpSync(source, join(OUT, "studio-dist"), { recursive: true });
  const files = [...walk(join(OUT, "studio-dist"))];
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
  log(`studio-dist/ (${files.length} files, ${(bytes / 1024).toFixed(0)} KiB)`);
}

/** Assets the CLI and an agent need at run time. A missing one fails the build. */
function assets() {
  const copies = [
    ["skills/wisp/SKILL.md", "skills/wisp/SKILL.md"],
    ["skills/wisp/RIGGING.md", "skills/wisp/RIGGING.md"],
    ["docs/SPEC.md", "docs/SPEC.md"],
    ["docs/FORMAT.md", "docs/FORMAT.md"],
    ["docs/AUTHORING.md", "docs/AUTHORING.md"],
    ["docs/COOKBOOK.md", "docs/COOKBOOK.md"],
    ["examples/cookbook", "examples/cookbook"],
    ["LICENSE", "LICENSE"],
  ];
  for (const [from, to] of copies) {
    const source = join(PKG_ROOT, from);
    if (!existsSync(source)) throw new Error(`missing ${from}`);
    mkdirSync(dirname(join(OUT, to)), { recursive: true });
    cpSync(source, join(OUT, to), { recursive: true });
  }
  if (existsSync(join(PKG_ROOT, "CHANGELOG.md"))) cpSync(join(PKG_ROOT, "CHANGELOG.md"), join(OUT, "CHANGELOG.md"));
  // The repository README is written for GitHub (relative links, GIFs); npmjs.com gets its own.
  const readme = readFileSync(join(HERE, "README.md"), "utf8")
    .replaceAll("{{name}}", PACKAGE_NAME)
    .replaceAll("{{version}}", VERSION)
    .replaceAll("{{spec}}", SPEC_VERSION)
    .replaceAll("{{homepage}}", HOMEPAGE)
    .replaceAll("{{repository}}", REPOSITORY);
  writeFileSync(join(OUT, "README.md"), readme);
  log("README.md, LICENSE, skills/, docs/, examples/cookbook/");
}

/** The published manifest: runtime dependencies only, explicit exports, no dev surface. */
function manifest() {
  const pkg = {
    name: PACKAGE_NAME,
    version: VERSION,
    description:
      "Interactive vector animation an AI agent can write: art, timeline clips, a state machine and pointer interactivity in one readable JSON file, with a CLI that checks it and a 40 kB web player.",
    keywords: [
      "animation",
      "interactive",
      "vector",
      "state-machine",
      "canvas",
      "web-component",
      "player",
      "rive",
      "lottie",
      "ai-agent",
      "mcp",
      "cli",
    ],
    homepage: HOMEPAGE,
    bugs: { url: `https://github.com/${REPOSITORY}/issues` },
    repository: { type: "git", url: `git+https://github.com/${REPOSITORY}.git` },
    license: "MIT",
    type: "module",
    exports: {
      ".": { types: "./types/index.d.ts", default: "./index.js" },
      "./core": { types: "./types/core/index.d.ts", default: "./core.js" },
      "./canvas": { types: "./types/canvas/index.d.ts", default: "./canvas.js" },
      "./player": { types: "./types/player/index.d.ts", default: "./player.js" },
      "./types": { types: "./types/core/types.d.ts" },
      "./dist/*": "./dist/*",
      "./skills/wisp/SKILL.md": "./skills/wisp/SKILL.md",
      "./skills/wisp/RIGGING.md": "./skills/wisp/RIGGING.md",
      "./docs/*": "./docs/*",
      "./package.json": "./package.json",
    },
    main: "./index.js",
    types: "./types/index.d.ts",
    // A bare CDN URL (unpkg.com/<name>, cdn.jsdelivr.net/npm/<name>) serves the <script> player.
    unpkg: "./dist/wisp.player.iife.min.js",
    jsdelivr: "./dist/wisp.player.iife.min.js",
    // Both names run the same CLI: `wisp` inside a project, `wisp-anim` for `npx` without one.
    bin: { [PACKAGE_NAME]: "./lib/cli/wisp.mjs", wisp: "./lib/cli/wisp.mjs" },
    // player.js and the browser bundles register the <wisp-player> element when imported.
    sideEffects: ["./player.js", "./dist/*"],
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
      "studio-dist/",
      "CHANGELOG.md",
    ],
    engines: { node: ">=20" },
    dependencies: {
      // `wisp mcp` only; everything else is bundled.
      "@modelcontextprotocol/sdk": ROOT_PKG.dependencies["@modelcontextprotocol/sdk"],
    },
    optionalDependencies: {
      // The CLI's raster commands (`check --sheet`, `render`, `sheet`, `record`). npm, pnpm and
      // yarn install it by default; optional so a platform without a prebuilt binary can still
      // install the library and the browser bundles, which never load it.
      "@napi-rs/canvas": ROOT_PKG.dependencies["@napi-rs/canvas"],
    },
    publishConfig: { access: "public" },
    wisp: { spec: SPEC_VERSION },
  };
  writeFileSync(join(OUT, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  log(`package.json (${PACKAGE_NAME}@${VERSION}, spec ${SPEC_VERSION})`);
}

function report() {
  const files = [...walk(OUT)];
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
  log(`package ready: ${files.length} files, ${(bytes / 1024).toFixed(0)} KiB unpacked`);
  for (const f of files.sort((a, b) => statSync(b).size - statSync(a).size).slice(0, 6)) {
    log(`  ${relative(OUT, f).padEnd(34)} ${(statSync(f).size / 1024).toFixed(1)} KiB`);
  }
}

clean();
await libraryEntries();
browserRuntimes();
await cli();
types();
studio();
assets();
manifest();
report();
