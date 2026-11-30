import { defineConfig, type Plugin } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { studioManifestPlugin } from "../studio/manifest-plugin.ts";

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SITE_DIR, "..");
const PLAYER = path.join(REPO_ROOT, "src", "player", "index.ts");
const CORE_INDEX = path.join(REPO_ROOT, "src", "core", "index.ts");

/**
 * The browser player only needs the runtime parser, not the authoring validator and linter. Give the
 * player the same slim core the published `dist/wisp.player.min.js` uses (build/runtime-core.ts), so
 * the pages carry the real player's weight. Studio imports the full core directly and keeps it.
 */
function slimPlayerCore(): Plugin {
  return {
    name: "wisp-site-slim-player-core",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || importer.split("?")[0] !== PLAYER) return null;
      const resolved = path.resolve(path.dirname(PLAYER), source);
      if (resolved === CORE_INDEX || `${resolved}.ts` === CORE_INDEX) return path.join(REPO_ROOT, "build", "runtime-core.ts");
      return null;
    },
  };
}

// Static site build for GitHub Pages. A relative base means the same output
// works at a domain root and under a project sub-path such as /wisp/.
// site/copy-site-assets.mjs then moves the landing page to the root and the
// gallery to showcase.html.
export default defineConfig({
  root: REPO_ROOT,
  base: "./",
  plugins: [slimPlayerCore(), studioManifestPlugin(REPO_ROOT)],
  build: {
    outDir: path.join(REPO_ROOT, "dist", "site"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        landing: path.join(SITE_DIR, "index.html"),
        main: path.join(REPO_ROOT, "index.html"),
        baby: path.join(REPO_ROOT, "examples", "baby", "index.html"),
        hello: path.join(REPO_ROOT, "examples", "hello", "index.html"),
        studio: path.join(REPO_ROOT, "studio", "index.html"),
      },
    },
  },
});
