/// <reference path="./generated.d.ts" />
import type {
  Bounds,
  CoreApi,
  Diagnostic,
  DisplayList,
  InstanceOptions,
  LayerStatus,
  ParseResult,
  Value,
  WispDoc,
  WispEvent,
  WispInstance,
} from "../core/types.ts";

type Module = typeof import("../../dist/core-wasm/wisp_wasm.js");
const DOCUMENT_BYTE_LIMIT = 8 * 1024 * 1024;
const authoredAtLimit = new WeakMap<WispDoc, { source: string; normalized: string }>();
let module: Module | undefined;
let initialization: Promise<void> | undefined;

/** Initialize once before using the synchronous CoreApi. Node may pass WASM bytes. */
export function initWispWasm(source?: BufferSource | WebAssembly.Module | URL): Promise<void> {
  initialization ??= (async () => {
    const bindings = await import("../../dist/core-wasm/wisp_wasm.js");
    await bindings.default(source === undefined ? undefined : { module_or_path: source });
    module = bindings;
  })().catch((error: unknown) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}

function wasm(): Module {
  if (!module) throw new Error("Initialize the Wisp WASM engine with initWispWasm() first.");
  return module;
}

function decode<T>(json: string): T {
  return JSON.parse(json) as T;
}

export function parse(input: unknown): ParseResult {
  let text: string | undefined;
  try {
    text = typeof input === "string" ? input : JSON.stringify(input);
  } catch {
    text = undefined;
  }
  const wire = wasm().parse_json(text ?? "");
  const result = decode<ParseResult>(wire);
  // Normalization may add defaults beyond the authored byte limit. A UTF-16
  // code unit contributes at most three UTF-8 bytes, so small results need no check.
  if (result.doc && text !== undefined && wire.length > DOCUMENT_BYTE_LIMIT / 3) {
    const normalized = JSON.stringify(result.doc);
    if (new TextEncoder().encode(normalized).length > DOCUMENT_BYTE_LIMIT) {
      authoredAtLimit.set(result.doc, { source: text, normalized });
    }
  }
  return result;
}

function serializeDocument(doc: WispDoc): string {
  const current = JSON.stringify(doc);
  const authored = authoredAtLimit.get(doc);
  return authored?.normalized === current ? authored.source : current;
}

export function lint(doc: WispDoc): Diagnostic[] {
  return decode<Diagnostic[]>(wasm().lint_json(serializeDocument(doc)));
}

type EventType = WispEvent["type"] | "*";
type Subscriber = (event: WispEvent) => void;

/** Use dispose() to deterministically release the WASM handle when finished. */
export interface WasmInstance extends WispInstance {
  dispose(): void;
}

export function createInstance(doc: WispDoc, options?: InstanceOptions): WasmInstance {
  const runtime = new (wasm().Runtime)(serializeDocument(doc), options?.seed ?? 1);
  const subscriptions = new Map<EventType, Set<Subscriber>>();
  let display: DisplayList | undefined;
  let disposed = false;

  function assertAlive(): void {
    if (disposed) throw new Error("Wisp WASM instance has been disposed.");
  }

  function dispatch(): void {
    for (const event of decode<WispEvent[]>(runtime.drain_events())) {
      for (const type of [event.type, "*"] as const) {
        for (const cb of subscriptions.get(type) ?? []) {
          cb(event);
          if (disposed) return;
        }
      }
    }
  }

  return {
    doc,
    get time() { assertAlive(); return runtime.time(); },
    get settled() { assertAlive(); return runtime.settled(); },
    awake() { assertAlive(); return decode<string[]>(runtime.awake()); },
    advance(dt) {
      assertAlive();
      runtime.advance(dt);
      display = undefined;
      dispatch();
    },
    forceState(layer, state) {
      assertAlive();
      runtime.force_state(layer, state);
      display = undefined;
      dispatch();
    },
    setInput(name, value) {
      assertAlive();
      if (typeof value === "boolean") runtime.boolean(name, value);
      else if (typeof value === "number") runtime.number(name, value);
      else runtime.string(name, value);
      dispatch();
    },
    getInput(name) { assertAlive(); return decode<number | boolean | string | null>(runtime.get_input(name)) ?? undefined; },
    fire(name) { assertAlive(); runtime.fire(name); },
    pointerMove(x, y) { assertAlive(); runtime.pointer_move(x, y); },
    pointerDown(x, y) { assertAlive(); runtime.pointer_down(x, y); },
    pointerUp(x, y) { assertAlive(); runtime.pointer_up(x, y); },
    pointerLeave() { assertAlive(); runtime.pointer_leave(); },
    pointerCancel() { assertAlive(); runtime.pointer_cancel(); },
    layer(name) { assertAlive(); return decode<LayerStatus | null>(runtime.layer(name)) ?? undefined; },
    states() { assertAlive(); return decode<Record<string, string>>(runtime.states()); },
    on(type, cb) {
      assertAlive();
      let handlers = subscriptions.get(type);
      if (!handlers) {
        handlers = new Set();
        subscriptions.set(type, handlers);
      }
      handlers.add(cb);
      return () => { handlers.delete(cb); };
    },
    displayList() {
      assertAlive();
      display ??= decode<DisplayList>(runtime.display_list());
      return display;
    },
    value(path) { assertAlive(); return decode<Value | null>(runtime.value(path)) ?? undefined; },
    worldBounds(id) { assertAlive(); return decode<Bounds | null>(runtime.bounds(id)); },
    hitTest(x, y) { assertAlive(); return decode<string[]>(runtime.hit_test(x, y)); },
    dispose() {
      if (disposed) return;
      disposed = true;
      subscriptions.clear();
      display = undefined;
      runtime.free();
    },
  };
}

export const core: CoreApi = { parse, lint, createInstance };
