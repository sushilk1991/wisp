import { defineConfig, type Plugin } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { studioManifestPlugin } from "../studio/manifest-plugin.ts";
import { fillLandingHtml } from "./static-html.ts";
import { fillEmbedHtml } from "./embed-html.ts";
import { fillLessonCastHtml } from "./lesson-cast-html.ts";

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

/** Writes the landing page's build-time parts (size bars, lamp script, start commands) into its HTML. */
function landingHtml(): Plugin {
  const page = path.join(SITE_DIR, "index.html");
  return {
    name: "wisp-site-landing-html",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        return path.resolve(ctx.filename) === page ? fillLandingHtml(html, REPO_ROOT) : html;
      },
    },
  };
}

/** Writes the embedding page's code blocks (from site/embed-snippets.ts) into its HTML. */
function embedHtml(): Plugin {
  const page = path.join(SITE_DIR, "embed.html");
  return {
    name: "wisp-site-embed-html",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        return path.resolve(ctx.filename) === page ? fillEmbedHtml(html, REPO_ROOT) : html;
      },
    },
  };
}

function lessonCastHtml(): Plugin {
  const page = path.join(SITE_DIR, "lesson-cast.html");
  return {
    name: "wisp-site-lesson-cast-html",
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        return path.resolve(ctx.filename) === page ? fillLessonCastHtml(html, REPO_ROOT) : html;
      },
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
  plugins: [slimPlayerCore(), landingHtml(), embedHtml(), lessonCastHtml(), studioManifestPlugin(REPO_ROOT)],
  // The React example on the embedding page imports the player the way its readers would: from the
  // file `pnpm build:runtime` writes (or the package, once published). Here that resolves to the
  // player's source, the code the min.js is built from. JSX in site/embed/*.jsx uses React's automatic
  // runtime.
  resolve: {
    alias: [{ find: /^(\.\/dist\/wisp\.player\.min\.js|wisp-anim\/player)$/, replacement: PLAYER }],
  },
  esbuild: { jsx: "automatic" },
  build: {
    outDir: path.join(REPO_ROOT, "dist", "site"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        landing: path.join(SITE_DIR, "index.html"),
        embed: path.join(SITE_DIR, "embed.html"),
        lessonCast: path.join(SITE_DIR, "lesson-cast.html"),
        main: path.join(REPO_ROOT, "index.html"),
        baby: path.join(REPO_ROOT, "examples", "baby", "index.html"),
        hello: path.join(REPO_ROOT, "examples", "hello", "index.html"),
        studio: path.join(REPO_ROOT, "studio", "index.html"),
      },
    },
  },
});
