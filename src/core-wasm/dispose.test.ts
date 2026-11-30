import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createInstance, initWispWasm, parse } from "./index.ts";

const bytes = await readFile(new URL("../../dist/core-wasm/wisp_wasm_bg.wasm", import.meta.url));
await initWispWasm(new Uint8Array(bytes));
const { doc } = parse({
  wisp: "0.1",
  name: "Disposal",
  artboard: { width: 8, height: 8 },
  nodes: [],
  machine: { inputs: { amount: { type: "number" } }, layers: [] },
});
assert(doc);

test("a disposed instance guards each runtime operation with a JavaScript error", () => {
  const instance = createInstance(doc);
  const unsubscribe = instance.on("*", () => {});
  instance.displayList();
  instance.dispose();
  const operations = [
    () => instance.time,
    () => instance.settled,
    () => instance.awake(),
    () => instance.advance(1 / 60),
    () => instance.forceState("main", "idle"),
    () => instance.setInput("amount", 1),
    () => instance.setInput("ready", true),
    () => instance.setInput("label", "Ready"),
    () => instance.getInput("amount"),
    () => instance.fire("go"),
    () => instance.pointerMove(1, 1),
    () => instance.pointerDown(1, 1),
    () => instance.pointerUp(1, 1),
    () => instance.pointerLeave(),
    () => instance.pointerCancel(),
    () => instance.layer("main"),
    () => instance.states(),
    () => instance.on("*", () => {}),
    () => instance.displayList(),
    () => instance.value("shape.x"),
    () => instance.worldBounds("shape"),
    () => instance.hitTest(1, 1),
  ];
  for (const run of operations) {
    assert.throws(run, { constructor: Error, message: "Wisp WASM instance has been disposed." });
  }
  unsubscribe();
  instance.dispose();
});

test("a subscriber can dispose during dispatch without delivering another event", () => {
  const instance = createInstance(doc);
  instance.on("input", () => instance.dispose());
  instance.on("input", () => assert.fail("a subscriber ran after disposal"));
  instance.on("*", () => assert.fail("a subscriber ran after disposal"));
  instance.setInput("amount", 1);
  instance.dispose();
});
