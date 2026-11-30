/**
 * Parts of the landing page that are written into its HTML at build time (and by the dev server), so
 * they read the same with JavaScript off: the size bars, the lamp's test script and the start
 * commands. site/vite.config.ts replaces each `<!--@name-->` marker in site/index.html.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { NATIVE_SIZES, PACKAGE, PLAYER_SIZES, type NativeSize } from "./numbers.ts";
import { COMPOSE_SHORT, PHONE_TODAY, SWIFTUI_SHORT, WEB_ELEMENT, WEB_SHORT } from "./embed-snippets.ts";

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
  return n >= 500_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.round(n / 1000)} kB`;
}

/**
 * Phone sizes next to Rive, one card per platform: a display figure (what the download grows by) over a
 * bar chart like the web one. Empty while `NATIVE_SIZES` is null. Everything is worded from the numbers,
 * so a platform where Wisp is larger says so as plainly as one where it is smaller.
 */
export function nativeSizesHtml(sizes: typeof NATIVE_SIZES = NATIVE_SIZES): string {
  if (!sizes) return "";
  const card = (p: NativeSize) => {
    const rows = [
      { name: "Wisp", us: true, d: p.wisp.downloadBytes, i: p.wisp.installedBytes, note: p.wisp.version },
      { name: "Rive", us: false, d: p.rive.downloadBytes, i: p.rive.installedBytes, note: p.rive.version },
    ];
    const max = Math.max(...rows.flatMap((r) => [r.d, r.i]));
    const w = (v: number) => ((v / max) * 100).toFixed(2);
    // Worded as a share of what Rive adds, never as "N times smaller"; a larger Wisp reads as plainly.
    const share = p.wisp.downloadBytes / p.rive.downloadBytes;
    const pct = Math.round(share * 10) * 10;
    const lede = share > 1.05 ? `About ${Math.round((share - 1) * 100)} percent more than Rive adds`
      : share >= 0.95 ? "About the same as Rive adds"
      : share >= 0.3 && share < 0.36 ? "About a third of what Rive adds"
      : `About ${pct} percent of what Rive adds`;
    return `
            <figure class="bars native">
              <figcaption>
                <span class="native-plat">${esc(p.platform)}</span>
                <span class="native-fig"><b>${formatBytes(p.wisp.downloadBytes)}</b> <span>vs ${formatBytes(p.rive.downloadBytes)}</span></span>
                <span class="native-lede">${lede} to the download of an otherwise empty app.</span>
              </figcaption>
              <ul>${rows.map((r) => `
                <li${r.us ? ' class="us"' : ""}>
                  <span class="bar-name">${esc(r.name)}<small>${esc(r.note)}</small></span>
                  <span class="bar-kb">${formatBytes(r.d)}</span>
                  <span class="bar-track"><span class="bar" style="--w:${w(r.d)}%"></span></span>
                  <span class="bar-sub">${formatBytes(r.i)} once installed</span>
                  <span class="bar-track thin"><span class="bar" style="--w:${w(r.i)}%"></span></span>
                </li>`).join("")}
              </ul>
            </figure>`;
  };
  const listed = sizes.platforms.filter((p) => p.rive.published);
  const listedLine = listed.length
    ? ` Rive's own page lists about ${listed.map((p) => `${(p.rive.published!.bytes / 1_000_000).toFixed(2)} MB`).join(" and ")} for an earlier version (<a href="${esc(listed[0]!.rive.published!.href)}">sizes</a>).`
    : "";
  return `
          <div class="native-sizes card-row">${sizes.platforms.map(card).join("")}
          </div>
          <p class="native-note">Rive's runtime does more for those bytes: text shaping, audio, layout, scripting and a GPU renderer.${listedLine} Measured ${esc(sizes.measured)} on unsigned builds with no physical phone (<a href="${esc(sizes.methodHref)}">method</a>).</p>`;
}

/** One sentence for a "Where it runs" card, or nothing while the size is unmeasured. */
export function platformSizeLine(platform: NativeSize["platform"]): string {
  const p = NATIVE_SIZES?.platforms.find((x) => x.platform === platform);
  return p ? ` It adds about ${formatBytes(p.wisp.downloadBytes)} to an app's download (<a href="#compare">next to Rive</a>).` : "";
}

/**
 * The same year-in-review file three ways: live on this page in a browser frame, and recorded full screen in
 * an iPhone frame and an Android frame. A phone frame appears only once its recording is in site/media/
 * (copied there from platforms/out/showcase); there is never a mock.
 */
export function devicesHtml(repoRoot: string): string {
  const siteDir = path.join(repoRoot, "site");
  const phone = (platform: "ios" | "android", frame: string, caption: string) => {
    const video = `media/${platform}-recap.mp4`;
    const poster = `media/${platform}-recap.jpg`;
    if (!existsSync(path.join(siteDir, video))) return "";
    return `
            <figure class="device device-${platform}">
              <div class="device-screen"><video data-src="./${video}"${existsSync(path.join(siteDir, poster)) ? ` poster="./${poster}"` : ""} muted loop playsinline preload="none" width="393" height="852" aria-label="${esc(`The year-in-review animation running full screen on ${frame}, recorded`)}"></video></div>
              <figcaption><b>${esc(frame)}</b> ${esc(caption)}</figcaption>
            </figure>`;
  };
  return `
          <div class="devices">
            <figure class="device device-web">
              <div class="device-screen" data-slug="device-web"><div class="device-page"><template id="device-web">${WEB_ELEMENT}</template></div></div>
              <figcaption><b>Web</b> live: tap&nbsp;it</figcaption>
            </figure>${phone("ios", "iOS", "recorded on the simulator")}${phone("android", "Android", "recorded on the emulator")}
          </div>`;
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

/**
 * Keeps paths, URLs and flags whole in escaped code: any run without spaces that holds a "-" or "/" is
 * wrapped so a line breaks only at spaces (browsers otherwise break after a hyphen or a slash).
 */
export const keepTokens = (html: string): string => html.replace(/[^\s<>]*[-/][^\s<>]*/g, (m) => `<span class="nw">${m}</span>`);

export function installHtml(): string {
  return keepTokens(esc(START_COMMANDS.join("\n")));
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
    "size-ios": () => platformSizeLine("iOS"),
    devices: () => devicesHtml(repoRoot),
    "snip-web": () => keepTokens(esc(WEB_SHORT)),
    "snip-ios": () => keepTokens(esc(SWIFTUI_SHORT)),
    "snip-android": () => keepTokens(esc(COMPOSE_SHORT)),
    "phone-today": () => esc(PHONE_TODAY),
    "size-android": () => platformSizeLine("Android"),
  };
  return html.replace(/<!--@([a-z-]+)-->/g, (_m, name: string) => {
    const fill = parts[name];
    if (!fill) throw new Error(`site/index.html: unknown marker <!--@${name}-->`);
    return fill();
  });
}
