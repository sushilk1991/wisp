#!/usr/bin/env node
// Copies everything the built pages fetch at runtime into dist/site/:
// every example document and sim script (Studio opens them by path), plus
// docs/media. Vite already bundles assets imported from source; these are
// the files addressed by relative URL at runtime.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist", "site");
if (!fs.existsSync(out)) {
  console.error(`copy-site-assets: ${out} does not exist — run the Vite build first`);
  process.exit(1);
}

let copied = 0;
let bytes = 0;
function copyTree(srcDir, relBase, keep) {
  if (!fs.existsSync(srcDir)) return;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const abs = path.join(srcDir, entry.name);
    const rel = `${relBase}/${entry.name}`;
    if (entry.isDirectory()) copyTree(abs, rel, keep);
    else if (keep(entry.name)) {
      const dest = path.join(out, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(abs, dest);
      copied++;
      bytes += fs.statSync(abs).size;
    }
  }
}

copyTree(path.join(root, "examples"), "examples", (n) => n.endsWith(".wisp.json") || n.endsWith(".sim.json"));
copyTree(path.join(root, "docs", "media"), "docs/media", () => true);

// GitHub Pages runs Jekyll by default, which drops underscore-prefixed files.
fs.writeFileSync(path.join(out, ".nojekyll"), "");

console.log(`copy-site-assets: ${copied} files, ${(bytes / 1024).toFixed(0)} KB → dist/site/`);
