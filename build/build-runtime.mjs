import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, transformWithEsbuild } from "vite";
import { generateSizeReport } from "./size-report.mjs";

const BUILD_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(BUILD_DIR, "..");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const CORE_INDEX_ABS = path.join(REPO_ROOT, "src/core/index.ts");
const RUNTIME_CORE_ABS = path.join(BUILD_DIR, "runtime-core.ts");
const ENTRY_ABS = path.join(BUILD_DIR, "runtime-entry.ts");

function runtimeAliasPlugin() {
  return {
    name: "wisp-runtime-slim-core",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer) return null;
      const resolved = path.resolve(path.dirname(importer), source);
      if (resolved === CORE_INDEX_ABS || resolved === CORE_INDEX_ABS.replace(/\.ts$/, "")) {
        return RUNTIME_CORE_ABS;
      }
      return null;
    },
  };
}

async function runBuild(format, fileName) {
  await build({
    configFile: false,
    root: REPO_ROOT,
    logLevel: "warn",
    plugins: [runtimeAliasPlugin()],
    build: {
      outDir: DIST_DIR,
      emptyOutDir: false,
      minify: "esbuild",
      sourcemap: false,
      target: "es2022",
      lib: {
        entry: ENTRY_ABS,
        name: "Wisp",
        formats: [format],
        fileName: () => fileName,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Vite lib-mode skips identifier mangling for ES outputs; run full esbuild minify pass on ES only
  if (format === "es") {
    const outPath = path.join(DIST_DIR, fileName);
    const code = fs.readFileSync(outPath, "utf8");
    const min = await transformWithEsbuild(code, fileName, {
      minify: true,
      target: "es2022",
      format: "esm",
      legalComments: "none",
    });
    fs.writeFileSync(outPath, min.code, "utf8");
  }
}

await runBuild("es", "wisp.player.min.js");
await runBuild("iife", "wisp.player.iife.min.js");
await generateSizeReport();
