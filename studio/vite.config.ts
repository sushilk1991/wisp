import { defineConfig, type Plugin } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSimsForDoc, findWispDocs, studioManifestPlugin } from "./manifest-plugin.ts";

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(STUDIO_DIR, "..");

function wispStudioPlugin(): Plugin {
  return {
    name: "wisp-studio-server",
    configureServer(server) {
      // Redirect "/" to "/studio/"
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (url === "/" || url.startsWith("/?")) {
          const qs = url.includes("?") ? url.slice(url.indexOf("?")) : "";
          res.statusCode = 302;
          res.setHeader("Location", `/studio/${qs}`);
          res.end();
          return;
        }
        if (url === "/api/docs" || url.startsWith("/api/docs?")) {
          const examplesDir = path.join(REPO_ROOT, "examples");
          const docs = findWispDocs(examplesDir);
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ docs }));
          return;
        }
        if (url === "/api/sims" || url.startsWith("/api/sims?")) {
          const parsedUrl = new URL(url, "http://localhost");
          const docParam = parsedUrl.searchParams.get("doc") ?? "";
          const sims = docParam ? findSimsForDoc(REPO_ROOT, docParam).map((p) => ({ path: p, name: p.split("/").at(-1)! })) : [];
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ sims }));
          return;
        }
        // Prevent browser caching on .wisp.json and .sim.json files so live-reload always gets fresh content
        if (url.includes(".wisp.json") || url.includes(".sim.json")) {
          res.setHeader("Cache-Control", "no-store");
        }
        next();
      });

      // Push live reload notifications over Vite WebSocket when any .wisp.json or .sim.json changes on disk
      server.watcher.on("change", (filePath) => {
        if (filePath.endsWith(".wisp.json")) {
          const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
          server.ws.send("wisp:doc-changed", { path: rel });
        } else if (filePath.endsWith(".sim.json")) {
          const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
          server.ws.send("wisp:sim-changed", { path: rel });
        }
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  root: REPO_ROOT,
  base: command === "build" ? "./" : "/",
  plugins: [wispStudioPlugin(), studioManifestPlugin(REPO_ROOT)],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: path.join(STUDIO_DIR, "dist"),
    rollupOptions: {
      input: path.join(STUDIO_DIR, "index.html"),
    },
  },
}));
