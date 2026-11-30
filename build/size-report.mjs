import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const BUILD_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(BUILD_DIR, "..");
const DIST_DIR = path.join(REPO_ROOT, "dist");

const BUNDLES = [
  { file: "wisp.player.min.js", format: "ESM (module)" },
  { file: "wisp.player.iife.min.js", format: "IIFE (global `Wisp` + `<wisp-player>`)" },
];

function kb(bytes) {
  return (bytes / 1024).toFixed(2);
}

export async function generateSizeReport() {
  const rows = [];
  for (const b of BUNDLES) {
    const abs = path.join(DIST_DIR, b.file);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing bundle ${abs}. Run pnpm build:runtime first.`);
    }
    const rawBuf = fs.readFileSync(abs);
    const gzBuf = zlib.gzipSync(rawBuf, { level: 9 });
    const brBuf = zlib.brotliCompressSync(rawBuf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    });
    rows.push({
      file: b.file,
      format: b.format,
      raw: rawBuf.length,
      gzip: gzBuf.length,
      brotli: brBuf.length,
    });
  }

  const lines = [
    "# Wisp Web Runtime Bundle Size",
    "",
    "Measured from `pnpm build:runtime` (player + canvas renderer + core engine, minified; authoring-only lint and long hint tables excluded while keeping validation error codes and JSON-pointer paths).",
    "",
    "| Bundle | Format | Raw | Gzip (9) | Brotli (11) |",
    "| --- | --- | ---: | ---: | ---: |",
    ...rows.map(
      (r) =>
        `| \`dist/${r.file}\` | ${r.format} | ${kb(r.raw)} KB (${r.raw} B) | ${kb(r.gzip)} KB (${r.gzip} B) | **${kb(r.brotli)} KB** (${r.brotli} B) |`,
    ),
    "",
    "",
  ];

  const md = lines.join("\n");
  fs.writeFileSync(path.join(DIST_DIR, "SIZE.md"), md, "utf8");

  console.log("\nWisp Web Runtime Size Report:");
  for (const r of rows) {
    console.log(
      `  dist/${r.file}: ${kb(r.raw)} KB raw / ${kb(r.gzip)} KB gzip / ${kb(r.brotli)} KB brotli`,
    );
  }
  console.log("  wrote dist/SIZE.md\n");
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await generateSizeReport();
}
