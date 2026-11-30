import { describe, expect, it } from "vitest";
import { lint, parse } from "../../src/core/index.ts";
import type { WispDoc } from "../../src/core/types.ts";

function cleanBase(): Record<string, unknown> {
  return {
    wisp: "0.1",
    name: "clean-lint-doc",
    artboard: { width: 400, height: 400 },
    nodes: [
      { id: "hero", type: "ellipse", cx: 200, cy: 200, rx: 40, ry: 40, fill: "#3366ff" },
      {
        id: "sparks",
        type: "emitter",
        rate: 0,
        max: 20,
        life: [0.5, 1.0],
        particle: { type: "ellipse", rx: 2, ry: 2, fill: "#ffaa00" },
      },
    ],
    poses: {
      big: { "hero.scale": 1.2, "sparks.rate": 10 },
    },
    clips: {
      idle: {
        duration: 2,
        loop: "loop",
        tracks: {
          "hero.y": [
            { t: 0, v: 0 },
            { t: 1, v: -6 },
            { t: 2, v: 0 },
          ],
        },
      },
    },
    machine: {
      inputs: {
        pop: { type: "trigger" },
      },
      layers: [
        {
          name: "base",
          initial: "idle",
          states: {
            idle: { clip: "idle" },
            excited: { pose: "big" },
          },
          transitions: [
            { from: "idle", to: "excited", when: "pop", duration: 0.2 },
            { from: "excited", to: "idle", after: 1, duration: 0.2 },
          ],
        },
      ],
    },
    bindings: [
      {
        target: "hero.x",
        expr: 'lookX("hero", 10, 150)',
        spring: { smooth: 0.12 },
      },
    ],
  };
}

function mustParse(raw: unknown): WispDoc {
  const res = parse(raw);
  expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([]);
  return res.doc!;
}

describe("lint (SPEC §11 L201–L211)", () => {
  it("reports zero findings on a clean document", () => {
    const doc = mustParse(cleanBase());
    expect(lint(doc)).toEqual([]);
  });

  it("L201: looping clip track whose first and last values differ", () => {
    const raw = cleanBase();
    ((raw.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["hero.y"] = [
      { t: 0, v: 0 },
      { t: 2, v: 15 },
    ];
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L201" && f.path.includes("/clips/idle"))).toBe(true);
  });

  it("L202: keyframe segment shorter than 2 frames at 60 fps unless ease is hold", () => {
    const raw = cleanBase();
    ((raw.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["hero.y"] = [
      { t: 0, v: 0 },
      { t: 0.01, v: 5, ease: "linear" },
      { t: 2, v: 0 },
    ];
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L202")).toBe(true);

    // Same short segment with ease: "hold" must NOT trigger L202
    const rawHold = cleanBase();
    ((rawHold.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["hero.y"] = [
      { t: 0, v: 0 },
      { t: 0.01, v: 5, ease: "hold" },
      { t: 2, v: 0 },
    ];
    const holdFindings = lint(mustParse(rawHold));
    expect(holdFindings.some((f) => f.code === "L202")).toBe(false);
  });

  it("L203: transition with duration 0 between states that drive different values", () => {
    const raw = cleanBase();
    const layers = (raw.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    ((layers[0].transitions as Record<string, unknown>[])[0]).duration = 0;
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L203" && f.path === "/machine/layers/0/transitions/0")).toBe(true);
  });

  it("L204: unreachable state and dead-end non-initial state", () => {
    const raw = cleanBase();
    const layers = (raw.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    const states = layers[0].states as Record<string, unknown>;
    states.orphan = { pose: "big" };
    // Also remove exit transition from "excited" so it becomes a dead end
    layers[0].transitions = [{ from: "idle", to: "excited", when: "pop", duration: 0.2 }];

    const findings = lint(mustParse(raw));
    const l204 = findings.filter((f) => f.code === "L204");
    expect(l204.some((f) => f.path.endsWith("/orphan"))).toBe(true);
    expect(l204.some((f) => f.path.endsWith("/excited"))).toBe(true);
  });

  it("L205: unused pose, clip, input, and trigger never read by when", () => {
    const raw = cleanBase();
    (raw.poses as Record<string, unknown>).unusedPose = { "hero.x": 1 };
    (raw.clips as Record<string, unknown>).unusedClip = { duration: 1, tracks: { "hero.x": 0 } };
    const inputs = (raw.machine as Record<string, unknown>).inputs as Record<string, unknown>;
    inputs.unusedNum = { type: "number", default: 0 };
    inputs.deadTrigger = { type: "trigger" };
    // Even if a listener fires deadTrigger, it's never read in any `when`
    (raw.machine as Record<string, unknown>).listeners = [
      { on: "click", do: [{ fire: "deadTrigger" }] },
    ];

    const findings = lint(mustParse(raw));
    const l205Paths = findings.filter((f) => f.code === "L205").map((f) => f.path);
    expect(l205Paths).toContain("/poses/unusedPose");
    expect(l205Paths).toContain("/clips/unusedClip");
    expect(l205Paths).toContain("/machine/inputs/unusedNum");
    expect(l205Paths).toContain("/machine/inputs/deadTrigger");
  });

  it("L206: binding reading pointer.* or lookX/lookY with no spring", () => {
    const raw = cleanBase();
    delete ((raw.bindings as Record<string, unknown>[])[0]).spring;
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L206" && f.path === "/bindings/0")).toBe(true);
  });

  it("L207: opacity outside 0..1 or scale <= 0", () => {
    const raw = cleanBase();
    (raw.poses as Record<string, Record<string, unknown>>).big["hero.opacity"] = 1.5;
    (raw.poses as Record<string, Record<string, unknown>>).big["hero.scale"] = 0;
    const findings = lint(mustParse(raw));
    const l207 = findings.filter((f) => f.code === "L207");
    expect(l207.length).toBe(2);
  });

  it("L207 (0.2.5): skips clips played only by additive layers, still checks unused or non-additive clips", () => {
    // 1. Clip played ONLY by a mode: "add" layer (state.clip) -> 0 L207
    const addOnly = cleanBase();
    (addOnly.clips as Record<string, unknown>).pulse = {
      duration: 1,
      loop: "loop",
      tracks: {
        "hero.scale": [{ t: 0, v: 0 }, { t: 0.5, v: -0.1 }, { t: 1, v: 0 }],
        "hero.opacity": [{ t: 0, v: 0 }, { t: 0.5, v: -0.2 }, { t: 1, v: 0 }],
      },
    };
    ((addOnly.machine as Record<string, unknown>).layers as Record<string, unknown>[]).push({
      name: "fx",
      mode: "add",
      initial: "on",
      states: { on: { clip: "pulse" } },
    });
    expect(lint(mustParse(addOnly)).filter((f) => f.code === "L207")).toHaveLength(0);

    // 2. Clip played ONLY inside a mode: "add" layer's blend -> 0 L207
    const addBlend = cleanBase();
    ((addBlend.machine as Record<string, unknown>).inputs as Record<string, unknown>).amt = {
      type: "number",
      default: 0.5,
    };
    (addBlend.clips as Record<string, unknown>).lo = {
      duration: 1,
      tracks: { "hero.scale": [{ t: 0, v: -0.15 }] },
    };
    (addBlend.clips as Record<string, unknown>).hi = {
      duration: 1,
      tracks: { "hero.scale": [{ t: 0, v: 0.15 }] },
    };
    ((addBlend.machine as Record<string, unknown>).layers as Record<string, unknown>[]).push({
      name: "fx",
      mode: "add",
      initial: "blended",
      states: {
        blended: {
          blend: {
            input: "amt",
            clips: [
              { clip: "lo", at: 0 },
              { clip: "hi", at: 1 },
            ],
          },
        },
      },
    });
    expect(lint(mustParse(addBlend)).filter((f) => f.code === "L207")).toHaveLength(0);

    // 3. Unused clip with scale <= 0 / opacity < 0 -> still fires L207
    const unused = cleanBase();
    (unused.clips as Record<string, unknown>).orphan = {
      duration: 1,
      tracks: {
        "hero.scale": [{ t: 0, v: 0 }],
        "hero.opacity": [{ t: 0, v: -0.1 }],
      },
    };
    expect(lint(mustParse(unused)).filter((f) => f.code === "L207")).toHaveLength(2);

    // 4. Clip shared by an add layer AND an override layer -> still fires L207
    const shared = cleanBase();
    (shared.clips as Record<string, unknown>).sharedClip = {
      duration: 1,
      loop: "loop",
      tracks: {
        "hero.scale": [{ t: 0, v: 0 }, { t: 1, v: 0 }],
      },
    };
    const sharedLayers = (shared.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    (sharedLayers[0].states as Record<string, unknown>).excited = { clip: "sharedClip" };
    sharedLayers.push({
      name: "fx",
      mode: "add",
      initial: "on",
      states: { on: { clip: "sharedClip" } },
    });
    expect(lint(mustParse(shared)).filter((f) => f.code === "L207")).toHaveLength(2);
  });

  it("L208: emitter exceeding max at highest keyed rate", () => {
    const raw = cleanBase();
    (raw.poses as Record<string, Record<string, unknown>>).big["sparks.rate"] = 50; // 50 * 1.0s = 50 > max 20
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L208" && f.path === "/nodes/1")).toBe(true);
  });

  it("L209: node drawn entirely outside artboard at rest", () => {
    const raw = cleanBase();
    (raw.nodes as Record<string, unknown>[]).push({
      id: "offscreen",
      type: "rect",
      cx: 600,
      cy: 600,
      width: 40,
      height: 40,
      fill: "#000",
    });
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L209" && f.path === "/nodes/2")).toBe(true);
  });

  it("L211: document-level always-on life check (SPEC §11 rev 0.1.6)", () => {
    // A second rest-only layer does NOT trigger L211 when another layer plays a looping clip at initial.
    const withIdle = cleanBase();
    const layersWithIdle = (withIdle.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    layersWithIdle.push({ name: "mood", initial: "rest", states: { rest: {} } });
    withIdle.bindings = [];
    expect(lint(mustParse(withIdle)).filter((f) => f.code === "L211")).toHaveLength(0);

    // When NO layer's initial state plays a looping clip/oscillator and there are no bindings, report L211 ONCE.
    const lifeless = cleanBase();
    lifeless.bindings = [];
    lifeless.clips = {
      intro: {
        duration: 0.5,
        loop: "once",
        tracks: { "hero.y": [{ t: 0, v: 0 }, { t: 0.5, v: 10 }] },
      },
    };
    lifeless.machine = {
      layers: [
        { name: "main", initial: "intro", states: { intro: { clip: "intro" } } },
        { name: "mood", initial: "rest", states: { rest: {} } },
      ],
    };
    const findings = lint(mustParse(lifeless));
    const l211s = findings.filter((f) => f.code === "L211");
    expect(l211s).toHaveLength(1);
    expect(l211s[0]!.severity).toBe("info");
  });

  it("L212: binding reads wx/wy/look of a node it also moves with no spring", () => {
    const raw = cleanBase();
    raw.bindings = [{ target: "hero.x", expr: 'wx("hero")' }];
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L212" && f.path === "/bindings/0")).toBe(true);
  });

  it("L213: unconditional zero-delay transition cycle", () => {
    const raw = cleanBase();
    const layers = (raw.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    layers[0].transitions = [
      { from: "idle", to: "excited", when: "true" },
      { from: "excited", to: "idle", when: "true" },
    ];
    const findings = lint(mustParse(raw));
    expect(findings.some((f) => f.code === "L213")).toBe(true);
  });
});
