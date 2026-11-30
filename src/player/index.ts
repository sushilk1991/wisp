/**
 * Browser player (SPEC §9): load() + <wisp-player>.
 * Renders with src/canvas, so the same code path draws in the browser
 * and in Node tests.
 */
import type { CoreApi, WispDoc, WispEvent, WispInstance } from "../core/types.ts";
import { parse as coreParse, createInstance } from "../core/index.ts";
import { drawDisplayList, fitTransform, type CtxLike, type FitMode } from "../canvas/draw.ts";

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

async function resolveDoc(src: string | WispDoc): Promise<WispDoc> {
  const input = typeof src === "string" && !src.trim().startsWith("{")
    ? await (await fetch(src)).text()
    : src;
  const res = coreParse(input);
  if (!res.doc) throw new Error(`invalid Wisp document: ${JSON.stringify(res.diagnostics)}`);
  return res.doc;
}

export async function load(src: string | WispDoc, canvas: HTMLCanvasElement, opts: LoadOptions = {}): Promise<WispPlayer> {
  const doc = await resolveDoc(src);
  const rawInstance = createInstance(doc, { seed: opts.seed ?? 1 });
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
  const instance: WispInstance = Object.assign(Object.create(rawInstance), {
    setInput(name: string, value: number | boolean | string) { rawInstance.setInput(name, value); wakeIfUnsettled(); },
    fire(trigger: string) { rawInstance.fire(trigger); wakeIfUnsettled(); },
    pointerMove(x: number, y: number) { pointerActive = true; rawInstance.pointerMove(x, y); wakeIfUnsettled(); },
    pointerDown(x: number, y: number) { pointerActive = true; pointerPressed = true; rawInstance.pointerDown(x, y); wakeIfUnsettled(); },
    pointerUp(x: number, y: number) { pointerPressed = false; rawInstance.pointerUp(x, y); wakeIfUnsettled(); },
    pointerLeave() { pointerActive = false; pointerPressed = false; rawInstance.pointerLeave(); wakeIfUnsettled(); },
    pointerCancel() { pointerPressed = false; rawInstance.pointerCancel(); wakeIfUnsettled(); },
    forceState(layerName: string, stateName: string) { rawInstance.forceState(layerName, stateName); wakeIfUnsettled(); },
  });

  const onResizeRedraw = (): void => {
    if (!playing) drawOnce();
    else if (resting) { draw(); wake(); }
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
      onResizeRedraw();
    },
    destroy() {
      destroyed = true;
      player.pause();
      bindPointer(false);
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
    const px = ((ev.clientX - rect.left) / (rect.width || 1)) * canvas.width;
    const py = ((ev.clientY - rect.top) / (rect.height || 1)) * canvas.height;
    const [a, , , d, e, f] = fitTransform(doc.artboard.width, doc.artboard.height, canvas.width, canvas.height, fit);
    return [(px - e) / (a || 1), (py - f) / (d || 1)];
  }
  function isOffscreen(): boolean {
    if (typeof window === "undefined") return false;
    const vw = window.innerWidth, vh = window.innerHeight;
    if (!vw || !vh) return false;
    const r = canvas.getBoundingClientRect();
    return r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw;
  }
  const skipPointer = (allowIfActive: boolean, allowIfPressed: boolean): boolean =>
    destroyed || (!playing && !(allowIfActive && pointerActive) && !(allowIfPressed && pointerPressed) && isOffscreen());

  const onMove = (ev: PointerEvent) => { if (!skipPointer(false, true)) instance.pointerMove(...toArtboard(ev)); };
  const onDown = (ev: PointerEvent) => { if (!skipPointer(false, false)) instance.pointerDown(...toArtboard(ev)); };
  const onUp = (ev: PointerEvent) => { if (!skipPointer(true, true)) instance.pointerUp(...toArtboard(ev)); };
  const onCancel = () => { if (!skipPointer(true, true)) instance.pointerCancel(); };
  const onLeave = () => { if (!skipPointer(true, true)) instance.pointerLeave(); };
  // SPEC §9 leave semantics: touch ending is only a pointerUp, never a leave.
  const onCanvasLeave = (ev: PointerEvent) => {
    if (ev.pointerType !== "touch" && !skipPointer(true, true)) instance.pointerLeave();
  };
  const target: EventTarget | null = pointerMode === "window" ? window : pointerMode === "canvas" ? canvas : null;
  function bindPointer(add: boolean): void {
    const op = add ? "addEventListener" : "removeEventListener";
    target?.[op]("pointermove", onMove as EventListener);
    target?.[op]("pointerdown", onDown as EventListener);
    target?.[op]("pointerup", onUp as EventListener);
    target?.[op]("pointercancel", onCancel);
    if (pointerMode === "canvas") canvas[op]("pointerleave", onCanvasLeave as EventListener);
    if (pointerMode === "window") {
      window[op]("blur", onLeave as EventListener);
      document.documentElement[op]("mouseleave", onLeave as EventListener);
    }
  }
  if (target) bindPointer(true);

  const onVis = () => { hidden = document.hidden; lastTs = 0; };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);

  const ro = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(() => { if (!destroyed && resizeCanvas()) onResizeRedraw(); })
    : null;
  ro?.observe(canvas);

  let dprMql: MediaQueryList | null = null;
  const onDprChange = () => {
    if (destroyed) return;
    watchDpr();
    if (resizeCanvas()) onResizeRedraw();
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
