import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { studioManifestPlugin } from "../studio/manifest-plugin.ts";

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SITE_DIR, "..");

// Static site build for GitHub Pages. A relative base means the same output
// works at a domain root and under a project sub-path such as /wisp/.
export default defineConfig({
  root: REPO_ROOT,
  base: "./",
  plugins: [studioManifestPlugin(REPO_ROOT)],
  build: {
    outDir: path.join(REPO_ROOT, "dist", "site"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.join(REPO_ROOT, "index.html"),
        baby: path.join(REPO_ROOT, "examples", "baby", "index.html"),
        hello: path.join(REPO_ROOT, "examples", "hello", "index.html"),
        studio: path.join(REPO_ROOT, "studio", "index.html"),
      },
    },
  },
});
