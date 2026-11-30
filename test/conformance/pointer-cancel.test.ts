import { describe, expect, it, mk, rect, step, events, eventNames, num, type WispInstance } from "./helpers.ts";
import type { PointerEventName } from "../../src/core/types.ts";

const fields = ["x", "y", "vx", "vy", "speed", "idle", "present", "inside", "down"];
const value = (instance: WispInstance, field: string) => num(instance, `probe_${field}.x`);

function fixture(names: PointerEventName[] = ["pointerup", "click", "pointerenter", "pointerleave"]) {
  return mk({
    nodes: [rect(), ...fields.map((field) => ({ id: `probe_${field}`, type: "group", children: [] }))],
    bindings: fields.map((field) => ({ target: `probe_${field}.x`, expr: `pointer.${field}`, mode: "set" })),
    machine: {
      layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
      listeners: names.map((name) => ({ on: name, target: "n", do: [{ emit: name }] })),
    },
  });
}

describe("§5.3 pointer cancellation", () => {
  it("clears the press at dispatch without firing a listener and prevents a stale up from clicking", () => {
    const instance = fixture();
    const log = events(instance);
    instance.pointerDown(200, 150);
    step(instance);
    expect(value(instance, "down")).toBe(1);
    log.length = 0;

    instance.pointerCancel();
    instance.advance(0);
    expect(value(instance, "down")).toBe(1);
    step(instance);
    expect(value(instance, "down")).toBe(0);
    expect(eventNames(log)).toEqual([]);

    instance.pointerUp(200, 150);
    step(instance);
    expect(eventNames(log)).toEqual(["pointerup"]);

    instance.pointerDown(200, 150);
    instance.pointerUp(200, 150);
    step(instance);
    expect(eventNames(log)).toEqual(["pointerup", "pointerup", "click"]);
  });

  it("preserves position, kinematics, idle, presence and inside with or without listeners", () => {
    const cancelled = fixture([]);
    const control = fixture([]);
    for (const instance of [cancelled, control]) {
      instance.pointerDown(190, 140);
      step(instance);
      instance.pointerMove(212, 160);
      step(instance);
    }
    expect(value(cancelled, "speed")).toBeGreaterThan(0);
    cancelled.pointerCancel();

    for (let i = 0; i < 3; i++) {
      step(cancelled);
      step(control);
      expect(value(cancelled, "down")).toBe(0);
      expect(value(control, "down")).toBe(1);
      for (const field of fields.slice(0, -1)) {
        expect(value(cancelled, field), field).toBe(value(control, field));
      }
    }
  });

  it("does nothing with no press, preserving hover and separating queued moves", () => {
    const instance = fixture(["pointermove", "pointerenter", "pointerleave", "pointerup", "click"]);
    const log = events(instance);
    instance.pointerCancel();
    step(instance);
    expect(value(instance, "present")).toBe(0);
    expect(eventNames(log)).toEqual([]);
    instance.pointerMove(190, 140);
    instance.pointerCancel();
    instance.pointerMove(210, 155);
    step(instance);
    expect(value(instance, "down")).toBe(0);
    expect(eventNames(log)).toEqual(["pointerenter", "pointermove", "pointermove"]);
  });

  it("preserves the order of a cancellation and a new tap in the same step", () => {
    const instance = fixture(["pointerdown", "pointerup", "click"]);
    const log = events(instance);
    instance.pointerDown(200, 150);
    instance.pointerCancel();
    instance.pointerDown(210, 150);
    instance.pointerUp(210, 150);
    step(instance);
    expect(value(instance, "down")).toBe(0);
    expect(eventNames(log)).toEqual(["pointerdown", "pointerdown", "pointerup", "click"]);
  });
});
