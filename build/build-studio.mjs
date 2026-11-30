#!/usr/bin/env node
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), "..");
const defaultOutDir = join(root, "dist", "studio-static");

export async function buildStaticStudio({ outDir = defaultOutDir } = {}) {
  await build({
    configFile: join(root, "studio", "vite.config.ts"),
    // The packaged HTTP server uses Studio's existing document polling.
    define: { "import.meta.env.DEV": "true" },
    build: { outDir, emptyOutDir: true },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  await buildStaticStudio();
  console.log("Prebuilt Wisp Studio written to dist/studio-static/");
}
