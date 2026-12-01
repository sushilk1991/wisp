#!/usr/bin/env node
// Copies everything the built pages fetch at runtime into dist/site/:
// every example document and sim script (Studio opens them by path), plus
// docs/media. Vite already bundles assets imported from source; these are
// the files addressed by relative URL at runtime.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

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
// The synth's audio demo loads the copied player and its sibling document by relative URL.
const synthDemo = "examples/synth/play.html";
fs.copyFileSync(path.join(root, synthDemo), path.join(out, synthDemo));
copyTree(path.join(root, "docs", "media"), "docs/media", () => true);
// Phone recordings and posters. The landing page sets a <video>'s src only once it nears the viewport,
// so these are addressed by URL at runtime rather than bundled.
copyTree(path.join(root, "site", "media"), "media", (n) => /\.(mp4|jpg)$/.test(n));

// The landing page is built from site/index.html, so Vite writes it to dist/site/site/index.html with
// "../" in front of every site-relative URL. Move it to the root, one level up, and the gallery that
// used to be the root page (index.html at the repository root) to showcase.html beside it. The gallery
// stays in the same folder, so none of its relative URLs change.
const showcase = path.join(out, "showcase.html");
fs.renameSync(path.join(out, "index.html"), showcase);
// Move each site page beside the landing page.
for (const from of ["index.html", "embed.html", "lesson-cast.html"]) {
  const src = path.join(out, "site", from);
  const html = fs.readFileSync(src, "utf8").replace(/(\s(?:href|src|content|data-root|poster)=")\.\.\//g, "$1./");
  if (/\s(?:href|src|poster)="\.\.\//.test(html)) throw new Error(`copy-site-assets: site/${from} still has a ../ URL`);
  fs.writeFileSync(path.join(out, from), html);
  fs.rmSync(src);
}
fs.rmdirSync(path.join(out, "site"));

// The embedding page's web examples run their snippets verbatim, and the snippets load the player from
// ./dist/wisp.player.min.js, as in a clone of the repository. Build it fresh and ship it at that path.
// The single-file example is the real export command's output, written here at build time.
execFileSync(process.execPath, [path.join(root, "build", "build-runtime.mjs")], { cwd: root, stdio: "inherit" });
fs.mkdirSync(path.join(out, "dist"), { recursive: true });
fs.copyFileSync(path.join(root, "dist", "wisp.player.min.js"), path.join(out, "dist", "wisp.player.min.js"));
const exportJob = JSON.parse(fs.readFileSync(path.join(root, "site", "embed-export.json"), "utf8"));
execFileSync(process.execPath, [path.join(root, "bin", "wisp.mjs"), "export", exportJob.doc, "--html", path.join(out, exportJob.html)], { cwd: root, stdio: "inherit" });
// A fixed, unhashed name: social previews fetch it by absolute URL.
fs.copyFileSync(path.join(root, "site", "og.png"), path.join(out, "og.png"));

// GitHub Pages runs Jekyll by default, which drops underscore-prefixed files.
fs.writeFileSync(path.join(out, ".nojekyll"), "");

console.log(`copy-site-assets: ${copied} files, ${(bytes / 1024).toFixed(0)} KB → dist/site/`);
