/**
 * Showcase page. No drawing code: hero + gallery cards are Wisp players;
 * controls are generated from each document's machine.inputs.
 */
import { load, type WispPlayer } from "../src/player/index.ts";
import type { WispDoc, WispInstance } from "../src/core/types.ts";
import { fitTransform } from "../src/canvas/draw.ts";
import { NUMBERS } from "./numbers.ts";
import "./styles.css";
import babySheet from "./assets/baby-sheet.png";

import babyJson from "../examples/baby/baby.wisp.json?raw";
import { GALLERY, PROOF, UI_KIT, type GalleryEntry } from "./manifest.ts";
// Full-screen captures of the same year-in-review file on each platform (stills from the recordings).
import iosShot from "./media/ios-recap.jpg";
import androidShot from "./media/android-recap.jpg";
import kitContracts from "../examples/ui-kit/README.md?url";
import kitSheet from "../examples/ui-kit/out/kit.png?url";

const tours = import.meta.glob<string>("/examples/{baby,mochi}/out/*-tour.mp4", { eager: true, import: "default", query: "?url" });
const sizeReports = import.meta.glob<string>("/dist/SIZE.md", { eager: true, import: "default", query: "?raw" });
const babyDoc = JSON.parse(babyJson) as WispDoc;

declare global {
  interface Window {
    __wisp?: {
      players?: Record<string, WispPlayer>;
      player?: WispPlayer;
      instance?: WispInstance;
    };
  }
}

const players: Record<string, WispPlayer> = {};
window.__wisp = { players };
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
let userPausedAll = reducedMotion;

// ── numbers ──────────────────────────────────────────────────────────────
const setText = (id: string, text: string) => { const el = document.getElementById(id); if (el) el.textContent = text; };
const runtimeRow = sizeReports["/dist/SIZE.md"]?.split("\n").find((line) => line.includes("`dist/wisp.player.min.js`"));
// Decimal kilobytes, rounded, so this page and the landing page print the same figure (README: 34 kB).
const currentBrotliBytes = runtimeRow?.match(/\*\*[\d.]+ KB\*\* \((\d+) B\)/)?.[1];
setText("stat-runtime", `${currentBrotliBytes ? Math.round(Number(currentBrotliBytes) / 1000) : NUMBERS.runtimeBrotliKB} kB`);
setText("stat-conformance", NUMBERS.conformanceTests.toLocaleString("en-US"));
setText("stat-parity", NUMBERS.parityFrames.toLocaleString("en-US"));
setText("stat-baby", `${Math.round(new TextEncoder().encode(babyJson).byteLength / 1024)} KB`);

// live fps meter (this page, this machine)
(() => {
  const el = document.getElementById("fps");
  if (!el) return;
  let frames = 0, last = performance.now();
  const tick = (t: number) => {
    frames++;
    if (t - last >= 1000) { el.textContent = `${Math.round((frames * 1000) / (t - last))} fps`; frames = 0; last = t; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();
(() => {
  for (const name of ["baby", "mochi"]) {
    const src = tours[`/examples/${name}/out/${name}-tour.mp4`];
    if (!src) continue;
    document.querySelector<HTMLVideoElement>(`#${name}-tour`)!.src = src;
    document.getElementById(`${name}-tour-card`)!.hidden = false;
    document.getElementById("tour")!.hidden = false;
  }
  const sheet = document.querySelector<HTMLImageElement>("#baby-sheet"); if (sheet) sheet.src = babySheet;
  document.querySelector<HTMLImageElement>("#ios-shot")!.src = iosShot;
  document.querySelector<HTMLImageElement>("#android-shot")!.src = androidShot;
})();

// ── excerpt with syntax coloring ─────────────────────────────────────────
(() => {
  const el = document.getElementById("excerpt");
  if (!el) return;
  const example = GALLERY.find((entry) => entry.slug === "ghost-wave")!;
  const doc = example.doc;
  document.querySelector<HTMLAnchorElement>("#excerpt-link")!.href = example.sourceUrl;
  const firstClipName = Object.keys(doc.clips ?? {})[0];
  const excerpt = {
    name: doc.name,
    nodes: (doc.nodes ?? []).slice(0, 2),
    clips: firstClipName ? { [firstClipName]: doc.clips![firstClipName] } : undefined,
    machine: doc.machine ? { inputs: doc.machine.inputs, layers: (doc.machine.layers ?? []).map((l) => ({ name: l.name, initial: l.initial, states: Object.fromEntries(Object.entries(l.states).slice(0, 3)), transitions: (l.transitions ?? []).slice(0, 3) })) } : undefined,
  };
  const json = JSON.stringify(excerpt, null, 2);
  const esc = json.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  el.innerHTML = esc.replace(/("(\\u[a-f0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (m, _s, _q, colon) => {
    if (m.startsWith('"')) return colon ? `<span class="k">${m}</span>${colon}` : `<span class="s">${m}</span>`;
    if (m === "true" || m === "false" || m === "null") return `<span class="b">${m}</span>`;
    return `<span class="n">${m}</span>`;
  });
})();

// ── playback management: only visible cards run ──────────────────────────
const visible = new Set<string>();
function applyPlayback(slug: string): void {
  const p = players[slug];
  if (!p) return;
  const should = visible.has(slug) && !userPausedAll;
  if (should && !p.playing) p.play();
  if (!should && p.playing) p.pause();
}
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const slug = (e.target as HTMLElement).dataset["slug"];
    if (!slug) continue;
    if (e.isIntersecting) visible.add(slug); else visible.delete(slug);
    applyPlayback(slug);
  }
}, { rootMargin: "120px" });

document.getElementById("play-all")?.addEventListener("click", () => {
  userPausedAll = false;
  for (const slug of Object.keys(players)) applyPlayback(slug);
  players["hero"]?.play();
});
document.getElementById("pause-all")?.addEventListener("click", () => {
  userPausedAll = true;
  for (const p of Object.values(players)) p.pause();
});

// ── hero ─────────────────────────────────────────────────────────────────
const MOOD_BUTTON_STATE: Record<string, string> = { cry: "cry", love: "love", no: "no", flail: "flail", laugh: "laugh", surprise: "surprise", calm: "idle" };
async function startHero(): Promise<void> {
  const canvas = document.getElementById("hero-canvas") as HTMLCanvasElement;
  const player = await load(babyDoc, canvas, { pointer: "window" });
  players["hero"] = player;
  window.__wisp = { players, player, instance: player.instance };
  const btns = [...document.querySelectorAll<HTMLButtonElement>(".hero button[data-fire]")];
  const sync = (mood: string) => btns.forEach((b) => b.setAttribute("aria-pressed", String(MOOD_BUTTON_STATE[b.dataset["fire"]!] === mood)));
  sync(player.instance.states()["mood"] ?? "idle");
  player.on("statechange", (e) => { if (e.type === "statechange" && e.layer === "mood") sync(e.to); });
  btns.forEach((b) => b.addEventListener("click", () => {
    player.fire(b.dataset["fire"]!);
    if (!player.playing) { userPausedAll = false; player.play(); }
  }));
  const stage = document.getElementById("hero-stage") as HTMLElement;
  stage.dataset["slug"] = "hero";
  observer.observe(stage);
  new ResizeObserver(() => player.resize()).observe(stage);
}

// ── gallery cards ────────────────────────────────────────────────────────
function studioUrl(srcPath: string): string {
  // The hosted Studio sits next to this page at studio/ in every build.
  return new URL(`studio/?doc=${encodeURIComponent(srcPath)}`, new URL("./", window.location.href)).href;
}
function firstSentence(s?: string): string {
  if (!s) return "";
  const i = s.indexOf(". ");
  return (i > 0 ? s.slice(0, i + 1) : s).trim();
}

function kitPreviews(title: string): string {
  const preview = (surface: "dark" | "light") => `
    <div class="stagebox" data-surface="${surface}">
      <canvas aria-label="${title} on a ${surface} surface"></canvas>
      <span class="surface-label" aria-hidden="true">${surface === "dark" ? "Dark" : "Light"}</span>
    </div>`;
  return `<div class="kit-previews">${preview("dark")}${preview("light")}</div>`;
}

function connectDraggablePreview(canvas: HTMLCanvasElement, player: WispPlayer, artboard: WispDoc["artboard"]): void {
  const instance = player.instance;
  let activePointer: number | undefined;
  function point(event: PointerEvent): [number, number] {
    const box = canvas.getBoundingClientRect();
    const [scale, , , , offsetX, offsetY] = fitTransform(artboard.width, artboard.height, box.width, box.height);
    const x = (event.clientX - box.left - offsetX) / scale;
    const y = (event.clientY - box.top - offsetY) / scale;
    return [Math.max(0, Math.min(artboard.width, x)), Math.max(0, Math.min(artboard.height, y))];
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (activePointer !== undefined || !event.isPrimary || event.button !== 0) return;
    activePointer = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    instance.pointerDown(...point(event));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId === activePointer) instance.pointerMove(...point(event));
  });
  const release = (event: PointerEvent) => {
    if (event.pointerId !== activePointer) return;
    activePointer = undefined;
    // The artwork listens for up on the artboard. Keep a captured release within its bounds.
    instance.pointerUp(...point(event));
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", (event) => {
    if (event.pointerId !== activePointer) return;
    activePointer = undefined;
    instance.pointerCancel();
    instance.setInput("_dragging", false);
  });
}

async function startCard(entry: GalleryEntry, grid: HTMLElement, paired = false): Promise<void> {
  const card = document.createElement("article");
  card.className = "card";
  card.dataset["slug"] = entry.slug;
  card.innerHTML = `
    ${paired ? kitPreviews(entry.title) : `<div class="stagebox"><canvas aria-label="${entry.title} animation"></canvas></div>`}
    <div class="body">
      <h3>${entry.title}</h3>
      <p class="blurb"></p>
      <p class="note-line" hidden></p>
      <div class="controls"></div>
      <div class="links">
        <a href="${entry.sourceUrl}" target="_blank" rel="noopener">Source JSON</a>
        ${paired ? "" : `<a href="${studioUrl(entry.srcPath)}" target="_blank" rel="noopener">Open in Studio</a>`}
      </div>
    </div>`;
  card.querySelector(".blurb")!.textContent = entry.blurb ?? (firstSentence(entry.doc.description) || entry.doc.name);
  if (entry.note) {
    const note = card.querySelector(".note-line") as HTMLElement;
    note.textContent = entry.note;
    note.hidden = false;
  }
  if (entry.extraLink) {
    const a = document.createElement("a");
    a.href = entry.extraLink.href; a.target = "_blank"; a.rel = "noopener";
    a.textContent = entry.extraLink.label;
    card.querySelector(".links")!.appendChild(a);
  }
  grid.appendChild(card);

  const previews: { slug: string; player: WispPlayer; target: HTMLElement }[] = [];
  try {
    for (const stage of card.querySelectorAll<HTMLElement>(".stagebox")) {
      const surface = stage.dataset["surface"];
      const slug = surface ? `${entry.slug}-${surface}` : entry.slug;
      const canvas = stage.querySelector("canvas")!;
      const draggable = entry.slug === "kit-slider";
      const player = await load(entry.doc, canvas, {
        pointer: draggable ? "none" : paired ? "canvas" : "window", autoplay: false, maxPixelRatio: 1.5,
      });
      if (draggable) connectDraggablePreview(canvas, player, entry.doc.artboard);
      const target = paired ? stage : card;
      target.dataset["slug"] = slug;
      previews.push({ slug, player, target });
    }
  } catch (err) {
    previews.forEach(({ player }) => player.destroy());
    const message = document.createElement("span");
    message.className = "err";
    message.textContent = `Failed to load: ${err instanceof Error ? err.message : String(err)}`;
    card.querySelector(".controls")!.append(message);
    return;
  }
  for (const { slug, player, target } of previews) {
    players[slug] = player;
    observer.observe(target);
  }
  renderControls(entry, card.querySelector(".controls")!, previews, paired);
}

function renderControls(
  entry: GalleryEntry,
  controls: HTMLElement,
  previews: readonly { slug: string; player: WispPlayer }[],
  paired: boolean,
): void {
  const primary = previews[0]!.player;
  const resumeVisible = () => previews.forEach(({ slug }) => applyPlayback(slug));

  const inputs = Object.entries(entry.doc.machine?.inputs ?? {})
    .filter(([name, def]) => !name.startsWith("_") && !def.note?.startsWith("internal:"));
  if (!inputs.length) {
    const span = document.createElement("span");
    span.style.color = "var(--muted)"; span.style.fontSize = "0.85rem";
    span.textContent = "pointer-driven — move your cursor";
    controls.appendChild(span);
  }
  type InputValue = number | boolean | string;
  const onInput = (name: string, update: (value: InputValue) => void) => {
    for (const { player } of previews) {
      player.on("input", (event) => {
        if (event.type !== "input" || event.name !== name) return;
        for (const { player: other } of previews) {
          if (other !== player && other.instance.getInput(name) !== event.value) other.set(name, event.value);
        }
        update(event.value);
      });
    }
  };
  for (const [name, def] of inputs) {
    if (def.type === "trigger") {
      const b = document.createElement("button");
      b.type = "button"; b.className = "small"; b.textContent = name;
      b.addEventListener("click", () => {
        previews.forEach(({ player }) => player.fire(name));
        resumeVisible();
      });
      controls.appendChild(b);
    } else if (def.type === "bool") {
      const b = document.createElement("button");
      b.type = "button"; b.className = "small"; b.textContent = name;
      const syncBtn = (value: InputValue) => b.setAttribute("aria-pressed", String(Boolean(value)));
      b.addEventListener("click", () => {
        primary.set(name, !primary.instance.getInput(name));
        resumeVisible();
      });
      onInput(name, syncBtn);
      syncBtn(primary.instance.getInput(name) ?? false);
      controls.appendChild(b);
    } else if (def.type === "string") {
      // Text the host passes in (a name, a title): a text field, never a slider.
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "text"; input.spellcheck = false; input.autocomplete = "off";
      if (def.maxLength !== undefined) input.maxLength = def.maxLength;
      input.setAttribute("aria-label", name);
      input.style.width = "8.5rem";
      input.addEventListener("input", () => {
        for (const { player } of previews) player.set(name, input.value);
        resumeVisible();
      });
      onInput(name, (value) => { if (document.activeElement !== input) input.value = String(value); });
      input.value = String(primary.instance.getInput(name) ?? def.default ?? "");
      label.append(name, input);
      controls.appendChild(label);
    } else {
      const min = def.min ?? 0;
      const max = def.max ?? (Number.isInteger(def.default) && (def.default ?? 0) > 1 ? (def.default as number) : name === "tab" ? 2 : 1);
      const unbounded = paired && def.max === undefined;
      const step = unbounded || name === "tab" ||
        (Number.isInteger(min) && Number.isInteger(max) && max - min > 1 && max - min <= 10) ? 1 : 0.01;
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = unbounded ? "number" : "range";
      input.min = String(min);
      if (!unbounded) input.max = String(max);
      input.step = String(step);
      input.setAttribute("aria-label", name);
      const display = document.createElement("span");
      const syncNumber = (value: InputValue) => {
        input.value = String(value);
        display.textContent = input.value;
      };
      input.addEventListener("input", () => {
        if (!Number.isFinite(input.valueAsNumber)) return;
        primary.set(name, input.valueAsNumber);
        resumeVisible();
      });
      onInput(name, syncNumber);
      syncNumber(primary.instance.getInput(name) ?? def.default ?? min);
      label.append(name, input);
      if (!unbounded) label.append(display);
      controls.appendChild(label);
    }
  }
}

document.querySelector<HTMLAnchorElement>("#kit-contracts")!.href = kitContracts;
document.querySelector<HTMLAnchorElement>("#kit-sheet")!.href = kitSheet;
void startHero().catch((err) => console.error("hero failed", err));
const galleryGrid = document.getElementById("gallery-grid")!;
const kitGrid = document.getElementById("kit-grid")!;
for (const entry of GALLERY) void startCard(entry, galleryGrid);
const proofGrid = document.getElementById("proof-grid");
if (proofGrid) for (const entry of PROOF) void startCard(entry, proofGrid);
for (const entry of UI_KIT) void startCard(entry, kitGrid, true);
