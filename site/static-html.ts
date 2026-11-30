/**
 * Parts of the landing page that are written into its HTML at build time (and by the dev server), so
 * they read the same with JavaScript off: the size bars, the lamp's test script and the start
 * commands. site/vite.config.ts replaces each `<!--@name-->` marker in site/index.html.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { NATIVE_SIZES, PACKAGE, PLAYER_SIZES, type NativeSize } from "./numbers.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * JSON laid out so no line passes `width` characters (42 keeps the lamp script readable in a 390 px
 * phone's code box): a value stays on one line (with spaces inside
 * braces) when it fits, otherwise its members go one per line. Same data as JSON.stringify; only
 * whitespace differs.
 */
export function formatJson(value: unknown, width = 42, indent = "", prefix = "", suffix = ""): string {
  const flat = oneLine(value);
  if (indent.length + prefix.length + flat.length + suffix.length <= width || value === null || typeof value !== "object") {
    return `${indent}${prefix}${flat}${suffix}`;
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((v, i) => formatJson(v, width, inner, "", i < value.length - 1 ? "," : ""));
    return `${indent}${prefix}[\n${items.join("\n")}\n${indent}]${suffix}`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const items = entries.map(([k, v], i) => formatJson(v, width, inner, `${JSON.stringify(k)}: `, i < entries.length - 1 ? "," : ""));
  return `${indent}${prefix}{\n${items.join("\n")}\n${indent}}${suffix}`;
}
function oneLine(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(oneLine).join(", ")}]`;
  if (value && typeof value === "object") {
    const parts = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${oneLine(v)}`);
    return parts.length ? `{ ${parts.join(", ")} }` : "{}";
  }
  return JSON.stringify(value);
}

export function highlightJson(json: string): string {
  return esc(json).replace(/(&quot;(?:(?!&quot;).)*&quot;)(\s*:)?|-?\d+(?:\.\d+)?/g, (m: string, str?: string, colon?: string) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    return `<span class="n">${m}</span>`;
  });
}

export function lampScriptHtml(repoRoot: string): string {
  const text = readFileSync(path.join(repoRoot, "examples", "cookbook", "toggle-lamp.sim.json"), "utf8");
  return highlightJson(formatJson(JSON.parse(text)));
}

export function barsHtml(): string {
  const max = Math.max(...PLAYER_SIZES.map((s) => s.kb));
  return PLAYER_SIZES.map((s) => `
                <li${s.name === "Wisp" ? ' class="us"' : ""}>
                  <span class="bar-name"><a href="${esc(s.href)}">${esc(s.name)}</a><small>${esc(s.note)}</small></span>
                  <span class="bar-track"><span class="bar" style="--w:${((s.kb / max) * 100).toFixed(2)}%"></span></span>
                  <span class="bar-kb">${s.kb} kB</span>
                </li>`).join("");
}

/** Decimal megabytes or kilobytes, as the size chart writes them. */
export function formatBytes(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.round(n / 1000)} kB`;
}

/**
 * Phone sizes next to Rive, one card per platform in the size chart's visual language. Empty while
 * `NATIVE_SIZES` is null. The bars are scaled per platform to the larger figure, so a platform where Wisp
 * is larger reads that way as plainly as one where it is smaller.
 */
export function nativeSizesHtml(sizes: typeof NATIVE_SIZES = NATIVE_SIZES): string {
  if (!sizes) return "";
  const card = (p: NativeSize) => {
    const rows = [
      { name: "Wisp", us: true, d: p.wisp.downloadBytes, i: p.wisp.installedBytes, note: p.wisp.version },
      { name: "Rive", us: false, d: p.rive.downloadBytes, i: p.rive.installedBytes, note: p.rive.version },
    ];
    const max = Math.max(...rows.flatMap((r) => [r.d, r.i]));
    const bar = (v: number) => `<span class="bar-track"><span class="bar" style="--w:${((v / max) * 100).toFixed(2)}%"></span></span>`;
    const ratio = p.wisp.downloadBytes <= p.rive.downloadBytes
      ? `Wisp adds ${(p.rive.downloadBytes / p.wisp.downloadBytes).toFixed(1)}&times; less to the download`
      : `Wisp adds ${(p.wisp.downloadBytes / p.rive.downloadBytes).toFixed(1)}&times; more to the download`;
    return `
            <figure class="bars native">
              <figcaption><b>${esc(p.platform)}: what an empty app grows by</b> <span>${ratio}</span></figcaption>
              <ul>${rows.map((r) => `
                <li${r.us ? ' class="us"' : ""}>
                  <span class="bar-name">${esc(r.name)}<small>${esc(r.note)} · download, then installed</small></span>
                  <span class="bar-kb">${formatBytes(r.d)}</span>
                  ${bar(r.d)}
                  <span class="bar-sub">${formatBytes(r.i)} installed</span>
                  ${bar(r.i)}
                </li>`).join("")}
              </ul>
              ${p.rive.published ? `<p class="fine">Rive publishes ${formatBytes(p.rive.published.bytes)} for ${esc(p.rive.published.what)} (<a href="${esc(p.rive.published.href)}">source</a>).</p>` : ""}
            </figure>`;
  };
  return `
          <div class="native-sizes card-row">${sizes.platforms.map(card).join("")}
          </div>
          <p class="native-note">Measured ${esc(sizes.measured)} on an empty app, one method for both. Rive's runtime also brings text shaping, audio, layout and a GPU renderer; Wisp's does not. <a href="${esc(sizes.methodHref)}">How it was measured</a>.</p>`;
}

/** The start commands. Never an npm command while the package is unpublished. */
export const START_COMMANDS: readonly string[] = PACKAGE.published
  ? [`npm install ${PACKAGE.name}`]
  : [
    "git clone https://github.com/sushilk1991/wisp.git",
    "cd wisp",
    "pnpm install --frozen-lockfile",
    "pnpm build:runtime",
    "pnpm dev --host 127.0.0.1 --port 5177",
  ];
/** How the page writes a CLI command: from a clone until the package is published. */
export const CLI = PACKAGE.published ? `npx ${PACKAGE.name}` : "./bin/wisp.mjs";

export function installHtml(): string {
  return esc(START_COMMANDS.join("\n"));
}

export function installAfterHtml(): string {
  return PACKAGE.published
    ? "Then follow the README to load an animation onto a canvas."
    : "Then open the showcase at <code>127.0.0.1:5177</code>. An npm package is on the way.";
}

/** Replaces every `<!--@name-->` marker; throws on a marker it does not know, so none ships. */
export function fillLandingHtml(html: string, repoRoot: string): string {
  const parts: Record<string, () => string> = {
    "lamp-script": () => lampScriptHtml(repoRoot),
    bars: barsHtml,
    install: installHtml,
    "install-after": installAfterHtml,
    "start-count": () => String(START_COMMANDS.length === 1 ? "one command" : `${["zero", "one", "two", "three", "four", "five", "six", "seven"][START_COMMANDS.length] ?? START_COMMANDS.length} commands`),
    cli: () => CLI,
    "native-sizes": () => nativeSizesHtml(),
  };
  return html.replace(/<!--@([a-z-]+)-->/g, (_m, name: string) => {
    const fill = parts[name];
    if (!fill) throw new Error(`site/index.html: unknown marker <!--@${name}-->`);
    return fill();
  });
}
