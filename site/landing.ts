/**
 * The landing page. Every animation is a Wisp player; nothing here draws by hand.
 *
 * Weight is part of the pitch, so this entry does not import the gallery manifest (its eager globs inline
 * every example). Documents are fetched by URL from the copies `copy-site-assets.mjs` ships, and a player
 * is created only when its card comes near the viewport. Players run only while on screen; with reduced
 * motion they draw one still frame and start only when the visitor interacts with that piece.
 */
import { load, type WispPlayer } from "../src/player/index.ts";
import type { WispEvent } from "../src/core/types.ts";
import { PACKAGE, PLAYER_SIZES, REPO_URL } from "./numbers.ts";
import lampScriptText from "../examples/cookbook/toggle-lamp.sim.json?raw";
import studioShot from "../studio/out/19-tweaks-export-light.png";

// ── site paths ───────────────────────────────────────────────────────────
// The page sits at /site/ in the dev server and at the site root once built; data-root says which.
const siteRoot = new URL(document.documentElement.dataset["root"] ?? "./", window.location.href);
const siteUrl = (path: string): string => new URL(path, siteRoot).href;
const studioUrl = (src: string): string => siteUrl(`studio/?doc=${encodeURIComponent(src)}`);
const sourceUrl = (src: string): string => `${REPO_URL}/blob/main/${src}`;

// ── player registry (the e2e spec reads it) ──────────────────────────────
const players: Record<string, WispPlayer> = {};
const registry: { players: Record<string, WispPlayer>; player?: WispPlayer } = { players };
(window as unknown as { __wisp: typeof registry }).__wisp = registry;

const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
/** With reduced motion a player runs only after the visitor has touched that piece. */
const engaged = new Set<string>();
const visible = new Set<string>();
/** Players that must keep running whatever the viewport does (the lamp while its test runs). */
const pinned = new Set<string>();

function applyPlayback(slug: string): void {
  const p = players[slug];
  if (!p) return;
  const should = pinned.has(slug) || (visible.has(slug) && (!reduced || engaged.has(slug)));
  if (should && !p.playing) p.play();
  else if (!should && p.playing) p.pause();
}
function engage(slug: string): void {
  if (!engaged.has(slug)) { engaged.add(slug); applyPlayback(slug); }
}
const playObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const slug = (e.target as HTMLElement).dataset["slug"];
    if (!slug) continue;
    if (e.isIntersecting) visible.add(slug); else visible.delete(slug);
    applyPlayback(slug);
  }
});
function register(slug: string, player: WispPlayer, target: HTMLElement): void {
  players[slug] = player;
  target.dataset["slug"] = slug;
  playObserver.observe(target);
  // Any press on the artwork counts as asking for motion.
  target.addEventListener("pointerdown", () => engage(slug));
}

async function fetchDoc(src: string): Promise<string> {
  const res = await fetch(siteUrl(src));
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  return res.text();
}

// ── hero: Kibo ───────────────────────────────────────────────────────────
async function startHero(): Promise<void> {
  const canvas = document.getElementById("hero-canvas") as HTMLCanvasElement;
  const stage = document.getElementById("hero-stage") as HTMLElement;
  const player = await load(await fetchDoc("examples/mascot/mascot.wisp.json"), canvas, { pointer: "window", autoplay: false });
  registry.player = player;
  register("hero", player, stage);
  // The hero is above the fold by construction: start now rather than a frame later when the
  // visibility observer reports (it still pauses Kibo once scrolled away).
  if (!reduced) player.play();
  performance.mark("wisp:hero-ready");
  const buttons = [...stage.querySelectorAll<HTMLButtonElement>("button[data-mood]")];
  const sync = () => {
    const mood = Number(player.instance.getInput("mood") ?? 0);
    for (const b of buttons) b.setAttribute("aria-pressed", String(Number(b.dataset["mood"]) === mood));
  };
  for (const b of buttons) {
    b.addEventListener("click", () => {
      const mood = Number(b.dataset["mood"]);
      // Pressing the active mood again returns Kibo to idle.
      player.set("mood", Number(player.instance.getInput("mood")) === mood ? 0 : mood);
      engage("hero");
    });
  }
  player.on("input", (e) => { if (e.type === "input" && e.name === "mood") sync(); });
  sync();
  stage.classList.add("ready");
}

// ── what you can ask for ─────────────────────────────────────────────────
type Value = number | boolean | string;
type Control =
  | { kind: "action"; label: string; run: (p: WispPlayer) => void }
  | { kind: "toggle"; label: string; input: string }
  | { kind: "range"; label: string; input: string; min: number; max: number; step: number; format?: (v: number) => string }
  | { kind: "choice"; label: string; input: string; options: readonly (readonly [string, number])[] }
  | { kind: "text"; label: string; input: string; maxLength: number };

interface Piece {
  slug: string;
  src: string;
  /** Artboard size, known up front so the page does not shift when the player arrives. */
  w: number; h: number;
  layout: "wide" | "phone" | "small";
  ask: string;
  blurb: string;
  hint: string;
  pointer: "window" | "canvas";
  controls: Control[];
}

const bump = (input: string, count: number, step = 1) => (p: WispPlayer) => {
  const v = Number(p.instance.getInput(input) ?? 0);
  p.set(input, (((v + step) % count) + count) % count);
};
const randomInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

const PIECES: Piece[] = [
  {
    slug: "mascot-everywhere", src: "examples/mascot/mascot-everywhere.wisp.json", w: 960, h: 540, layout: "wide",
    ask: "A mascot you make once and use everywhere",
    blurb: "One component placed four times: it waves on welcome, thinks while files sync, cheers when the build ships and sulks offline.",
    hint: "Move your pointer; click a mascot to poke it.", pointer: "window",
    controls: [
      { kind: "action", label: "Shuffle moods", run: (p) => { for (const k of ["welcomeMood", "loadingMood", "successMood", "offlineMood"]) p.set(k, randomInt(0, 6)); } },
      { kind: "toggle", label: "Follow pointer", input: "followPointer" },
    ],
  },
  {
    slug: "onboarding", src: "examples/onboarding/onboarding.wisp.json", w: 390, h: 844, layout: "phone",
    ask: "Onboarding for your app",
    blurb: "Three screens, habits that tick themselves off and a celebration. Your app sets one number.",
    hint: "Tap Next in the phone, or pick a page.", pointer: "canvas",
    controls: [{ kind: "choice", label: "Page", input: "page", options: [["1", 0], ["2", 1], ["3", 2]] }],
  },
  {
    slug: "recap", src: "examples/recap/recap.wisp.json", w: 390, h: 844, layout: "phone",
    ask: "A year in review from your users' numbers",
    blurb: "Five story cards that restage themselves from the numbers, name and book your app passes in.",
    hint: "Tap the right side to go on. Type your name.", pointer: "canvas",
    controls: [
      { kind: "text", label: "Name", input: "name", maxLength: 40 },
      { kind: "action", label: "Next card", run: bump("card", 5) },
      { kind: "choice", label: "Theme", input: "theme", options: [["Dusk", 0], ["Paper", 1], ["Citrus", 2]] },
    ],
  },
  {
    slug: "cluster", src: "examples/cluster/cluster.wisp.json", w: 960, h: 480, layout: "wide",
    ask: "A dashboard driven by live numbers",
    blurb: "The instrument cluster of an imaginary e-scooter. The needle settles like a real one and the digits never jump.",
    hint: "Drag the throttle on the right edge, or use the controls.", pointer: "canvas",
    controls: [
      { kind: "range", label: "Speed", input: "speed", min: 0, max: 60, step: 1, format: (v) => `${v} km/h` },
      { kind: "choice", label: "Mode", input: "mode", options: [["Eco", 0], ["City", 1], ["Boost", 2]] },
      { kind: "toggle", label: "Night", input: "night" },
      { kind: "action", label: "Warning", run: (p) => p.fire("warn") },
    ],
  },
  {
    slug: "tidepool", src: "examples/hud/tidepool.wisp.json", w: 960, h: 540, layout: "wide",
    ask: "A HUD for your game",
    blurb: "Oxygen and hull bars with a damage trail, a harpoon drum that ratchets per shot and a radial tool wheel.",
    hint: "Press and drag on the scene to open the tool wheel.", pointer: "canvas",
    controls: [
      { kind: "action", label: "Take a hit", run: (p) => { p.set("hull", Math.max(10, Number(p.instance.getInput("hull")) - 22)); p.fire("hit"); } },
      { kind: "action", label: "Fire", run: (p) => { p.set("fire", true); setTimeout(() => p.set("fire", false), 650); } },
      { kind: "action", label: "Reload", run: (p) => p.fire("reload") },
      { kind: "range", label: "Oxygen", input: "oxygen", min: 0, max: 100, step: 1, format: (v) => `${v}%` },
    ],
  },
  {
    slug: "mochi", src: "examples/mochi/mochi.wisp.json", w: 720, h: 480, layout: "wide",
    ask: "A character that reacts",
    blurb: "Mochi watches the ball of yarn, which is your pointer. Bring it close and she bats at it. Leave her and she dozes off.",
    hint: "Move your pointer over the scene; click to pounce.", pointer: "window",
    controls: [
      { kind: "action", label: "Pounce", run: (p) => p.fire("pounce") },
      { kind: "action", label: "Yawn", run: (p) => p.fire("yawn") },
    ],
  },
  {
    slug: "landing-hero", src: "examples/landing-hero/landing-hero.wisp.json", w: 640, h: 360, layout: "wide",
    ask: "A hero for your website",
    blurb: "A sky drifting from twilight to dawn, four layers of parallax that follow the pointer, and a shooting star.",
    hint: "Move your pointer; click the sky.", pointer: "window",
    controls: [
      { kind: "action", label: "Shooting star", run: (p) => p.fire("shoot") },
      { kind: "toggle", label: "Sky cycle", input: "cycle" },
    ],
  },
  {
    slug: "bar-chart", src: "examples/charts/bar-chart.wisp.json", w: 480, h: 300, layout: "small",
    ask: "Charts that draw themselves",
    blurb: "Bars and live labels driven by five numbers from your app.",
    hint: "Click the chart to replay it.", pointer: "canvas",
    controls: [
      { kind: "action", label: "New numbers", run: (p) => { for (let i = 0; i < 5; i++) p.set(`v${i}`, randomInt(12, 98)); } },
      { kind: "action", label: "Replay", run: (p) => p.fire("replay") },
    ],
  },
];

const KIT = [
  { slug: "kit-like", src: "examples/ui-kit/like-button.wisp.json", label: "Like button" },
  { slug: "kit-toggle", src: "examples/ui-kit/toggle.wisp.json", label: "Toggle" },
  { slug: "kit-download", src: "examples/ui-kit/download-button.wisp.json", label: "Download button" },
  { slug: "kit-checkbox", src: "examples/ui-kit/checkbox.wisp.json", label: "Checkbox" },
] as const;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function cardShell(cls: string, ask: string, blurb: string, hint: string, links: string): HTMLElement {
  const card = document.createElement("article");
  card.className = `tile ${cls}`;
  card.innerHTML = `
    <div class="tile-stage"></div>
    <div class="tile-body">
      <h3><span class="ask-label">Ask for</span> ${esc(ask)}</h3>
      <p class="blurb">${esc(blurb)}</p>
      <div class="controls" role="group" aria-label="${esc(ask)} controls"></div>
      <p class="tile-foot"><span class="hint">${esc(hint)}</span>${links}</p>
    </div>`;
  return card;
}

function pieceCard(piece: Piece): HTMLElement {
  const links = `<span class="tile-links"><a href="${esc(studioUrl(piece.src))}">Open in Studio</a><a href="${esc(sourceUrl(piece.src))}">Source</a></span>`;
  const card = cardShell(`tile-${piece.layout}`, piece.ask, piece.blurb, piece.hint, links);
  card.id = `piece-${piece.slug}`;
  const stage = card.querySelector<HTMLElement>(".tile-stage")!;
  stage.innerHTML = `<canvas role="img" aria-label="${esc(piece.ask)}: live animation"></canvas>`;
  // A phone's canvas carries its own ratio inside a padded frame; other stages take the artboard's.
  if (piece.layout === "phone") stage.querySelector("canvas")!.style.aspectRatio = `${piece.w} / ${piece.h}`;
  else stage.style.aspectRatio = `${piece.w} / ${piece.h}`;
  return card;
}

function kitCard(): HTMLElement {
  const links = `<span class="tile-links"><a href="${esc(siteUrl("showcase.html#ui-kit"))}">All nine</a></span>`;
  const card = cardShell("tile-small tile-kit", "Interactive components", "A like button, a toggle, a download button and a checkbox that draws its tick.", "Click each one.", links);
  card.id = "piece-ui-kit";
  const stage = card.querySelector<HTMLElement>(".tile-stage")!;
  stage.classList.add("kit");
  stage.innerHTML = KIT.map((k) => `<div class="kit-cell"><canvas role="img" aria-label="${esc(k.label)}: click it"></canvas></div>`).join("");
  card.querySelector(".controls")!.remove();
  return card;
}

function renderControls(piece: Piece, player: WispPlayer, root: HTMLElement): void {
  const syncers = new Map<string, (v: Value) => void>();
  const touched = () => engage(piece.slug);
  for (const c of piece.controls) {
    if (c.kind === "action") {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.textContent = c.label;
      b.addEventListener("click", () => { c.run(player); touched(); });
      root.append(b);
    } else if (c.kind === "toggle") {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip toggle"; b.textContent = c.label;
      b.addEventListener("click", () => { player.set(c.input, !player.instance.getInput(c.input)); touched(); });
      syncers.set(c.input, (v) => b.setAttribute("aria-pressed", String(Boolean(v))));
      root.append(b);
    } else if (c.kind === "choice") {
      const group = document.createElement("span");
      group.className = "seg"; group.setAttribute("role", "group"); group.setAttribute("aria-label", c.label);
      const bs = c.options.map(([label, value]) => {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.setAttribute("aria-label", `${c.label} ${label}`);
        b.addEventListener("click", () => { player.set(c.input, value); touched(); });
        group.append(b);
        return [b, value] as const;
      });
      syncers.set(c.input, (v) => bs.forEach(([b, value]) => b.setAttribute("aria-pressed", String(Math.round(Number(v)) === value))));
      root.append(group);
    } else if (c.kind === "range") {
      const label = document.createElement("label");
      label.className = "range";
      const input = document.createElement("input");
      input.type = "range"; input.min = String(c.min); input.max = String(c.max); input.step = String(c.step);
      const out = document.createElement("output");
      input.addEventListener("input", () => { player.set(c.input, input.valueAsNumber); touched(); });
      syncers.set(c.input, (v) => {
        input.value = String(v);
        out.textContent = c.format ? c.format(Math.round(Number(v))) : String(v);
      });
      label.append(c.label, input, out);
      root.append(label);
    } else {
      const label = document.createElement("label");
      label.className = "text";
      const input = document.createElement("input");
      input.type = "text"; input.maxLength = c.maxLength; input.spellcheck = false; input.autocomplete = "off";
      input.addEventListener("input", () => { player.set(c.input, input.value); touched(); });
      syncers.set(c.input, (v) => { if (document.activeElement !== input) input.value = String(v); });
      label.append(c.label, input);
      root.append(label);
    }
  }
  for (const [name, sync] of syncers) sync(player.instance.getInput(name) ?? "");
  player.on("input", (e: WispEvent) => {
    if (e.type === "input") syncers.get(e.name)?.(e.value as Value);
  });
}

async function mountPiece(piece: Piece, card: HTMLElement): Promise<void> {
  const canvas = card.querySelector("canvas")!;
  const player = await load(await fetchDoc(piece.src), canvas, { pointer: piece.pointer, autoplay: false, maxPixelRatio: 2 });
  register(piece.slug, player, card.querySelector<HTMLElement>(".tile-stage")!);
  renderControls(piece, player, card.querySelector<HTMLElement>(".controls")!);
  card.classList.add("ready");
}

async function mountKit(card: HTMLElement): Promise<void> {
  const cells = [...card.querySelectorAll<HTMLElement>(".kit-cell")];
  await Promise.all(KIT.map(async (k, i) => {
    const player = await load(await fetchDoc(k.src), cells[i]!.querySelector("canvas")!, { pointer: "canvas", autoplay: false, maxPixelRatio: 2 });
    register(k.slug, player, cells[i]!);
  }));
  card.classList.add("ready");
}

function failed(card: HTMLElement, err: unknown): void {
  console.error("piece failed", err);
  const p = document.createElement("p");
  p.className = "err";
  p.textContent = "This animation did not load. Reload the page, or open it in Studio.";
  card.querySelector(".tile-body")!.prepend(p);
}

/** Creates players only as their cards approach the viewport. */
const mountObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    mountObserver.unobserve(e.target);
    const card = e.target as HTMLElement;
    const mount = mounts.get(card);
    mounts.delete(card);
    mount?.().catch((err) => failed(card, err));
  }
}, { rootMargin: "600px 0px" });
const mounts = new Map<Element, () => Promise<void>>();

function buildBento(): void {
  const bento = document.getElementById("bento")!;
  const cards = new Map(PIECES.map((p) => [p.slug, pieceCard(p)]));
  const kit = kitCard();
  // Reading order: the mascot and the two phone pieces, then the wide pieces, then the small ones.
  const order = ["mascot-everywhere", "onboarding", "recap", "cluster", "tidepool", "mochi", "landing-hero", "ui-kit", "bar-chart"];
  for (const slug of order) {
    const card = slug === "ui-kit" ? kit : cards.get(slug)!;
    bento.append(card);
    const piece = PIECES.find((p) => p.slug === slug);
    mounts.set(card, piece ? () => mountPiece(piece, card) : () => mountKit(card));
  }
}

// ── the lamp test ────────────────────────────────────────────────────────
interface SimStep {
  at: number;
  click?: [number, number];
  expect?: { states?: Record<string, string>; values?: Record<string, { lt?: number; gt?: number }> };
}
async function startLamp(): Promise<void> {
  const script = JSON.parse(lampScriptText) as { seed?: number; until: number; steps: SimStep[] };
  const canvas = document.getElementById("lamp-canvas") as HTMLCanvasElement;
  const stage = canvas.parentElement as HTMLElement;
  const lampDoc = await fetchDoc("examples/cookbook/toggle-lamp.wisp.json");
  let player = await load(lampDoc, canvas, { pointer: "canvas", autoplay: false });
  register("lamp", player, stage);
  const run = document.getElementById("lamp-run") as HTMLButtonElement;
  const list = document.getElementById("lamp-checks")!;
  const describe = (e: NonNullable<SimStep["expect"]>) => [
    ...Object.entries(e.states ?? {}).map(([layer, state]) => `${layer} is ${state}`),
    ...Object.entries(e.values ?? {}).map(([path, op]) => op.lt !== undefined ? `${path} < ${op.lt}` : `${path} > ${op.gt}`),
  ].join(", ");

  run.addEventListener("click", async () => {
    run.disabled = true;
    list.replaceChildren();
    // A fresh instance, so the test starts from the document's initial state like `wisp sim` does. It
    // must not rest while the script runs: a settled lamp would stop its clock before the next step.
    player.destroy();
    // No pointer while the script runs: a visitor's click would change what is being checked.
    player = await load(lampDoc, canvas, { pointer: "none", autoplay: false, rest: false, seed: script.seed });
    players["lamp"] = player;
    const inst = player.instance;
    const rows = new Map(script.steps.filter((s) => s.expect).map((s) => {
      const li = document.createElement("li");
      li.textContent = `at ${s.at.toFixed(1)} s: ${describe(s.expect!)}`;
      list.append(li);
      return [s, li] as const;
    }));
    let next = 0;
    let passed = 0;
    engage("lamp");
    // Scrolling the lamp away must not pause it halfway through the script.
    pinned.add("lamp");
    player.play();
    // The player runs on the page's clock; each step applies on the first frame at or after its time.
    await new Promise<void>((done) => {
      const tick = () => {
        while (next < script.steps.length && script.steps[next]!.at <= inst.time) {
          const s = script.steps[next++]!;
          if (s.click) { inst.pointerDown(...s.click); inst.pointerUp(...s.click); }
          if (s.expect) {
            const ok = Object.entries(s.expect.states ?? {}).every(([l, st]) => inst.states()[l] === st)
              && Object.entries(s.expect.values ?? {}).every(([path, op]) => {
                const v = Number(inst.value(path));
                return (op.lt === undefined || v < op.lt) && (op.gt === undefined || v > op.gt);
              });
            const li = rows.get(s)!;
            li.classList.add(ok ? "pass" : "fail");
            li.prepend(ok ? "✓ " : "✗ ");
            if (ok) passed++;
          }
        }
        if (inst.time < script.until && player.playing) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    pinned.delete("lamp");
    const summary = document.createElement("li");
    const all = passed === rows.size && next === script.steps.length;
    summary.className = all ? "sum pass" : "sum fail";
    summary.textContent = all ? `sim ok · ${passed} expects` : `sim did not pass · ${passed} of ${rows.size} expects`;
    list.append(summary);
    // Back to a player that rests when nothing moves.
    player.destroy();
    player = await load(lampDoc, canvas, { pointer: "canvas", autoplay: false });
    players["lamp"] = player;
    applyPlayback("lamp");
    run.disabled = false;
    run.textContent = "Run it again";
  });
}

function highlightJson(json: string): string {
  const safe = json.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return safe.replace(/("(?:\\u[a-f0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|-?\d+(?:\.\d+)?/g, (m: string, str?: string, colon?: string) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    return `<span class="n">${m}</span>`;
  });
}

// ── size bars ────────────────────────────────────────────────────────────
function renderBars(): void {
  const ul = document.getElementById("bars")!;
  const max = Math.max(...PLAYER_SIZES.map((s) => s.kb));
  ul.innerHTML = PLAYER_SIZES.map((s) => `
    <li class="${s.name === "Wisp" ? "us" : ""}">
      <span class="bar-name"><a href="${esc(s.href)}">${esc(s.name)}</a><small>${esc(s.note)}</small></span>
      <span class="bar-track"><span class="bar" style="--w:${((s.kb / max) * 100).toFixed(2)}%"></span></span>
      <span class="bar-kb">${s.kb} kB</span>
    </li>`).join("");
}

// ── get started ──────────────────────────────────────────────────────────
function renderInstall(): void {
  const cmds = document.getElementById("install-cmds")!;
  const after = document.getElementById("install-after")!;
  if (PACKAGE.published) {
    cmds.textContent = `npm install ${PACKAGE.name}`;
    after.innerHTML = `Then follow the README to load an animation onto a canvas.`;
    document.getElementById("install-note")!.textContent = "Add the player to your app:";
  } else {
    cmds.textContent = [
      "git clone https://github.com/sushilk1991/wisp.git",
      "cd wisp",
      "pnpm install --frozen-lockfile",
      "pnpm build:runtime",
      "pnpm dev --host 127.0.0.1 --port 5177",
    ].join("\n");
    after.innerHTML = `Then open the showcase at <code>127.0.0.1:5177</code>. Ship an animation with <code>dist/wisp.player.min.js</code> and its JSON file. An npm package is on the way.`;
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
    b.addEventListener("click", async () => {
      const text = document.getElementById(b.dataset["copy"]!)?.textContent ?? "";
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = "Copied";
      } catch {
        b.textContent = "Select and copy";
      }
      setTimeout(() => { b.textContent = "Copy"; }, 1600);
    });
  }
}

// ── go ───────────────────────────────────────────────────────────────────
const hero = startHero().catch((err) => console.error("hero failed", err));
buildBento();
renderBars();
renderInstall();
document.getElementById("lamp-script")!.innerHTML = highlightJson(lampScriptText.trim());
(document.getElementById("studio-img") as HTMLImageElement).src = studioShot;
// The lamp is the first player below the hero section; create it lazily like the cards.
mounts.set(document.getElementById("lamp-canvas")!.parentElement!, startLamp);
// The hero goes first; only then do the cards near the viewport start fetching their documents.
void hero.then(() => { for (const el of mounts.keys()) mountObserver.observe(el); });
// Absolute Studio links, resolved for wherever the site is hosted.
for (const a of document.querySelectorAll<HTMLAnchorElement>("a[href*='studio/?doc=']")) {
  const doc = new URL(a.href).searchParams.get("doc");
  if (doc) a.href = studioUrl(doc);
}
