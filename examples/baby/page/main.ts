/**
 * The baby's page. No drawing code: load the player, wire controls to
 * fire(), listen to statechange/event, expose window.__wisp for tests.
 */
import { load, type WispPlayer } from "../../../src/player/index.ts";
import type { WispInstance } from "../../../src/core/types.ts";
import babyText from "../baby.wisp.json?raw";

declare global {
  interface Window {
    __wisp?: {
      players?: Record<string, WispPlayer>;
      player?: WispPlayer;
      instance?: WispInstance;
    };
    __wispError?: string;
  }
}

const MOODS = ["cry", "love", "no", "flail", "laugh", "surprise", "calm"] as const;
/** trigger -> mood state it should highlight (calm highlights idle). */
const TRIGGER_STATE: Record<string, string> = {
  cry: "cry", love: "love", no: "no", flail: "flail",
  laugh: "laugh", surprise: "surprise", calm: "idle",
};

const canvas = document.getElementById("baby-canvas") as HTMLCanvasElement;
const loading = document.getElementById("loading") as HTMLElement;
const errorBox = document.getElementById("error") as HTMLElement;
const moodPill = document.getElementById("mood-pill") as HTMLElement;
const eventsLine = document.getElementById("events") as HTMLElement;
const pauseBtn = document.getElementById("pause") as HTMLButtonElement;
const moodButtons = [...document.querySelectorAll<HTMLButtonElement>("button[data-fire]")];

function showError(err: unknown): void {
  loading.hidden = true;
  errorBox.hidden = false;
  const message = err instanceof Error ? err.message : String(err);
  window.__wispError = message;
  const diagEl = document.getElementById("error-diagnostics") as HTMLElement;
  const msgEl = document.getElementById("error-message") as HTMLElement;
  const jsonAt = message.indexOf("[");
  if (jsonAt >= 0) {
    msgEl.textContent = message.slice(0, jsonAt).replace(/:\s*$/, ".");
    try {
      const diags = JSON.parse(message.slice(jsonAt)) as { code: string; path: string; message: string; hint?: string }[];
      diagEl.textContent = diags.map((d) => `${d.code} ${d.path}: ${d.message}${d.hint ? `\n  hint: ${d.hint}` : ""}`).join("\n");
      diagEl.hidden = false;
    } catch { msgEl.textContent = message; }
  } else {
    msgEl.textContent = message;
  }
}

function syncPauseButton(player: WispPlayer): void {
  pauseBtn.textContent = player.playing ? "Pause" : "Play";
  pauseBtn.setAttribute("aria-pressed", String(!player.playing));
}

const hint = document.getElementById("hint") as HTMLElement;
let hintTimer: ReturnType<typeof setTimeout> | undefined;
let hintShownThisVisit = false;
function maybeShowCryHint(mood: string): void {
  if (mood !== "cry") {
    hint.hidden = true;
    if (hintTimer) clearTimeout(hintTimer);
    return;
  }
  if (hintShownThisVisit) return;
  hintShownThisVisit = true;
  try {
    if (localStorage.getItem("wisp-baby-cry-hint")) return;
    localStorage.setItem("wisp-baby-cry-hint", "1");
  } catch { /* storage unavailable: the in-memory flag above still applies */ }
  hint.hidden = false;
  hintTimer = setTimeout(() => { hint.hidden = true; }, 6000);
}

function syncMoodUI(mood: string): void {
  moodPill.textContent = mood;
  for (const btn of moodButtons) {
    const trigger = btn.dataset["fire"]!;
    btn.setAttribute("aria-pressed", String(TRIGGER_STATE[trigger] === mood));
  }
}

async function start(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const docUrl = params.get("doc");
  const src = docUrl ?? babyText;
  const player = await load(src, canvas, { pointer: "window" });
  window.__wisp = { player, instance: player.instance };
  loading.hidden = true;

  syncPauseButton(player);
  syncMoodUI(player.instance.states()["mood"] ?? "idle");

  const recent: string[] = [];
  player.on("statechange", (e) => {
    if (e.type === "statechange" && e.layer === "mood") { syncMoodUI(e.to); maybeShowCryHint(e.to); }
  });
  player.on("event", (e) => {
    if (e.type !== "event") return;
    recent.unshift(`${e.name}${e.data !== undefined ? `: ${String(e.data)}` : ""} · ${e.time.toFixed(1)}s`);
    eventsLine.textContent = recent.slice(0, 3).join("   ");
  });

  const fireMood = (trigger: string) => {
    player.fire(trigger);
    if (!player.playing) { player.play(); syncPauseButton(player); }
  };
  for (const btn of moodButtons) {
    btn.addEventListener("click", () => fireMood(btn.dataset["fire"]!));
  }
  window.addEventListener("keydown", (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const i = Number(ev.key) - 1;
    if (i >= 0 && i < MOODS.length) fireMood(MOODS[i]!);
  });
  pauseBtn.addEventListener("click", () => {
    if (player.playing) player.pause(); else player.play();
    syncPauseButton(player);
  });

  const stage = document.getElementById("stage") as HTMLElement;
  new ResizeObserver(() => player.resize()).observe(stage);
  window.addEventListener("orientationchange", () => player.resize());
}

start().catch(showError);
