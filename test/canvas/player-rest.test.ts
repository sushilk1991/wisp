/**
 * DOM unit tests for browser player rest/wake loop management (SPEC §19):
 * - Stops requestAnimationFrame loop while settled and emits `rest`
 * - Resumes on set(), fire(), pointer events, resize(), and play(), emitting `wake`
 * - First frame after wake passes an ordinary frame dt (<= 1/30 s), never time spent asleep
 * - `rest: false` keeps RAF running even while settled
 */
import { afterEach, describe, expect, it } from "vitest";
import { load } from "../../src/player/index.ts";
import type { WispDoc } from "../../src/core/types.ts";

const RESTING_DOC: WispDoc = {
  wisp: "0.1",
  name: "rest-player-test",
  artboard: { width: 200, height: 100 },
  nodes: [{ id: "r", type: "rect", cx: 100, cy: 50, width: 40, height: 40, fill: "#3366ff" }],
  machine: {
    inputs: {
      active: { type: "bool", default: false },
      ping: { type: "trigger" },
      title: { type: "string", default: "ok" },
    },
    layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
  },
};

function makeFakeCanvas(clientWidth = 200, clientHeight = 100) {
  const noop = () => {};
  const ctx = new Proxy(
    { clearRect: noop },
    {
      get(target, prop) {
        return prop in target ? (target as Record<PropertyKey, unknown>)[prop] : noop;
      },
      set(target, prop, value) {
        (target as Record<PropertyKey, unknown>)[prop] = value;
        return true;
      },
    },
  );
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
  const canvas = {
    clientWidth,
    clientHeight,
    width: 0,
    height: 0,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.clientWidth, height: canvas.clientHeight }),
    addEventListener(type: string, cb: (ev: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: (ev: unknown) => void) {
      listeners.get(type)?.delete(cb);
    },
    dispatch(type: string, ev: unknown = {}) {
      for (const cb of [...(listeners.get(type) ?? [])]) cb(ev);
    },
  };
  return canvas;
}

describe("player rest detection (SPEC §19)", () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origRaf = globalThis.requestAnimationFrame;
  const origCancelRaf = globalThis.cancelAnimationFrame;

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
    (globalThis as Record<string, unknown>).requestAnimationFrame = origRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = origCancelRaf;
  });

  function installDom() {
    let nextId = 1;
    const pending = new Map<number, (ts: number) => void>();
    const winListeners = new Map<string, Set<(ev: unknown) => void>>();
    const docListeners = new Map<string, Set<(ev: unknown) => void>>();

    (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: (ts: number) => void) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    };
    (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => {
      pending.delete(id);
    };
    const noop = () => {};
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: noop,
      removeEventListener: noop,
      documentElement: {
        addEventListener(type: string, cb: (ev: unknown) => void) {
          if (!docListeners.has(type)) docListeners.set(type, new Set());
          docListeners.get(type)!.add(cb);
        },
        removeEventListener(type: string, cb: (ev: unknown) => void) {
          docListeners.get(type)?.delete(cb);
        },
      },
    };
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      addEventListener(type: string, cb: (ev: unknown) => void) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(cb);
      },
      removeEventListener(type: string, cb: (ev: unknown) => void) {
        winListeners.get(type)?.delete(cb);
      },
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    };

    return {
      pendingCount: () => pending.size,
      tick(ts: number) {
        const entries = [...pending.entries()];
        pending.clear();
        for (const [, cb] of entries) cb(ts);
      },
      dispatchWindow(type: string, ev: unknown = {}) {
        for (const cb of [...(winListeners.get(type) ?? [])]) cb(ev);
      },
    };
  }

  it("stops RAF while settled, emits rest/wake, and resumes on set, fire, pointer, resize, and play", async () => {
    const dom = installDom();
    const canvas = makeFakeCanvas();
    const player = await load(RESTING_DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: true,
      pointer: "window",
    });

    const lifecycle: string[] = [];
    player.on("rest", () => lifecycle.push("rest"));
    player.on("wake", () => lifecycle.push("wake"));

    expect(player.playing).toBe(true);
    expect(dom.pendingCount()).toBe(1);

    // First frame advances 1/60s, static doc settles -> stops RAF and emits rest
    dom.tick(1000);
    expect(player.instance.settled).toBe(true);
    expect(player.resting).toBe(true);
    expect(dom.pendingCount()).toBe(0);
    expect(lifecycle).toEqual(["rest"]);

    // No-op set does NOT wake
    player.set("active", false);
    expect(player.resting).toBe(true);
    expect(dom.pendingCount()).toBe(0);

    // Changing string input wakes immediately; first tick after long sleep (60s later) uses small dt (<= 1/30)
    const timeBeforeSleep = player.instance.time;
    player.set("title", "hello");
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    expect(lifecycle).toEqual(["rest", "wake"]);

    dom.tick(61_000);
    expect(player.instance.time - timeBeforeSleep).toBeLessThanOrEqual(1 / 30 + 1e-9);
    expect(player.resting).toBe(false); // host-dirty step is non-quiet
    dom.tick(61_016.67);
    expect(player.resting).toBe(true);
    expect(dom.pendingCount()).toBe(0);
    expect(lifecycle).toEqual(["rest", "wake", "rest"]);

    // fire() wakes
    player.fire("ping");
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(62_000);
    dom.tick(62_016.67);
    expect(player.resting).toBe(true);

    // pointer event wakes
    dom.dispatchWindow("pointermove", { clientX: 50, clientY: 50 });
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(63_000);
    dom.tick(63_016.67);
    expect(player.resting).toBe(true);

    // resize() wakes
    player.resize();
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(64_000);
    expect(player.resting).toBe(true);

    // play() while resting wakes
    player.play();
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(65_000);
    expect(player.resting).toBe(true);

    player.destroy();
  });

  it("keeps the RAF loop running when rest: false is passed", async () => {
    const dom = installDom();
    const canvas = makeFakeCanvas();
    const player = await load(RESTING_DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: true,
      pointer: "none",
      rest: false,
    });

    const events: string[] = [];
    player.on("rest", () => events.push("rest"));

    dom.tick(1000);
    expect(player.instance.settled).toBe(true);
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    expect(events).toEqual([]);

    dom.tick(1016.67);
    expect(dom.pendingCount()).toBe(1);
    player.destroy();
  });

  it("wakes a resting player when the host calls mutators directly on player.instance", async () => {
    const dom = installDom();
    const canvas = makeFakeCanvas();
    const player = await load(RESTING_DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: true,
      pointer: "none",
    });

    const lifecycle: string[] = [];
    player.on("rest", () => lifecycle.push("rest"));
    player.on("wake", () => lifecycle.push("wake"));

    dom.tick(1000);
    expect(player.resting).toBe(true);
    expect(dom.pendingCount()).toBe(0);

    // No-op direct setInput does not wake
    player.instance.setInput("active", false);
    expect(player.resting).toBe(true);
    expect(dom.pendingCount()).toBe(0);

    // Direct pointerDown / pointerMove / pointerUp (like a custom drag handler with pointer: "none") wakes
    player.instance.pointerDown(50, 50);
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(1100);
    dom.tick(1116.67);
    expect(player.resting).toBe(true);

    // Direct setInput with a new value wakes
    player.instance.setInput("active", true);
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(1200);
    dom.tick(1216.67);
    expect(player.resting).toBe(true);

    // Direct fire wakes
    player.instance.fire("ping");
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(1300);
    dom.tick(1316.67);
    expect(player.resting).toBe(true);

    // Direct forceState wakes
    player.instance.forceState("main", "idle");
    expect(player.resting).toBe(false);
    expect(dom.pendingCount()).toBe(1);
    dom.tick(1400);
    dom.tick(1416.67);
    expect(player.resting).toBe(true);

    expect(lifecycle).toEqual(["rest", "wake", "rest", "wake", "rest", "wake", "rest", "wake", "rest"]);
    player.destroy();
  });

  it("withholds new moves/downs from paused offscreen players, while always delivering up/cancel/leave and invoking instance spies", async () => {
    const dom = installDom();
    (globalThis.window as unknown as Record<string, unknown>).innerWidth = 1440;
    (globalThis.window as unknown as Record<string, unknown>).innerHeight = 900;
    const canvas = makeFakeCanvas();
    let rect = { left: 100, top: -3000, right: 300, bottom: -2900, width: 200, height: 100 };
    canvas.getBoundingClientRect = () => rect;

    const docWithPointerBinding: WispDoc = {
      wisp: "0.1",
      name: "paused-pointer-test",
      artboard: { width: 200, height: 100 },
      nodes: [{ id: "r", type: "rect", cx: 100, cy: 50, width: 20, height: 20, fill: "#3366ff" }],
      bindings: [
        { target: "r.x", expr: "pointer.present ? pointer.x : 0", mode: "set" },
        { target: "r.y", expr: "pointer.down", mode: "set" },
      ],
    };
    const player = await load(docWithPointerBinding, canvas as unknown as HTMLCanvasElement, {
      autoplay: false,
      pointer: "window",
    });

    // Spy on player.instance methods (late-bound like baby.spec.ts)
    let spyUp = 0;
    let spyLeave = 0;
    const origUp = player.instance.pointerUp.bind(player.instance);
    const origLeave = player.instance.pointerLeave.bind(player.instance);
    player.instance.pointerUp = (x, y) => { spyUp++; origUp(x, y); };
    player.instance.pointerLeave = () => { spyLeave++; origLeave(); };

    // While paused and offscreen with no prior pointer, window events elsewhere must not poison the instance
    dom.dispatchWindow("pointermove", { clientX: 900, clientY: 50 });
    dom.dispatchWindow("pointerdown", { clientX: 900, clientY: 50 });
    dom.dispatchWindow("pointerup", { clientX: 900, clientY: 50 });

    // Scroll on-screen and play: starts cleanly at rest x=0
    rect = { left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 };
    player.play();
    dom.tick(1000);
    expect(player.instance.value("r.x")).toBe(0);
    expect(spyUp).toBe(0);

    // Start a press while on-screen, then pause and scroll offscreen mid-press:
    // matching pointerup and blur (leave) MUST still be delivered through player.instance
    dom.dispatchWindow("pointerdown", { clientX: 140, clientY: 50 });
    dom.tick(1016.67);
    expect(player.instance.value("r.x")).toBe(140);
    expect(player.instance.value("r.y")).toBe(1);

    player.pause();
    rect = { left: 100, top: -3000, right: 300, bottom: -2900, width: 200, height: 100 };
    dom.dispatchWindow("pointerup", { clientX: 140, clientY: 50 });
    dom.dispatchWindow("blur", {});
    expect(spyUp).toBe(1);
    expect(spyLeave).toBe(1);

    player.instance.advance(1 / 60);
    expect(player.instance.value("r.y")).toBe(0);
    expect(player.instance.value("r.x")).toBe(0);

    player.destroy();
  });
});
