/**
 * Browser player (SPEC §9): load() + <wisp-player>.
 * Renders with src/canvas, so the same code path draws in the browser
 * and in Node tests.
 */
import type { CoreApi, WispDoc, WispEvent, WispInstance } from "../core/types.ts";
import { parse as coreParse, createInstance } from "../core/index.ts";
import { drawDisplayList, fitTransform, type CtxLike, type FitMode } from "../canvas/draw.ts";

const CORE: Pick<CoreApi, "parse" | "createInstance"> = { parse: coreParse, createInstance };

export interface LoadOptions {
  autoplay?: boolean;
  fit?: "contain" | "cover";
  pointer?: "canvas" | "window" | "none";
  seed?: number;
  reducedMotion?: "respect" | "ignore";
  /** Cap the effective devicePixelRatio (additive; e.g. gallery thumbnails). Default: uncapped. */
  maxPixelRatio?: number;
}

export interface WispPlayer {
  instance: WispInstance;
  play(): void;
  pause(): void;
  readonly playing: boolean;
  set(name: string, value: number | boolean): void;
  fire(name: string): void;
  on(type: WispEvent["type"] | "*", cb: (e: WispEvent) => void): () => void;
  resize(): void;
  destroy(): void;
}

async function loadCore(): Promise<Pick<CoreApi, "parse" | "createInstance">> {
  return CORE;
}

async function resolveDoc(core: Pick<CoreApi, "parse">, src: string | WispDoc): Promise<WispDoc> {
  if (typeof src !== "string") {
    const res = core.parse(src);
    if (!res.doc) throw new Error(`invalid Wisp document: ${JSON.stringify(res.diagnostics)}`);
    return res.doc;
  }
  const text = src.trim().startsWith("{") ? src : await (await fetch(src)).text();
  const res = core.parse(text);
  if (!res.doc) throw new Error(`invalid Wisp document: ${JSON.stringify(res.diagnostics)}`);
  return res.doc;
}

export async function load(src: string | WispDoc, canvas: HTMLCanvasElement, opts: LoadOptions = {}): Promise<WispPlayer> {
  const core = await loadCore();
  const doc = await resolveDoc(core, src);
  const instance = core.createInstance(doc, { seed: opts.seed ?? 1 });
  const fit: FitMode = opts.fit ?? "contain";
  const pointerMode = opts.pointer ?? "window";
  const ctx = canvas.getContext("2d") as unknown as CtxLike | null;
  if (!ctx) throw new Error("canvas 2d context unavailable");

  let raf = 0;
  let lastTs = 0;
  let playing = false;
  let hidden = typeof document !== "undefined" ? document.hidden : false;
  let destroyed = false;

  const player: WispPlayer = {
    instance,
    get playing() { return playing; },
    play() {
      if (playing || destroyed) return;
      playing = true; lastTs = 0;
      raf = requestAnimationFrame(frame);
    },
    pause() {
      playing = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    set(name, value) { instance.setInput(name, value); if (!playing) drawOnce(); },
    fire(name) { instance.fire(name); if (!playing) drawOnce(); },
    on(type, cb) { return instance.on(type, cb); },
    resize() { resizeCanvas(); if (!playing) drawOnce(); },
    destroy() {
      destroyed = true;
      player.pause();
      removePointer();
      ro?.disconnect();
      unwatchDpr();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    },
  };

  function resizeCanvas(): boolean {
    const rawDpr = typeof window !== "undefined" && window.devicePixelRatio ? window.devicePixelRatio : 1;
    const dpr = opts.maxPixelRatio ? Math.min(rawDpr, opts.maxPixelRatio) : rawDpr;
    const cssW = canvas.clientWidth || doc.artboard.width;
    const cssH = canvas.clientHeight || doc.artboard.height;
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    let changed = false;
    if (canvas.width !== w) { canvas.width = w; changed = true; }
    if (canvas.height !== h) { canvas.height = h; changed = true; }
    return changed;
  }

  function draw(): void {
    const list = instance.displayList();
    const view = fitTransform(list.width, list.height, canvas.width, canvas.height, fit);
    (ctx as unknown as CanvasRenderingContext2D).clearRect?.(0, 0, canvas.width, canvas.height);
    drawDisplayList(ctx!, list, view);
  }
  function drawOnce(): void {
    instance.advance(0);
    draw();
  }

  function frame(ts: number): void {
    if (!playing || destroyed) return;
    raf = requestAnimationFrame(frame);
    if (hidden) { lastTs = ts; return; }
    const dt = lastTs ? Math.min(0.25, Math.max(0, (ts - lastTs) / 1000)) : 0;
    lastTs = ts;
    instance.advance(dt);
    draw();
  }

  function toArtboard(ev: PointerEvent): [number, number] {
    const rect = canvas.getBoundingClientRect();
    // CSS pixels → canvas pixels → artboard (invert the fit transform).
    const px = ((ev.clientX - rect.left) / (rect.width || 1)) * canvas.width;
    const py = ((ev.clientY - rect.top) / (rect.height || 1)) * canvas.height;
    const view = fitTransform(doc.artboard.width, doc.artboard.height, canvas.width, canvas.height, fit);
    const [a, , , d, e, f] = view;
    return [(px - e) / (a || 1), (py - f) / (d || 1)];
  }
  const onMove = (ev: PointerEvent) => { const [x, y] = toArtboard(ev); instance.pointerMove(x, y); };
  const onDown = (ev: PointerEvent) => { const [x, y] = toArtboard(ev); instance.pointerDown(x, y); };
  const onUp = (ev: PointerEvent) => { const [x, y] = toArtboard(ev); instance.pointerUp(x, y); };
  const onCancel = () => instance.pointerCancel();
  const onLeave = () => instance.pointerLeave();
  // SPEC §9 leave semantics: a touch ending is only a pointerUp, never a
  // leave — browsers fire pointerleave right after a touch pointerup, so
  // the canvas-mode leave handler must ignore touch pointers.
  const onCanvasLeave = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    instance.pointerLeave();
  };
  const target: EventTarget | null = pointerMode === "window" ? window : pointerMode === "canvas" ? canvas : null;
  function removePointer(): void {
    target?.removeEventListener("pointermove", onMove as EventListener);
    target?.removeEventListener("pointerdown", onDown as EventListener);
    target?.removeEventListener("pointerup", onUp as EventListener);
    target?.removeEventListener("pointercancel", onCancel);
    if (pointerMode === "canvas") canvas.removeEventListener("pointerleave", onCanvasLeave as EventListener);
    if (pointerMode === "window") {
      window.removeEventListener("blur", onLeave as EventListener);
      document.documentElement.removeEventListener("mouseleave", onLeave as EventListener);
    }
  }
  if (target) {
    target.addEventListener("pointermove", onMove as EventListener);
    target.addEventListener("pointerdown", onDown as EventListener);
    target.addEventListener("pointerup", onUp as EventListener);
    target.addEventListener("pointercancel", onCancel);
    if (pointerMode === "canvas") canvas.addEventListener("pointerleave", onCanvasLeave as EventListener);
    if (pointerMode === "window") {
      // Window mode: leave when the pointer leaves the page, or on blur.
      window.addEventListener("blur", onLeave as EventListener);
      document.documentElement.addEventListener("mouseleave", onLeave as EventListener);
    }
  }

  const onVis = () => { hidden = document.hidden; lastTs = 0; };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);

  const ro = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => {
      if (!destroyed && resizeCanvas() && !playing) drawOnce();
    })
    : null;
  ro?.observe(canvas);

  let dprMql: MediaQueryList | null = null;
  const onDprChange = () => {
    if (destroyed) return;
    watchDpr();
    if (resizeCanvas() && !playing) drawOnce();
  };
  function unwatchDpr(): void {
    dprMql?.removeEventListener?.("change", onDprChange);
    dprMql = null;
  }
  function watchDpr(): void {
    unwatchDpr();
    if (destroyed || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const dpr = window.devicePixelRatio || 1;
    dprMql = window.matchMedia(`(resolution: ${dpr}dppx)`);
    dprMql.addEventListener?.("change", onDprChange);
  }
  watchDpr();

  resizeCanvas();
  const prefersReduced = (opts.reducedMotion ?? "respect") === "respect"
    && typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  drawOnce();
  if ((opts.autoplay ?? true) && !prefersReduced) player.play();
  return player;
}

// ── <wisp-player> ────────────────────────────────────────────────────────
if (typeof customElements !== "undefined" && typeof HTMLElement !== "undefined" && !customElements.get("wisp-player")) {
  class WispPlayerElement extends HTMLElement {
    player: WispPlayer | null = null;
    private canvasEl: HTMLCanvasElement | null = null;
    /** Incremented on every connect/disconnect; a load that resolves for a stale generation is destroyed, never assigned. */
    private generation = 0;
    static get observedAttributes() { return ["src", "pointer", "fit", "seed", "autoplay"]; }

    async connectedCallback(): Promise<void> {
      const generation = ++this.generation;
      if (!this.canvasEl) {
        this.canvasEl = document.createElement("canvas");
        this.canvasEl.style.width = "100%";
        this.canvasEl.style.height = "100%";
        this.canvasEl.style.display = "block";
        if (!this.style.display) this.style.display = "block";
        this.appendChild(this.canvasEl);
      }
      const srcAttr = this.getAttribute("src");
      if (!srcAttr || this.player) return;
      const player = await load(srcAttr, this.canvasEl, {
        pointer: (this.getAttribute("pointer") as LoadOptions["pointer"]) ?? "window",
        fit: (this.getAttribute("fit") as LoadOptions["fit"]) ?? "contain",
        seed: Number(this.getAttribute("seed") ?? 1) || 1,
        autoplay: this.getAttribute("autoplay") !== "false",
      });
      if (generation !== this.generation || !this.isConnected) {
        // Removed (or reconnected) while loading: this completion is
        // superseded — destroy it so no RAF loop or window listeners leak.
        player.destroy();
        return;
      }
      this.player = player;
      this.dispatchEvent(new CustomEvent("wisp-ready", { detail: { player: this.player } }));
    }
    disconnectedCallback(): void {
      this.generation++;
      this.player?.destroy();
      this.player = null;
    }
    get instance(): WispInstance | null { return this.player?.instance ?? null; }
  }
  customElements.define("wisp-player", WispPlayerElement);
}
