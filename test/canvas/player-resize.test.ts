/**
 * DOM unit tests for browser player auto-resize: ResizeObserver + devicePixelRatio changes.
 */
import { afterEach, describe, expect, it } from "vitest";
import { load } from "../../src/player/index.ts";
import type { WispDoc } from "../../src/core/types.ts";

const DOC: WispDoc = {
  wisp: "0.1",
  name: "resize-test",
  artboard: { width: 200, height: 100 },
  nodes: [{ id: "r", type: "rect", cx: 100, cy: 50, width: 40, height: 40, fill: "#3366ff" }],
};

interface MockMql {
  media: string;
  matches: boolean;
  listeners: Set<() => void>;
  addEventListener(type: string, cb: () => void): void;
  removeEventListener(type: string, cb: () => void): void;
  fire(): void;
}

function makeFakeCanvas(clientWidth: number, clientHeight: number) {
  let clearCount = 0;
  const noop = () => {};
  const ctx = new Proxy(
    {
      clearRect: () => { clearCount++; },
      save: noop,
      restore: noop,
      setTransform: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      bezierCurveTo: noop,
      closePath: noop,
      fill: noop,
      stroke: noop,
      clip: noop,
      setLineDash: noop,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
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
  const canvas = {
    clientWidth,
    clientHeight,
    width: 0,
    height: 0,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.clientWidth, height: canvas.clientHeight }),
    addEventListener: noop,
    removeEventListener: noop,
  };
  return { canvas, getClearCount: () => clearCount };
}

describe("player auto-resize (ResizeObserver + DPR)", () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origResizeObserver = globalThis.ResizeObserver;

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
    (globalThis as Record<string, unknown>).ResizeObserver = origResizeObserver;
  });

  function installDomMocks(initialDpr = 1) {
    let dpr = initialDpr;
    const mqls: MockMql[] = [];
    const roInstances: { observed: unknown[]; disconnected: boolean; trigger: () => void }[] = [];

    class FakeResizeObserver {
      observed: unknown[] = [];
      disconnected = false;
      private cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
        roInstances.push(this);
      }
      observe(el: unknown) { this.observed.push(el); }
      unobserve() {}
      disconnect() { this.disconnected = true; }
      trigger() { if (!this.disconnected) this.cb(); }
    }

    const noop = () => {};
    (globalThis as Record<string, unknown>).ResizeObserver = FakeResizeObserver;
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: noop,
      removeEventListener: noop,
      documentElement: { addEventListener: noop, removeEventListener: noop },
    };
    (globalThis as Record<string, unknown>).window = {
      get devicePixelRatio() { return dpr; },
      addEventListener: noop,
      removeEventListener: noop,
      matchMedia(query: string): MockMql {
        const listeners = new Set<() => void>();
        const mql: MockMql = {
          media: query,
          matches: query === `(resolution: ${dpr}dppx)`,
          listeners,
          addEventListener(type: string, cb: () => void) {
            if (type === "change") listeners.add(cb);
          },
          removeEventListener(type: string, cb: () => void) {
            if (type === "change") listeners.delete(cb);
          },
          fire() {
            for (const cb of [...listeners]) cb();
          },
        };
        mqls.push(mql);
        return mql;
      },
    };

    return {
      setDpr(next: number) {
        const prev = mqls.filter((m) => m.media.includes("dppx") && m.listeners.size > 0);
        dpr = next;
        for (const m of prev) m.fire();
      },
      mqls,
      roInstances,
    };
  }

  it("resizes canvas automatically via ResizeObserver and redraws while paused", async () => {
    const dom = installDomMocks(1);
    const { canvas, getClearCount } = makeFakeCanvas(200, 100);
    const player = await load(DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: false,
      pointer: "none",
    });

    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(100);
    expect(dom.roInstances.length).toBe(1);
    expect(dom.roInstances[0]!.observed).toEqual([canvas]);

    const clearsBefore = getClearCount();
    canvas.clientWidth = 320;
    canvas.clientHeight = 160;
    dom.roInstances[0]!.trigger();

    expect(canvas.width).toBe(320);
    expect(canvas.height).toBe(160);
    expect(getClearCount()).toBe(clearsBefore + 1);

    // No-op resize does not trigger extra redraw
    dom.roInstances[0]!.trigger();
    expect(getClearCount()).toBe(clearsBefore + 1);

    player.destroy();
    expect(dom.roInstances[0]!.disconnected).toBe(true);
  });

  it("resizes canvas when devicePixelRatio changes and re-subscribes to the new DPR query", async () => {
    const dom = installDomMocks(1);
    const { canvas, getClearCount } = makeFakeCanvas(200, 100);
    const player = await load(DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: false,
      pointer: "none",
    });

    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(100);

    // Move to 2x display
    const clearsBefore = getClearCount();
    dom.setDpr(2);
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(200);
    expect(getClearCount()).toBe(clearsBefore + 1);

    // Move again to 1.5x display — proves listener re-registered for 2dppx -> 1.5dppx
    dom.setDpr(1.5);
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(150);
    expect(getClearCount()).toBe(clearsBefore + 2);

    // Destroy cleans up active MQL listener
    player.destroy();
    const activeDprListeners = dom.mqls
      .filter((m) => m.media.includes("dppx"))
      .reduce((acc, m) => acc + m.listeners.size, 0);
    expect(activeDprListeners).toBe(0);

    // Further DPR changes after destroy have no effect
    dom.setDpr(3);
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(150);
  });

  it("respects maxPixelRatio during DPR changes", async () => {
    const dom = installDomMocks(1);
    const { canvas } = makeFakeCanvas(100, 50);
    const player = await load(DOC, canvas as unknown as HTMLCanvasElement, {
      autoplay: false,
      pointer: "none",
      maxPixelRatio: 2,
    });

    dom.setDpr(3);
    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(100);
    player.destroy();
  });
});
