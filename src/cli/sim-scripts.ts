/**
 * Which sim scripts belong to which document. `wisp check`, the MCP server and Studio's example index
 * all use this one rule, so a document is never offered another document's test script.
 */
import { readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const DOC_EXT = ".wisp.json";
const SIM_EXT = ".sim.json";

/**
 * The sim scripts that belong to a document: `*.sim.json` beside it or in `sim/` beside
 * it. A script belongs to the document whose name is the longest prefix of its own
 * (`mascot-everywhere-demo` → `mascot-everywhere`, `onboarding.nav` → `onboarding`).
 * A script that names no document (`sim/moods.sim.json`) belongs to the document named
 * like its folder (`baby/baby.wisp.json`), or to the folder's only document.
 */
export function findSimScripts(docPath: string): string[] {
  const dir = dirname(resolve(docPath));
  const base = basename(docPath).endsWith(DOC_EXT) ? basename(docPath).slice(0, -DOC_EXT.length) : basename(docPath).replace(/\.json$/, "");
  const list = (d: string, ext: string) => {
    try { return readdirSync(d).filter((f) => f.endsWith(ext)).sort(); } catch { return []; }
  };
  const docs = list(dir, DOC_EXT).map((f) => f.slice(0, -DOC_EXT.length));
  if (!docs.includes(base)) docs.push(base);
  const owner = (stem: string): string | null => {
    let best: string | null = null;
    for (const d of docs) {
      const matches = stem === d || stem.startsWith(`${d}-`) || stem.startsWith(`${d}.`);
      if (matches && (!best || d.length > best.length)) best = d;
    }
    return best;
  };
  const fallback = docs.includes(basename(dir)) ? basename(dir) : docs.length === 1 ? docs[0]! : null;
  const out: string[] = [];
  for (const d of [dir, join(dir, "sim")]) {
    for (const f of list(d, SIM_EXT)) {
      if ((owner(f.slice(0, -SIM_EXT.length)) ?? fallback) === base) out.push(join(d, f));
    }
  }
  return out;
}
