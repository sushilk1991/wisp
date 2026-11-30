import { load, type WispPlayer } from "../../src/player/index.ts";
import type { WispDoc } from "../../src/core/types.ts";
import ball from "./ball.wisp.json";
import toggle from "./toggle.wisp.json";
import eyes from "./eyes.wisp.json";

declare global {
  interface Window {
    __wisp?: {
      players?: Record<string, WispPlayer>;
      player?: WispPlayer;
      instance?: import("../../src/core/types.ts").WispInstance;
    };
  }
}

const players: Record<string, WispPlayer> = {};
window.__wisp = { players };

async function mount(id: string, name: string, doc: unknown, pointer: "canvas" | "window"): Promise<void> {
  const canvas = document.getElementById(id) as HTMLCanvasElement | null;
  if (!canvas) return;
  const player = await load(doc as WispDoc, canvas, { pointer });
  players[name] = player;
  const status = document.querySelector(`[data-status="${name}"]`);
  const update = () => { if (status) status.textContent = JSON.stringify(player.instance.states()); };
  player.on("statechange", update);
  player.on("input", update);
  update();
}

void (async () => {
  await mount("ball", "ball", ball, "canvas");
  await mount("toggle", "toggle", toggle, "canvas");
  await mount("eyes", "eyes", eyes, "window");
})();

document.getElementById("toggle-btn")?.addEventListener("click", () => {
  const p = players["toggle"];
  if (p) p.set("on", !(p.instance.getInput("on") as boolean));
});
document.getElementById("ball-btn")?.addEventListener("click", (ev) => {
  const p = players["ball"];
  if (!p) return;
  if (p.playing) p.pause(); else p.play();
  (ev.target as HTMLButtonElement).textContent = p.playing ? "Pause" : "Play";
});
window.addEventListener("resize", () => Object.values(players).forEach((p) => p.resize()));
