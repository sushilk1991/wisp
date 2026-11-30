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
  /** Stop the frame loop while the instance is settled (SPEC §19). Default true. */
  rest?: boolean;
  /** Cap the effective devicePixelRatio (additive; e.g. gallery thumbnails). Default: uncapped. */
  maxPixelRatio?: number;
}

export interface PlayerLifecycleEvent {
  type: "rest" | "wake";
  time: number;
}

export type PlayerEvent = WispEvent | PlayerLifecycleEvent;

export interface WispPlayer {
  instance: WispInstance;
  play(): void;
  pause(): void;
  readonly playing: boolean;
  readonly resting: boolean;
  set(name: string, value: number | boolean | string): void;
  fire(name: string): void;
  on(type: WispEvent["type"], cb: (e: WispEvent) => void): () => void;
  on(type: "rest" | "wake", cb: (e: PlayerLifecycleEvent) => void): () => void;
  on(type: "*", cb: (e: PlayerEvent) => void): () => void;
  on(type: PlayerEvent["type"] | "*", cb: (e: PlayerEvent) => void): () => void;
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
  const rawInstance = core.createInstance(doc, { seed: opts.seed ?? 1 });
  const fit: FitMode = opts.fit ?? "contain";
  const pointerMode = opts.pointer ?? "window";
  const allowRest = opts.rest !== false;
  const ctx = canvas.getContext("2d") as unknown as CtxLike | null;
  if (!ctx) throw new Error("canvas 2d context unavailable");

  let raf = 0;
  let lastTs = 0;
  let playing = false;
  let resting = false;
  let hidden = typeof document !== "undefined" ? document.hidden : false;
  let destroyed = false;
  let pointerActive = false;
  let pointerPressed = false;

  const lifecycleListeners: Record<"rest" | "wake" | "*", Set<(e: PlayerLifecycleEvent) => void>> = {
    rest: new Set(),
    wake: new Set(),
    "*": new Set(),
  };

  function emitLifecycle(type: "rest" | "wake"): void {
    const ev: PlayerLifecycleEvent = { type, time: rawInstance.time };
    for (const cb of lifecycleListeners[type]) cb(ev);
    for (const cb of lifecycleListeners["*"]) cb(ev);
  }

  function wake(): void {
    if (destroyed || !playing || !resting) return;
    resting = false;
    lastTs = 0;
    emitLifecycle("wake");
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function wakeIfUnsettled(): void {
    if (resting && !rawInstance.settled) wake();
  }

  // Wrap rawInstance so direct host calls on player.instance (e.g. custom drag
  // handlers with pointer: "none") also wake a resting frame loop (SPEC §19).
  const instance: WispInstance = {
    get doc() { return rawInstance.doc; },
    get time() { return rawInstance.time; },
    get settled() { return rawInstance.settled; },
    awake() { return rawInstance.awake(); },
    advance(dt) { rawInstance.advance(dt); },
    setInput(name, value) { rawInstance.setInput(name, value); wakeIfUnsettled(); },
    getInput(name) { return rawInstance.getInput(name); },
    ...(rawInstance.smoothedInput ? { smoothedInput(name: string) { return rawInstance.smoothedInput!(name); } } : {}),
    fire(trigger) { rawInstance.fire(trigger); wakeIfUnsettled(); },
    pointerMove(x, y) { pointerActive = true; rawInstance.pointerMove(x, y); wakeIfUnsettled(); },
    pointerDown(x, y) { pointerActive = true; pointerPressed = true; rawInstance.pointerDown(x, y); wakeIfUnsettled(); },
    pointerUp(x, y) { pointerPressed = false; rawInstance.pointerUp(x, y); wakeIfUnsettled(); },
    pointerLeave() { pointerActive = false; pointerPressed = false; rawInstance.pointerLeave(); wakeIfUnsettled(); },
    pointerCancel() { pointerPressed = false; rawInstance.pointerCancel(); wakeIfUnsettled(); },
    layer(name) { return rawInstance.layer(name); },
    states() { return rawInstance.states(); },
    forceState(layerName, stateName) { rawInstance.forceState(layerName, stateName); wakeIfUnsettled(); },
    on(type, cb) { return rawInstance.on(type, cb); },
    displayList() { return rawInstance.displayList(); },
    value(path) { return rawInstance.value(path); },
    worldBounds(nodeId) { return rawInstance.worldBounds(nodeId); },
    hitTest(x, y) { return rawInstance.hitTest(x, y); },
  };

  const player: WispPlayer = {
    instance,
    get playing() { return playing; },
    get resting() { return resting; },
    play() {
      if (destroyed) return;
      if (playing) {
        if (resting) wake();
        return;
      }
      playing = true;
      resting = false;
      lastTs = 0;
      raf = requestAnimationFrame(frame);
    },
    pause() {
      playing = false;
      resting = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    set(name, value) {
      instance.setInput(name, value);
      if (!playing) drawOnce();
    },
    fire(name) {
      instance.fire(name);
      if (!playing) drawOnce();
    },
    on(type: PlayerEvent["type"] | "*", cb: (e: never) => void) {
      if (type === "rest" || type === "wake") {
        const fn = cb as (e: PlayerLifecycleEvent) => void;
        lifecycleListeners[type].add(fn);
        return () => { lifecycleListeners[type].delete(fn); };
      }
      if (type === "*") {
        const unsubInst = rawInstance.on("*", cb as (e: WispEvent) => void);
        const fn = cb as (e: PlayerLifecycleEvent) => void;
        lifecycleListeners["*"].add(fn);
        return () => {
          unsubInst();
          lifecycleListeners["*"].delete(fn);
        };
      }
      return rawInstance.on(type, cb as (e: WispEvent) => void);
    },
    resize() {
      resizeCanvas();
      if (!playing) {
        drawOnce();
      } else if (resting) {
        draw();
        wake();
      }
    },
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
    raf = 0;
    if (hidden) {
      lastTs = ts;
      raf = requestAnimationFrame(frame);
      return;
    }
    const dt = lastTs ? Math.min(0.25, Math.max(0, (ts - lastTs) / 1000)) : 1 / 60;
    lastTs = ts;
    instance.advance(dt);
    draw();
    if (allowRest && instance.settled) {
      resting = true;
      emitLifecycle("rest");
      return;
    }
    raf = requestAnimationFrame(frame);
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
  function isOffscreen(): boolean {
    if (typeof window === "undefined") return false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!vw || !vh) return false;
    const r = canvas.getBoundingClientRect();
    return r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw;
  }

  const onMove = (ev: PointerEvent) => {
    if (destroyed) return;
    if (!playing && !pointerPressed && isOffscreen()) return;
    const [x, y] = toArtboard(ev);
    instance.pointerMove(x, y);
  };
  const onDown = (ev: PointerEvent) => {
    if (destroyed) return;
    if (!playing && isOffscreen()) return;
    const [x, y] = toArtboard(ev);
    instance.pointerDown(x, y);
  };
  const onUp = (ev: PointerEvent) => {
    if (destroyed) return;
    if (!playing && !pointerActive && !pointerPressed && isOffscreen()) return;
    const [x, y] = toArtboard(ev);
    instance.pointerUp(x, y);
  };
  const onCancel = () => {
    if (destroyed) return;
    if (!playing && !pointerActive && !pointerPressed && isOffscreen()) return;
    instance.pointerCancel();
  };
  const onLeave = () => {
    if (destroyed) return;
    if (!playing && !pointerActive && !pointerPressed && isOffscreen()) return;
    instance.pointerLeave();
  };
  // SPEC §9 leave semantics: a touch ending is only a pointerUp, never a
  // leave — browsers fire pointerleave right after a touch pointerup, so
  // the canvas-mode leave handler must ignore touch pointers.
  const onCanvasLeave = (ev: PointerEvent) => {
    if (destroyed || ev.pointerType === "touch") return;
    if (!playing && !pointerActive && !pointerPressed && isOffscreen()) return;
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
      if (destroyed || !resizeCanvas()) return;
      if (!playing) drawOnce();
      else if (resting) { draw(); wake(); }
    })
    : null;
  ro?.observe(canvas);

  let dprMql: MediaQueryList | null = null;
  const onDprChange = () => {
    if (destroyed) return;
    watchDpr();
    if (!resizeCanvas()) return;
    if (!playing) drawOnce();
    else if (resting) { draw(); wake(); }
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
    static get observedAttributes() { return ["src", "pointer", "fit", "seed", "autoplay", "rest"]; }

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
        rest: this.getAttribute("rest") !== "false",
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
