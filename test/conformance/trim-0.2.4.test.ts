/**
 * Conformance: SPEC §3.3 revision 0.2.4 — stroke trim empty threshold (span <= 1e-9).
 *
 * When the clamped `trimEnd - trimStart` is at most 1e-9, nothing is stroked so
 * floating-point fade-out residues (~1e-14) never draw a dot under a round cap.
 */
import { describe, it, expect, mk, step, pathOps, layer } from "./helpers.ts";

describe("§3.3 rev 0.2.4: stroke trim empty threshold (1e-9)", () => {
  it("§3.3: round cap with trimEnd 1e-12 (and exact 1e-9 boundary) emits no stroke op", () => {
    const strokeOnly = mk({
      nodes: [
        {
          id: "tiny",
          type: "path",
          d: "M 180 40 A 34 34 0 1 1 179.99 40 Z",
          stroke: { color: "#5b6cff", width: 4, cap: "round", trimStart: 0, trimEnd: 1e-12 },
        },
        {
          id: "atLimit",
          type: "path",
          d: "M 20 80 L 220 80",
          stroke: { color: "#5b6cff", width: 4, cap: "round", trimStart: 0, trimEnd: 1e-9, trimOffset: 0.25 },
        },
      ],
    });
    expect(pathOps(strokeOnly)).toHaveLength(0);

    const filledAndStroked = mk({
      nodes: [
        {
          id: "both",
          type: "rect",
          cx: 100,
          cy: 100,
          width: 60,
          height: 60,
          fill: "#224466",
          stroke: { color: "#5b6cff", width: 4, cap: "round", trimStart: 0, trimEnd: 1e-12 },
        },
      ],
    });
    const ops = pathOps(filledAndStroked);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.fill).toBeDefined();
    expect(ops[0]!.stroke).toBeUndefined();
    expect(ops[0]!.strokeSegs).toBeUndefined();
  });

  it("§3.3: round cap with trimEnd 1e-6 emits a trimmed stroke op", () => {
    const i = mk({
      nodes: [
        {
          id: "ring",
          type: "path",
          d: "M 180 40 A 34 34 0 1 1 179.99 40 Z",
          stroke: { color: "#5b6cff", width: 4, cap: "round", trimStart: 0, trimEnd: 1e-6 },
        },
      ],
    });
    const ops = pathOps(i);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.id).toBe("ring");
    expect(ops[0]!.stroke).toBeDefined();
    expect(ops[0]!.strokeSegs).toBeDefined();
    expect(ops[0]!.strokeSegs!.length).toBeGreaterThan(0);
  });

  it("§3.3: weighted binding fade-out leaving sub-1e-9 trimEnd residue emits no stroke op", () => {
    const i = mk({
      nodes: [
        {
          id: "ring",
          type: "path",
          d: "M 180 40 A 34 34 0 1 1 179.99 40 Z",
          stroke: { color: "#5b6cff", width: 3.5, cap: "round", trimStart: 0, trimEnd: 0 },
        },
      ],
      clips: {
        spinOut: {
          duration: 0.4,
          loop: "once",
          tracks: {
            "ring.stroke.trimEnd": [
              { t: 0, v: 0.75 },
              { t: 0.4, v: 0, ease: "inOutSine" },
            ],
          },
        },
      },
      machine: {
        inputs: {
          pull: { type: "number", default: 0, min: 0, max: 1 },
          go: { type: "trigger" },
        },
        layers: [
          layer(
            {
              idle: {},
              refreshing: { clip: "spinOut" },
            },
            {
              name: "phase",
              initial: "idle",
              transitions: [
                { from: "idle", to: "refreshing", when: "go", duration: 0.15 },
                { from: "refreshing", to: "idle", onDone: true, duration: 0.2, ease: "inOutSine" },
              ],
            },
          ),
        ],
      },
      bindings: [
        {
          target: "ring.stroke.trimEnd",
          expr: "clamp(pull, 0, 1)",
          weight: 'mix("phase", "idle")',
          mode: "set",
        },
      ],
    });

    // At pull = 1e-12 in idle, weighted binding sets trimEnd = 1e-12 -> no op
    i.setInput("pull", 1e-12);
    step(i, 2);
    expect(pathOps(i)).toHaveLength(0);

    // At pull = 1e-6 in idle, weighted binding sets trimEnd = 1e-6 -> stroked op
    i.setInput("pull", 1e-6);
    step(i, 2);
    expect(pathOps(i)).toHaveLength(1);

    // Drive pull = 0, fire spinOut -> active stroke during clip, then fades to 0 with residue <= 1e-9
    i.setInput("pull", 0);
    i.fire("go");
    step(i, 5);
    expect(pathOps(i)).toHaveLength(1);

    // Drive pull = 1 then release to 0 on a smoothed input, while fading out and back to idle:
    // the critically damped spring tail leaves a tiny ~1e-14..1e-12 residue that must emit no op.
    const smoothFade = mk({
      nodes: [
        {
          id: "ring",
          type: "path",
          d: "M 180 40 A 34 34 0 1 1 179.99 40 Z",
          stroke: { color: "#5b6cff", width: 3.5, cap: "round", trimStart: 0, trimEnd: 0 },
        },
      ],
      machine: {
        inputs: {
          pull: { type: "number", default: 1, min: 0, max: 1, smooth: 0.04 },
          hide: { type: "bool", default: false },
        },
        layers: [
          layer(
            { idle: {}, hidden: {} },
            {
              name: "phase",
              initial: "idle",
              transitions: [
                { from: "idle", to: "hidden", when: "hide", duration: 0.2 },
                { from: "hidden", to: "idle", when: "!hide", duration: 0.2 },
              ],
            },
          ),
        ],
      },
      bindings: [
        {
          target: "ring.stroke.trimEnd",
          expr: "clamp(pull, 0, 1)",
          weight: 'mix("phase", "idle")',
          mode: "set",
        },
      ],
    });
    // Active at pull = 1 in idle
    step(smoothFade, 1);
    expect(pathOps(smoothFade)).toHaveLength(1);
    // Release pull to 0 and fade out phase -> hidden -> back to idle while smoothed pull has a tiny positive tail
    smoothFade.setInput("pull", 0);
    smoothFade.setInput("hide", true);
    step(smoothFade, 75);
    smoothFade.setInput("hide", false);
    step(smoothFade, 10);
    const residue = Number(smoothFade.value("ring.stroke.trimEnd"));
    expect(residue).toBeGreaterThan(0);
    expect(residue).toBeLessThanOrEqual(1e-9);
    expect(pathOps(smoothFade)).toHaveLength(0);
  });
});
