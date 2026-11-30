import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WispDoc } from "../core/types.ts";

const CLI_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(CLI_DIR, "..", "..");
const IIFE_RUNTIME_PATH = join(REPO_ROOT, "dist", "wisp.player.iife.min.js");

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function safeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

export interface ExportHtmlResult {
  output: string;
  bytes: number;
  docName: string;
}

/**
 * Build a single self-contained HTML file with the Wisp runtime and document inlined.
 */
export function buildStandaloneHtml(doc: WispDoc): string {
  if (!existsSync(IIFE_RUNTIME_PATH)) {
    throw new Error(
      `Standalone runtime bundle not found at "${IIFE_RUNTIME_PATH}". Run "pnpm build:runtime" first.`,
    );
  }
  const runtimeJs = safeInlineScript(readFileSync(IIFE_RUNTIME_PATH, "utf8"));
  const docJson = safeInlineJson(doc);
  const title = escapeHtml(doc.name || "Wisp Animation");
  const desc = doc.description ? escapeHtml(doc.description) : "";

  const triggers = doc.machine?.inputs
    ? Object.entries(doc.machine.inputs)
        .filter(([, def]) => def.type === "trigger")
        .map(([name]) => name)
    : [];

  const aspect = `${doc.artboard.width} / ${doc.artboard.height}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title} — Wisp</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6' fill='none' stroke='%235b8cff' stroke-width='2'/%3E%3Ccircle cx='10.2' cy='6.2' r='2.2' fill='%235b8cff'/%3E%3C/svg%3E" />
<style>
  :root {
    --bg: #111318;
    --panel: #171a22;
    --border: #272c38;
    --text: #e6e9f2;
    --muted: #8e98ad;
    --accent: #5b8cff;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f3f4f7;
      --panel: #ffffff;
      --border: #dadfe9;
      --text: #161a24;
      --muted: #586278;
      --accent: #2f66f5;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    min-height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    font-size: 13px;
  }
  body {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 20px;
    gap: 14px;
  }
  .card {
    width: min(92vw, ${Math.max(360, Math.min(720, doc.artboard.width + 24))}px);
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  .stage-wrap {
    width: 100%;
    aspect-ratio: ${aspect};
    max-height: 72vh;
    position: relative;
    background: var(--bg);
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-top: 1px solid var(--border);
  }
  .title {
    font-weight: 600;
    font-size: 13px;
  }
  .desc {
    color: var(--muted);
    font-size: 12px;
    margin-top: 2px;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  button {
    appearance: none;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    height: 28px;
    padding: 0 10px;
    border-radius: 6px;
    cursor: pointer;
  }
  button:hover { border-color: var(--accent); color: var(--accent); }
  .state-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    color: var(--muted);
  }
</style>
</head>
<body>
  <div class="card">
    <div class="stage-wrap">
      <canvas id="wisp-canvas" aria-label="${title}"></canvas>
    </div>
    <div class="bar">
      <div>
        <div class="title">${title}</div>
        ${desc ? `<div class="desc">${desc}</div>` : ""}
      </div>
      <div class="controls">
        <button id="btn-toggle" type="button">Pause</button>
        ${triggers.map((t) => `<button type="button" data-fire="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join("")}
        <span id="state-pill" class="state-pill"></span>
      </div>
    </div>
  </div>
  <script>${runtimeJs}</script>
  <script>
    (async function () {
      var DOC = ${docJson};
      var canvas = document.getElementById("wisp-canvas");
      var btnToggle = document.getElementById("btn-toggle");
      var statePill = document.getElementById("state-pill");
      var player = await window.Wisp.load(DOC, canvas, {
        autoplay: true,
        fit: "contain",
        pointer: "window",
        reducedMotion: "respect"
      });
      window.__wisp = { player: player, instance: player.instance };

      function syncToggle() {
        btnToggle.textContent = player.playing ? "Pause" : "Play";
      }
      function syncStates() {
        var s = player.instance.states();
        var entries = Object.keys(s).map(function (k) { return k + ":" + s[k]; });
        statePill.textContent = entries.join(" · ");
      }
      syncToggle();
      syncStates();
      player.on("statechange", syncStates);

      btnToggle.addEventListener("click", function () {
        if (player.playing) player.pause();
        else player.play();
        syncToggle();
      });

      document.querySelectorAll("button[data-fire]").forEach(function (b) {
        b.addEventListener("click", function () {
          var name = b.getAttribute("data-fire");
          if (name) {
            player.fire(name);
            if (!player.playing) {
              player.instance.advance(1 / 60);
              player.resize();
              syncStates();
            }
          }
        });
      });

      var ro = new ResizeObserver(function () { player.resize(); });
      ro.observe(canvas.parentElement);
    })();
  </script>
</body>
</html>
`;
}

export function exportHtmlFile(doc: WispDoc, outPath: string): ExportHtmlResult {
  const html = buildStandaloneHtml(doc);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, "utf8");
  return {
    output: outPath,
    bytes: Buffer.byteLength(html, "utf8"),
    docName: doc.name,
  };
}
