import { defineConfig, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(STUDIO_DIR, "..");

function findWispDocs(dir: string, relBase = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "out" || entry.name === "node_modules" || entry.name.startsWith(".")) {
      continue;
    }
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...findWispDocs(abs, rel));
    } else if (entry.name.endsWith(".wisp.json")) {
      results.push(rel);
    }
  }
  return results;
}

function findSimsForDoc(docRelPath: string): { path: string; name: string }[] {
  const clean = docRelPath.replace(/^\/+/, "");
  const absDoc = path.resolve(REPO_ROOT, clean);
  if (!absDoc.startsWith(REPO_ROOT + path.sep)) return [];
  const docDir = path.dirname(absDoc);
  const dirs = [docDir, path.join(docDir, "sim")];
  const seen = new Set<string>();
  const out: { path: string; name: string }[] = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".sim.json")) continue;
      const abs = path.join(dir, entry.name);
      const rel = path.relative(REPO_ROOT, abs).split(path.sep).join("/");
      if (seen.has(rel)) continue;
      seen.add(rel);
      const prefix = dir === docDir ? "" : "sim/";
      out.push({ path: rel, name: `${prefix}${entry.name}` });
    }
  }
  out.sort((a, b) => {
    if (a.name.endsWith("tour.sim.json") && !b.name.endsWith("tour.sim.json")) return -1;
    if (b.name.endsWith("tour.sim.json") && !a.name.endsWith("tour.sim.json")) return 1;
    return a.name.localeCompare(b.name);
  });
  return out;
}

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
          const docs = findWispDocs(examplesDir, "examples").sort((a, b) => {
            if (a === "examples/baby/baby.wisp.json") return -1;
            if (b === "examples/baby/baby.wisp.json") return 1;
            return a.localeCompare(b);
          });
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify({ docs }));
          return;
        }
        if (url === "/api/sims" || url.startsWith("/api/sims?")) {
          const parsedUrl = new URL(url, "http://localhost");
          const docParam = parsedUrl.searchParams.get("doc") ?? "";
          const sims = docParam ? findSimsForDoc(docParam) : [];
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

export default defineConfig({
  root: REPO_ROOT,
  plugins: [wispStudioPlugin()],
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
});
