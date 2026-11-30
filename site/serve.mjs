#!/usr/bin/env node
// Plain static server for proof runs: serves a directory under a URL prefix,
// e.g. `node site/serve.mjs dist/site --prefix /wisp --port 5199`.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const args = process.argv.slice(2);
const dir = path.resolve(args.find((a) => !a.startsWith("--")) ?? "dist/site");
const prefix = (args[args.indexOf("--prefix") + 1] ?? "/").replace(/\/$/, "");
const port = Number(args[args.indexOf("--port") + 1] ?? 5199);

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm",
  ".md": "text/markdown; charset=utf-8", ".wasm": "application/wasm", ".txt": "text/plain",
};

http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (prefix && pathname !== prefix && !pathname.startsWith(`${prefix}/`)) {
    res.writeHead(404).end("not found (outside prefix)");
    return;
  }
  pathname = pathname.slice(prefix.length) || "/";
  if (pathname.endsWith("/")) pathname += "index.html";
  const file = path.join(dir, pathname);
  if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`serving ${dir} at http://127.0.0.1:${port}${prefix}/`));
