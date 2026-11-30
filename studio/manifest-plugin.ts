import type { Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import { findSimScripts } from "../src/cli/sim-scripts.ts";

/** A build-time index of every example document and its sim scripts. */
export interface StudioManifest {
  docs: string[];
  sims: Record<string, string[]>;
}

function walk(dir: string, relBase: string, keep: (name: string) => boolean): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) results.push(...walk(abs, rel, keep));
    else if (keep(entry.name)) results.push(rel);
  }
  return results;
}

export function findWispDocs(examplesDir: string): string[] {
  return walk(examplesDir, "examples", (n) => n.endsWith(".wisp.json")).sort((a, b) => {
    if (a === "examples/baby/baby.wisp.json") return -1;
    if (b === "examples/baby/baby.wisp.json") return 1;
    return a.localeCompare(b);
  });
}

/**
 * The sim scripts that belong to one document, by the rule `wisp check` uses (src/cli/sim-scripts.ts).
 * A folder can hold several documents that share one `sim/` directory (the UI kit does); listing
 * every script there offered each document its neighbours' tests, which fail on it.
 */
export function findSimsForDoc(repoRoot: string, docRelPath: string): string[] {
  const clean = docRelPath.replace(/^\/+/, "");
  const absDoc = path.resolve(repoRoot, clean);
  if (!absDoc.startsWith(repoRoot + path.sep)) return [];
  const found = findSimScripts(absDoc).map((p) => path.relative(repoRoot, p).split(path.sep).join("/"));
  return found.sort((a, b) => {
    const at = a.endsWith("tour.sim.json") ? 0 : 1;
    const bt = b.endsWith("tour.sim.json") ? 0 : 1;
    return at - bt || a.localeCompare(b);
  });
}

export function buildStudioManifest(repoRoot: string): StudioManifest {
  const docs = findWispDocs(path.join(repoRoot, "examples"));
  const sims: Record<string, string[]> = {};
  for (const doc of docs) sims[doc] = findSimsForDoc(repoRoot, doc);
  return { docs, sims };
}

/**
 * Emits `studio/studio-manifest.json` in production builds and serves the
 * same JSON in dev, so Studio never depends on a dev-only endpoint.
 */
export function studioManifestPlugin(repoRoot: string): Plugin {
  return {
    name: "wisp-studio-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "studio/studio-manifest.json",
        source: JSON.stringify(buildStudioManifest(repoRoot), null, 2),
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        if (pathname === "/studio/studio-manifest.json") {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(buildStudioManifest(repoRoot)));
          return;
        }
        next();
      });
    },
  };
}
