/**
 * esbuild ships as a transitive dependency (through vite and tsx) in a pnpm store, so a
 * plain `import "esbuild"` can fail from the repository. Resolve it directly, then through
 * the packages that depend on it.
 */
import { createRequire } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function loadEsbuild() {
  const require = createRequire(import.meta.url);
  try {
    return await import(pathToFileURL(require.resolve("esbuild")).href);
  } catch {}
  // pnpm layout: node_modules/<pkg> -> .pnpm/<pkg>@x/node_modules/<pkg>, and esbuild is a
  // sibling inside the same .pnpm/<pkg>@x/node_modules directory.
  for (const owner of ["vite", "tsx"]) {
    let entry;
    try { entry = realpathSync(require.resolve(`${owner}/package.json`)); } catch { continue; }
    const nested = join(resolve(dirname(entry), ".."), "esbuild", "lib", "main.js");
    if (existsSync(nested)) return await import(pathToFileURL(nested).href);
  }
  throw new Error("esbuild not found — run `pnpm install`");
}
