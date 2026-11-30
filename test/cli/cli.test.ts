import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli/main.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const outDir = join(here, "out");
const scratch = mkdtempSync(join(tmpdir(), "wisp-cli-test-"));
const corePresent = existsSync(join(root, "src/core/index.ts"));
const ballDoc = join(root, "examples/hello/ball.wisp.json");
const toggleDoc = join(root, "examples/hello/toggle.wisp.json");

async function cli(argv: string[]): Promise<{ code: number; lines: string[]; text: string }> {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, lines, text: lines.join("\n") };
}

beforeAll(() => mkdirSync(outDir, { recursive: true }));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("cli: usage and errors", () => {
  it("--help json", async () => {
    const r = await cli(["--help", "--json"]);
    expect(r.code).toBe(0);
    const { help } = JSON.parse(r.text);
    expect(help).toContain("validate");
    expect(help.split("\n").find((line: string) => line.trimStart().startsWith("inspect "))).toContain("[--set n=v]...");
  });

  it("font and font embed help list the subset flags", async () => {
    for (const command of [["font"], ["font", "embed"]]) {
      const r = await cli([...command, "--help", "--json"]);
      expect(r.code).toBe(0);
      const { help } = JSON.parse(r.text);
      expect(help).toContain("wisp font embed");
      expect(help).toContain("--chars");
      expect(help).toContain("--from-doc");
      expect(help).toContain("0-9");
      expect(help).not.toContain("schema [type]");
    }
  });
  it("unknown command → exit 2 with code/path/message/hint", async () => {
    const r = await cli(["frobnicate", "--json"]);
    expect(r.code).toBe(2);
    const d = JSON.parse(r.text).diagnostics[0];
    expect(d).toMatchObject({ code: "USAGE" });
    expect(d.message).toContain("frobnicate");
    expect(d.hint).toBeTruthy();
    expect("path" in d).toBe(true);
  });
  it("unknown flag → exit 2", async () => {
    const r = await cli(["validate", ballDoc, "--bogus", "--json"]);
    expect(r.code).toBe(2);
  });
  it("missing file → exit 1 with diagnostic", async () => {
    const r = await cli(["describe", join(outDir, "nope.wisp.json"), "--json"]);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.text).diagnostics[0].code).toBe("E100");
  });
});

describe("cli: commands that work without the engine", () => {
  it("import-svg writes a doc (129 nodes)", async () => {
    const out = join(outDir, "baby-from-cli.wisp.json");
    const r = await cli(["import-svg", join(root, "art/concepts/muse/baby.svg"), "-o", out, "--json"]);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.text);
    expect(j.nodes).toBe(129);
    expect(JSON.parse(readFileSync(out, "utf8")).name).toBe("baby");
  });

  it("new scaffolds, describe summarizes with a Mermaid diagram", async () => {
    const out = join(outDir, "scaffold.wisp.json");
    const r = await cli(["new", "scaffold", "-o", out, "--json"]);
    // fresh write or already-exists from a previous run are both fine, but be explicit:
    expect([0, 1]).toContain(r.code);
    if (r.code === 1) expect(r.text).toContain("already exists");
    const d = await cli(["describe", out, "--json"]);
    expect(d.code).toBe(0);
    const j = JSON.parse(d.text);
    expect(j.diagrams.main).toContain("stateDiagram-v2");
    expect(j.summary).toContain("scaffold");
  });
});

describe("cli: engine commands", () => {
  it("sim cancels a press without toggling a hit target on the following up", async () => {
    const script = join(scratch, "cancel.sim.json");
    writeFileSync(script, JSON.stringify({ until: 0.4, steps: [
      { at: 0, down: [122, 90] },
      { at: 0.05, cancel: true },
      { at: 0.1, up: [122, 90] },
      { at: 0.2, expect: { states: { main: "off" } }, click: [122, 90] },
      { at: 0.35, expect: { states: { main: "on" } } },
    ] }));
    const result = await cli(["sim", toggleDoc, "--script", script, "--json"]);
    expect(result.code, result.text).toBe(0);
  });

  it("validate/render/sheet/sim on the hello docs (or ENGINE_MISSING until core lands)", async () => {
    const v = await cli(["validate", ballDoc, "--json"]);
    if (!corePresent) {
      expect(v.code).toBe(1);
      expect(v.text).toContain("ENGINE_MISSING");
      return;
    }
    expect(v.code, v.text).toBe(0);

    const png = join(outDir, "ball.png");
    const r = await cli(["render", ballDoc, "-o", png, "--t", "0.45", "--json"]);
    expect(r.code, r.text).toBe(0);
    expect(readFileSync(png).subarray(1, 4).toString("latin1")).toBe("PNG");

    const sheetPng = join(outDir, "ball-sheet.png");
    const s = await cli(["sheet", ballDoc, "-o", sheetPng, "--clip", "bounce", "--frames", "4", "--json"]);
    expect(s.code, s.text).toBe(0);
    expect(JSON.parse(s.text).frames).toHaveLength(4);

    const scriptPath = join(outDir, "toggle-sim.json");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(scriptPath, JSON.stringify({
      seed: 1, until: 1.2,
      steps: [
        { at: 0.1, click: [122, 90] },
        { at: 0.8, expect: { states: { main: "on" }, values: { "knob.x": { gt: 30 } } } },
      ],
    }));
    const sim = await cli(["sim", toggleDoc, "--script", scriptPath, "--check-continuity", "--json"]);
    expect(sim.code, sim.text).toBe(0);
    expect(JSON.parse(sim.text).ok).toBe(true);

    // --set on=true as well as --state: otherwise the "!on" transition correctly fires back to off.
    const insp = await cli(["inspect", toggleDoc, "--set", "on=true", "--state", "main=on", "--t", "0.3", "--json"]);
    expect(insp.code, insp.text).toBe(0);
    expect(JSON.parse(insp.text).states.main).toBe("on");
  });
});

describe("round 2 proof tools", () => {
  it("inspect --json: source pointer, rest/effective, world origin, drawn, drivers", async () => {
    if (!corePresent) return;
    const r = await cli(["inspect", toggleDoc, "--set", "on=true", "--t", "0.6", "--json"]);
    expect(r.code, r.text).toBe(0);
    const j = JSON.parse(r.text);
    const knob = j.tree.find((n: { id: string }) => n.id === "knob");
    expect(knob.pointer).toBe("/nodes/0/children/1");
    expect(knob.properties.x.rest).toBe(0);
    expect(knob.properties.x.effective).toBeGreaterThan(30);
    expect(knob.properties.x.drivers).toEqual([expect.objectContaining({ kind: "layer", layer: "main", active: true })]);
    expect(knob.drawn).toBe(true);
    expect(knob.ops).toBeGreaterThan(0);
    expect(Array.isArray(knob.worldOrigin)).toBe(true);
    expect(knob.worldBounds.width).toBeGreaterThan(40);
  });

  it("sim: drawn/notDrawn/bounds/events expects and step ordering", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    const scriptPath = join(outDir, "proof-sim.json");
    writeFileSync(scriptPath, JSON.stringify({
      seed: 1, until: 1.0,
      steps: [
        { at: 0, expect: { drawn: ["track", "knob"], notDrawn: ["nope"], bounds: { knob: { within: [0, 0, 300, 180], minWidth: 40, minHeight: 40 } } } },
        // ordering: expect in the same step as a drive sees the PRE-drive state
        { at: 0.2, set: { on: true }, expect: { states: { main: "off" } } },
        { at: 0.8, expect: { states: { main: "on" }, values: { "knob.x": { gt: 30 } } } },
      ],
    }));
    const ok = await cli(["sim", toggleDoc, "--script", scriptPath, "--json"]);
    expect(ok.code, ok.text).toBe(0);

    const badPath = join(outDir, "proof-sim-bad.json");
    writeFileSync(badPath, JSON.stringify({ until: 0.2, steps: [{ at: 0.1, expect: { notDrawn: ["knob"] } }] }));
    const bad = await cli(["sim", toggleDoc, "--script", badPath, "--json"]);
    expect(bad.code).toBe(1);
    expect(bad.text).toContain("NOT to be drawn");

    // events since previous expect
    const evDoc = join(outDir, "ev.wisp.json");
    writeFileSync(evDoc, JSON.stringify({
      wisp: "0.1", name: "ev", artboard: { width: 100, height: 100, background: "#fff" },
      nodes: [{ type: "ellipse", id: "dot", cx: 50, cy: 50, rx: 10, ry: 10, fill: "#f00" }],
      clips: { c: { duration: 1, loop: "once", events: [{ t: 0.3, name: "ping" }] } },
      machine: { layers: [{ name: "main", initial: "s", states: { s: { clip: "c" } } }] },
    }));
    const evScript = join(outDir, "ev-sim.json");
    writeFileSync(evScript, JSON.stringify({ until: 0.8, steps: [{ at: 0.6, expect: { events: ["ping"], drawn: ["dot"] } }] }));
    const ev = await cli(["sim", evDoc, "--script", evScript, "--json"]);
    expect(ev.code, ev.text).toBe(0);
  });

  it("render --compare: identical passes, different frame fails above tolerance", async () => {
    if (!corePresent) return;
    const base = join(outDir, "compare-base.png");
    const first = await cli(["render", ballDoc, "-o", base, "--t", "0.45", "--json"]);
    expect(first.code, first.text).toBe(0);
    const same = await cli(["render", ballDoc, "-o", join(outDir, "compare-same.png"), "--t", "0.45", "--compare", base, "--json"]);
    expect(same.code, same.text).toBe(0);
    expect(JSON.parse(same.text).compare.diffRatio).toBe(0);
    const diff = await cli(["render", ballDoc, "-o", join(outDir, "compare-diff.png"), "--t", "0.05", "--compare", base, "--json"]);
    expect(diff.code).toBe(1);
    expect(JSON.parse(diff.text).compare.diffRatio).toBeGreaterThan(0.01);
    const loose = await cli(["render", ballDoc, "-o", join(outDir, "compare-diff.png"), "--t", "0.05", "--compare", base, "--tolerance", "1", "--json"]);
    expect(loose.code, loose.text).toBe(0);
  });

  it("render/inspect --state hold the state the way sheet --states does (FINDINGS #6)", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    // "down" is left by `when: "!pressing"`: forcing it on a live instance reverts within a step.
    const docPath = join(scratch, "press.wisp.json");
    writeFileSync(docPath, JSON.stringify({
      wisp: "0.1", name: "press", artboard: { width: 200, height: 100, background: "#ffffff" },
      nodes: [{ type: "rect", id: "btn", cx: 100, cy: 50, width: 120, height: 40, radius: 8, fill: "#4488ff" }],
      clips: { dip: { duration: 0.3, loop: "once", tracks: { "btn.y": [{ t: 0, v: 12, ease: "hold" }] } } },
      machine: {
        inputs: { pressing: { type: "bool", default: false } },
        layers: [{
          name: "press", initial: "up",
          states: { up: {}, down: { clip: "dip" } },
          transitions: [
            { from: "up", to: "down", when: "pressing" },
            { from: "down", to: "up", when: "!pressing", duration: 0.2 },
          ],
        }],
      },
    }));

    const down = join(scratch, "press-down.png");
    const held = await cli(["render", docPath, "-o", down, "--state", "press=down", "--t", "0.3", "--json"]);
    expect(held.code, held.text).toBe(0);
    const j = JSON.parse(held.text);
    expect(j.states.press).toBe("down");
    expect(j.held).toEqual([{ layer: "press", state: "down" }]);

    const human = await cli(["render", docPath, "-o", down, "--state", "press=down", "--t", "0.3"]);
    expect(human.code, human.text).toBe(0);
    expect(human.text).toContain("note: holding press=down");

    const loose = await cli(["render", docPath, "-o", join(scratch, "press-up.png"), "--t", "0.3", "--compare", down, "--json"]);
    expect(loose.code).toBe(1); // the held frame really differs from the rest pose
    expect(JSON.parse(loose.text).compare.diffRatio).toBeGreaterThan(0.05);

    const insp = await cli(["inspect", docPath, "--state", "press=down", "--t", "0.3", "--json"]);
    expect(insp.code, insp.text).toBe(0);
    const ij = JSON.parse(insp.text);
    expect(ij.states.press).toBe("down");
    expect(ij.held).toEqual([{ layer: "press", state: "down" }]);
    expect(ij.tree.find((n: { id: string }) => n.id === "btn").properties.y.effective).toBe(12);
    const restInsp = await cli(["inspect", docPath, "--t", "0.3", "--json"]);
    expect(JSON.parse(restInsp.text).tree.find((n: { id: string }) => n.id === "btn").properties.y.effective).toBe(0);

    // Unknown layer or state is a diagnostic, not a silent no-op.
    const badLayer = await cli(["inspect", docPath, "--state", "nosuch=down", "--json"]);
    expect(badLayer.code).toBe(1);
    expect(JSON.parse(badLayer.text).diagnostics[0].code).toBe("E142");
    const badState = await cli(["inspect", docPath, "--state", "press=nosuch", "--json"]);
    expect(badState.code).toBe(1);
    expect(JSON.parse(badState.text).diagnostics[0].code).toBe("E141");

    // A sheet row holds one state; asking it to hold another is a usage error, not a wrong image.
    const conflict = await cli(["sheet", docPath, "-o", join(scratch, "press-sheet.png"), "--layer", "press", "--state", "press=down", "--json"]);
    expect(conflict.code).toBe(2);
    expect(conflict.text).toContain("conflicts");
  });

  it("sheet --states and --layer hold every state for a complete row", async () => {
    if (!corePresent) return;
    const out = join(scratch, "states-sheet.png");
    const labels = ["off", "on"].flatMap((state) => ["0.33", "0.67", "1.00"].map((t) => `main=${state} t=${t}`));
    for (const mode of [["--states"], ["--layer", "main"]]) {
      const r = await cli(["sheet", toggleDoc, "-o", out, ...mode, "--frames", "3", "--set", "on=true", "--pointer", "150,90", "--json"]);
      expect(r.code, r.text).toBe(0);
      expect(JSON.parse(r.text)).toMatchObject({ frames: labels, notes: [] });
    }
  });

  it("sim continuity overrides: ignore + limits + reason, ignored list printed", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    const docPath = join(outDir, "fast.wisp.json");
    writeFileSync(docPath, JSON.stringify({
      wisp: "0.1", name: "fast", artboard: { width: 300, height: 100, background: "#fff" },
      nodes: [{ type: "rect", id: "box", cx: 60, cy: 50, width: 20, height: 20, fill: "#f00" }],
      // A teleport (hold, then 100 px in one frame), not fast smooth motion: L210 flags it.
      clips: { zip: { duration: 0.4, loop: "loop", tracks: { "box.x": [{ t: 0, v: 0 }, { t: 0.1, v: 100, ease: "hold" }, { t: 0.4, v: 0, ease: "linear" }] } } },
      machine: { layers: [{ name: "m", initial: "s", states: { s: { clip: "zip" } } }] },
    }));
    const write = async (name: string, continuity?: unknown) => {
      const p = join(outDir, name);
      writeFileSync(p, JSON.stringify({ until: 0.3, steps: [], ...(continuity ? { continuity } : {}) }));
      return p;
    };
    const plain = await cli(["sim", docPath, "--script", await write("fast-plain.json"), "--check-continuity", "--json"]);
    expect(plain.code).toBe(1);
    expect(plain.text).toContain("L210");

    const ignored = await cli(["sim", docPath, "--script", await write("fast-ignore.json", { ignore: ["box.x"], reason: "deliberate zip" }), "--check-continuity", "--json"]);
    expect(ignored.code, ignored.text).toBe(0);
    expect(JSON.parse(ignored.text).continuity).toMatchObject({ ignored: ["box.x"], reason: "deliberate zip" });

    const limited = await cli(["sim", docPath, "--script", await write("fast-limits.json", { limits: { position: 150 } }), "--check-continuity", "--json"]);
    expect(limited.code, limited.text).toBe(0);

    const human = await cli(["sim", docPath, "--script", join(outDir, "fast-ignore.json"), "--check-continuity"]);
    expect(human.code).toBe(0);
    expect(human.text).toContain("continuity: ignoring [box.x]");
    expect(human.text).toContain("deliberate zip");
  });

  it("sim continuity measures rotation across a full-turn seam", async () => {
    const { writeFileSync } = await import("node:fs");
    const docPath = join(scratch, "rotation.wisp.json");
    const script = join(scratch, "rotation.sim.json");
    writeFileSync(script, JSON.stringify({ until: 0.1, steps: [] }));
    const doc = {
      wisp: "0.1", name: "turn", artboard: { width: 60, height: 60 },
      nodes: [{ type: "rect", id: "box", cx: 30, cy: 30, width: 20, height: 20, fill: "#f00" }],
      clips: { turn: { duration: 1, tracks: { "box.rotation": [{ t: 0, v: 359 }, { t: 0.05, v: 1, ease: "hold" }] } } },
      machine: { layers: [{ name: "m", initial: "s", states: { s: { clip: "turn" } } }] },
    };
    const simulate = () => cli(["sim", docPath, "--script", script, "--check-continuity", "--json"]);
    writeFileSync(docPath, JSON.stringify(doc));
    const seam = await simulate();
    expect(seam.code, seam.text).toBe(0);
    doc.clips.turn.tracks["box.rotation"][1]!.v = 30;
    writeFileSync(docPath, JSON.stringify(doc));
    const bad = await simulate();
    expect(bad.code).toBe(1);
    expect(bad.text).toContain("popped 31.00");
  });

  it("L210 flags pops, not fast smooth motion (SPEC §11)", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    // One document per case: a single clip drives "strip.x".
    const run = async (name: string, keys: { t: number; v: number; ease?: string }[], until: number, duration = until) => {
      const docPath = join(scratch, `pop-${name}.wisp.json`);
      const script = join(scratch, `pop-${name}.sim.json`);
      writeFileSync(docPath, JSON.stringify({
        wisp: "0.1", name, artboard: { width: 390, height: 844 },
        nodes: [{ type: "rect", id: "strip", cx: 195, cy: 422, width: 390, height: 844, fill: "#123" }],
        clips: { move: { duration, loop: "once", tracks: { "strip.x": keys } } },
        machine: { layers: [{ name: "m", initial: "s", states: { s: { clip: "move" } } }] },
      }));
      writeFileSync(script, JSON.stringify({ until, steps: [] }));
      return cli(["sim", docPath, "--script", script, "--check-continuity", "--json"]);
    };

    // A full-page slide: 390 px in 0.3 s peaks around 34 px/frame — large, but never abrupt.
    const slide = await run("slide", [{ t: 0, v: 0 }, { t: 0.3, v: 390, ease: "inOutSine" }], 0.5);
    expect(slide.code, slide.text).toBe(0);

    // The same 390 px in one frame is a teleport.
    const teleport = await run("teleport", [{ t: 0, v: 0 }, { t: 0.1, v: 390, ease: "hold" }], 0.3);
    expect(teleport.code).toBe(1);
    expect(JSON.parse(teleport.text).diagnostics[0]).toMatchObject({ code: "L210", path: "strip.x" });
    expect(JSON.parse(teleport.text).diagnostics[0].message).toContain("popped 390.00");
    expect(JSON.parse(teleport.text).diagnostics[0].message).toContain("neighbouring frames changed 0.00");

    // A blink that closes 65 px in four frames is above the limit every frame, and smooth.
    const blink = await run("blink", [{ t: 0, v: 0 }, { t: 0.0667, v: 65, ease: "linear" }], 0.4);
    expect(blink.code, blink.text).toBe(0);

    // First and last frames: a missing neighbour counts as zero change, so a jump there is a pop.
    const firstFrame = await run("first", [{ t: 0, v: 0 }, { t: 1 / 60, v: 390, ease: "hold" }, { t: 0.3, v: 0, ease: "hold" }], 0.4);
    expect(firstFrame.code).toBe(1);
    expect(JSON.parse(firstFrame.text).diagnostics[0].message).toContain("at t=0.02");
    // The jump lands exactly on the last simulated frame (the clip outlives the script).
    const lastFrame = await run("last", [{ t: 0, v: 0 }, { t: 0.15, v: 390, ease: "hold" }], 0.15, 0.3);
    expect(lastFrame.code).toBe(1);
    expect(JSON.parse(lastFrame.text).diagnostics[0].message).toContain("at t=0.15");
    // The same jump one frame earlier has a neighbour after it and is still a pop.
    const lastFrameSmoothOut = await run("last-smooth", [{ t: 0, v: 0 }, { t: 0.18, v: 390, ease: "hold" }, { t: 0.25, v: 0, ease: "linear" }], 0.25);
    expect(lastFrameSmoothOut.code).toBe(1);
  });

  it("describe prints listener guards and pass: true (FINDINGS #7)", async () => {
    const { writeFileSync } = await import("node:fs");
    const docPath = join(scratch, "guards.wisp.json");
    writeFileSync(docPath, JSON.stringify({
      wisp: "0.1", name: "guards", artboard: { width: 100, height: 100 },
      nodes: [
        { type: "rect", id: "btn", cx: 50, cy: 50, width: 60, height: 30, fill: "#123456" },
        { type: "rect", id: "behind", cx: 50, cy: 90, width: 60, height: 10, fill: "#654321" },
      ],
      machine: {
        inputs: { page: { type: "number", default: 0 } },
        layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
        listeners: [
          { on: "click", target: "btn", when: "round(page) == 2", pass: true, do: [{ emit: "started" }] },
          { on: "click", target: "behind", do: [{ emit: "behind" }] },
        ],
      },
    }));
    const r = await cli(["describe", docPath, "--json"]);
    expect(r.code, r.text).toBe(0);
    const j = JSON.parse(r.text);
    expect(j.summary).toContain('click on "btn" when "round(page) == 2"');
    expect(j.summary).toContain("pass: true");
    expect(j.summary).toContain('click on "behind"');
    expect(j.listeners[0]).toMatchObject({ on: "click", target: "btn", when: "round(page) == 2", pass: true });
    expect(j.listeners[1]).toMatchObject({ target: "behind", pass: false });
    expect(j.listeners[1].when).toBeUndefined();
    // The human summary carries the same guard, not a bare trigger.
    const human = await cli(["describe", docPath]);
    expect(human.text).toContain('when "round(page) == 2"');
  });

  it("sheet --states on a tall document scales to fit instead of refusing (FINDINGS #5)", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    const states: Record<string, object> = {};
    for (let i = 0; i < 6; i++) states[`s${i}`] = {};
    const docPath = join(scratch, "tall.wisp.json");
    writeFileSync(docPath, JSON.stringify({
      wisp: "0.1", name: "tall", artboard: { width: 390, height: 844 },
      nodes: [{ type: "rect", id: "paper", cx: 195, cy: 422, width: 380, height: 800, radius: 12, fill: "#eee" }],
      machine: { layers: [
        { name: "l0", initial: "s0", states: { ...states } },
        { name: "l1", initial: "s0", states: { ...states } },
        { name: "l2", initial: "s0", states: { ...states } },
        { name: "l3", initial: "s0", states: { ...states } },
      ] },
    }));
    const out = join(scratch, "tall-sheet.png");
    const auto = await cli(["sheet", docPath, "-o", out, "--states", "--frames", "5", "--json"]);
    expect(auto.code, auto.text).toBe(0);
    const j = JSON.parse(auto.text);
    expect(j.frames).toHaveLength(120);
    expect(j.width).toBeLessThanOrEqual(1600);
    expect(j.height).toBeLessThanOrEqual(8192);
    expect(j.scale).toBeLessThan(0.5);
    expect(j.scale).toBeGreaterThan(0.1); // still readable, not a grey smear

    // An explicit --scale is honoured, and the failure says how to fix it.
    const forced = await cli(["sheet", docPath, "-o", out, "--states", "--frames", "5", "--scale", "1", "--json"]);
    expect(forced.code).toBe(1);
    const d = JSON.parse(forced.text).diagnostics[0];
    expect(d.code).toBe("LIMIT");
    expect(d.hint).toContain("--scale");
    expect(d.hint).toContain("--cols");
    expect(d.hint).toContain("--layer");
  });

  it("L210 burst rule: one-to-three-frame pops fail, smooth ramps pass (SPEC §11)", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    // Drive "strip.x" from an input through an unsprung `set` binding, one step at
    // every frame boundary, so the recorded per-frame *changes* are exactly `deltas`.
    // A step at t=(i-1)/60 is applied after frame i-1 and shows on frame i.
    const burst = async (name: string, deltas: number[]) => {
      const steps: Record<string, unknown>[] = [];
      let value = 0;
      deltas.forEach((d, i) => {
        if (d !== 0) value += d;
        steps.push({ at: i / 60, set: { x: value } });
      });
      const docPath = join(scratch, `burst-${name}.wisp.json`);
      const script = join(scratch, `burst-${name}.sim.json`);
      writeFileSync(docPath, JSON.stringify({
        wisp: "0.1", name: `burst-${name}`, artboard: { width: 600, height: 100 },
        nodes: [{ type: "rect", id: "strip", cx: 300, cy: 50, width: 80, height: 80, fill: "#123" }],
        machine: { inputs: { x: { type: "number", default: 0 } }, layers: [{ name: "m", initial: "s", states: { s: {} } }] },
        bindings: [{ target: "strip.x", expr: "x", mode: "set" }],
      }));
      writeFileSync(script, JSON.stringify({ until: (deltas.length + 2) / 60, steps }));
      return cli(["sim", docPath, "--script", script, "--check-continuity", "--json"]);
    };

    const cases: [string, number[], boolean][] = [
      ["single-frame jump", [0, 200, 0], false],
      ["teleport smeared over two frames", [0, 200, 200, 0], false],
      ["three-frame jump", [0, 130, 130, 130, 0], false],
      ["four frames of sustained motion", [0, 100, 100, 100, 100, 0], true],
      ["ease-out start", [0, 60, 50, 40, 30, 20], true],
      ["ease-in arrival", [10, 20, 40, 60, 0], true],
      ["spike inside sustained motion", [20, 20, 400, 400, 20, 20], false],
    ];
    for (const [label, deltas, passing] of cases) {
      const r = await burst(label.replace(/\W+/g, "-"), deltas);
      if (passing) expect(r.code, `${label}: ${r.text}`).toBe(0);
      else {
        expect(r.code, `${label}: ${r.text}`).toBe(1);
        const l210 = JSON.parse(r.text).diagnostics.filter((d: { code: string }) => d.code === "L210");
        expect(l210, label).toHaveLength(1);
        expect(l210[0].message).toContain("popped");
      }
    }
  });

  it("sim horizon: expect past until fails; snapshots contained + no-clobber; L210 table", async () => {
    if (!corePresent) return;
    const { writeFileSync, existsSync: exists, rmSync } = await import("node:fs");
    // review #3 probe: expect at t=20 with until 0.1 must FAIL, not pass
    const short = join(scratch, "short.sim.json");
    writeFileSync(short, JSON.stringify({ until: 0.1, steps: [{ at: 20, expect: { states: { main: "bounce" } } }] }));
    const r1 = await cli(["sim", ballDoc, "--script", short, "--json"]);
    expect(r1.code).toBe(1);
    expect(JSON.parse(r1.text).diagnostics.map((d: { code: string }) => d.code)).toContain("SIM_HORIZON");

    // snapshot containment: escaping name refused, nothing written outside
    const escapeTarget = join(scratch, "escape.png");
    rmSync(escapeTarget, { force: true });
    const esc = join(scratch, "snap-escape.json");
    writeFileSync(esc, JSON.stringify({ until: 0.2, steps: [{ at: 0.1, snapshot: "../escape.png" }] }));
    const r2 = await cli(["sim", ballDoc, "--script", esc, "--json"]);
    expect(r2.code).toBe(1);
    expect(JSON.parse(r2.text).diagnostics.map((d: { code: string }) => d.code)).toContain("SNAPSHOT_PATH");
    expect(exists(escapeTarget)).toBe(false);

    const fractional = join(scratch, "fractional.sim.json");
    writeFileSync(fractional, JSON.stringify({ until: 0.11, steps: [{ at: 0.109, expect: { states: { main: "bounce" } } }] }));
    expect((await cli(["sim", ballDoc, "--script", fractional, "--json"])).text).toContain("SIM_HORIZON");

    // Snapshot into out/ beside the script, then no-clobber and explicit overwrite.
    const snap = join(scratch, "snap-ok.json");
    writeFileSync(snap, JSON.stringify({ until: 0.2, steps: [{ at: 0.1, snapshot: "shots/frame.png" }] }));
    const snapshots = join(scratch, "out", "shots");
    rmSync(snapshots, { recursive: true, force: true });
    expect((await cli(["sim", ballDoc, "--script", snap, "--no-snapshots", "--json"])).code).toBe(0);
    expect(exists(snapshots)).toBe(false);
    expect((await cli(["sim", ballDoc, "--script", snap, "--json"])).code).toBe(0);
    expect(exists(join(snapshots, "frame.png"))).toBe(true);
    const again = await cli(["sim", ballDoc, "--script", snap, "--json"]);
    expect(again.code).toBe(1);
    expect(again.text).toContain("SNAPSHOT_EXISTS");
    expect((await cli(["sim", ballDoc, "--script", snap, "--force", "--json"])).code).toBe(0);
    const explicitOut = join(scratch, "custom-snapshots");
    rmSync(explicitOut, { recursive: true, force: true });
    expect((await cli(["sim", ballDoc, "--script", snap, "--out", explicitOut, "--json"])).code).toBe(0);
    expect(exists(join(explicitOut, "shots/frame.png"))).toBe(true);

    // L210 human output prints the limits table once
    const plain = await cli(["sim", join(outDir, "fast.wisp.json"), "--script", join(outDir, "fast-plain.json"), "--check-continuity"]);
    expect(plain.code).toBe(1);
    expect(plain.text).toContain("L210 limits (per frame at 60 fps)");
    expect(plain.text).toContain("continuity");
  });

  it("sheet --clip holds its input-guarded owner and still reports the live exit", async () => {
    const { writeFileSync } = await import("node:fs");
    const doc = JSON.parse(readFileSync(toggleDoc, "utf8"));
    doc.clips = { moving: { duration: 1 } };
    doc.machine.layers[0].states.on = { clip: "moving" };
    const switchDoc = join(scratch, "clip-switch.wisp.json");
    writeFileSync(switchDoc, JSON.stringify(doc));
    const args = ["sheet", switchDoc, "-o", join(scratch, "clip-sheet.png"), "--clip", "moving", "--frames", "3", "--json"];
    const bare = await cli(args);
    expect(bare.code, bare.text).toBe(0);
    const j = JSON.parse(bare.text);
    expect(j.frames).toEqual(["moving t=0.00", "moving t=0.33", "moving t=0.67"]);
    expect(j.notes[0]).toMatchObject({ state: "on", via: 'when "!on"' });
    expect(j.notes[0].note).toContain("in live playback");
    const held = await cli([...args, "--set", "on=true"]);
    expect(held.code, held.text).toBe(0);
    const j2 = JSON.parse(held.text);
    expect(j2.notes).toEqual([]);
    expect(j2.frames).toHaveLength(3);
  });

  it("sim accepts a snapshot prefixed with the output directory's own name", async () => {
    const scriptDir = join(scratch, "prefixed-snapshots");
    mkdirSync(scriptDir);
    const script = join(scriptDir, "sim.json");
    writeFileSync(script, JSON.stringify({ until: 0.1, steps: [
      { at: 0.05, snapshot: "out/nested/frame.png" },
      { at: 0.1, snapshot: "review/custom.png" },
    ] }));
    const r = await cli(["sim", ballDoc, "--script", script, "--json"]);
    expect(r.code, r.text).toBe(0);
    expect(existsSync(join(scriptDir, "out/nested/frame.png"))).toBe(true);
    expect(existsSync(join(scriptDir, "out/out"))).toBe(false);
    expect(existsSync(join(scriptDir, "out/review/custom.png"))).toBe(true);

    const out = join(scriptDir, "review");
    const custom = await cli(["sim", ballDoc, "--script", script, "--out", out, "--json"]);
    expect(custom.code, custom.text).toBe(0);
    expect(existsSync(join(out, "custom.png"))).toBe(true);
    expect(existsSync(join(out, "review"))).toBe(false);
  });

  it("L214 flags invisible shapes but not rescuable ones", async () => {
    if (!corePresent) return;
    const { writeFileSync } = await import("node:fs");
    const docPath = join(outDir, "invisible.wisp.json");
    writeFileSync(docPath, JSON.stringify({
      wisp: "0.1", name: "inv", artboard: { width: 100, height: 100, background: "#fff" },
      nodes: [
        { type: "ellipse", id: "ghost", cx: 20, cy: 20, rx: 10, ry: 10, fill: "#ff000000" },
        { type: "rect", id: "flat", cx: 50, cy: 50, width: 0, height: 10, fill: "#00f" },
        { type: "ellipse", id: "hiddenForever", cx: 80, cy: 20, rx: 8, ry: 8, fill: "#0f0", visible: false },
        { type: "ellipse", id: "hiddenNow", cx: 80, cy: 80, rx: 8, ry: 8, fill: "#00f", visible: false },
        { type: "ellipse", id: "solid", cx: 20, cy: 80, rx: 8, ry: 8, fill: "#00f" },
      ],
      poses: { shown: { "hiddenNow.visible": true } },
      machine: { inputs: { go: { type: "trigger" } }, layers: [{ name: "m", initial: "a", states: { a: {}, b: { pose: "shown" } }, transitions: [{ from: "a", to: "b", when: "go" }] }] },
    }));
    const r = await cli(["lint", docPath, "--json"]);
    const l214 = (JSON.parse(r.text).diagnostics as { code: string; path: string; message: string }[]).filter((d) => d.code === "L214");
    expect(l214.map((d) => d.path).sort()).toEqual(["/nodes/0", "/nodes/1", "/nodes/2"]);
    expect(l214.map((d) => d.message).join(" ")).not.toContain("hiddenNow");
  });

  it("L214 counts a hidden, unpainted shape used by a nested clip", async () => {
    const doc = join(scratch, "clip-mask.wisp.json");
    const shape = { type: "ellipse", cx: 50, cy: 50, rx: 15, ry: 15 };
    writeFileSync(doc, JSON.stringify({
      wisp: "0.1", name: "clip mask lint", artboard: { width: 100, height: 100 },
      nodes: [
        { ...shape, id: "mask", visible: false },
        { ...shape, id: "unused", visible: false },
        { id: "outer", type: "group", children: [
          { ...shape, id: "clipped", fill: "#0f0", clip: "mask" },
        ] },
      ],
    }));
    const r = await cli(["lint", doc, "--json"]);
    const findings = (JSON.parse(r.text).diagnostics as { code: string; path: string }[])
      .filter((finding) => finding.code === "L214");
    expect(findings.map((finding) => finding.path)).toEqual(["/nodes/1"]);
  });

  it("sim drawn checks use the painted bounds of axis-aligned stroked lines", async () => {
    const doc = join(scratch, "stroke-bounds.wisp.json");
    const script = join(scratch, "stroke-bounds.sim.json");
    const stroke = { color: "#f4f7fc", width: 4.5, cap: "round" };
    writeFileSync(doc, JSON.stringify({
      wisp: "0.1", name: "stroke bounds", artboard: { width: 100, height: 100 },
      nodes: [
        { id: "dash", type: "path", d: "M49 64 L64 64 L79 64", stroke },
        { id: "upright", type: "path", d: "M24 12 L24 45", stroke: { ...stroke, trimEnd: 0.5 } },
        { id: "clear", type: "path", d: "M10 10 L80 10", stroke: { ...stroke, color: "#f4f7fc00" } },
        { id: "faint", type: "path", d: "M10 20 L80 20", stroke, opacity: 0.01 },
        { id: "empty", type: "path", d: "M10 30 L80 30", stroke: { ...stroke, trimEnd: 0 } },
        { id: "onlyMoves", type: "path", d: "M10 40 M80 40", stroke },
      ],
    }));
    writeFileSync(script, JSON.stringify({ until: 0.1, steps: [{
      at: 0.05,
      expect: { drawn: ["dash", "upright"], notDrawn: ["clear", "faint", "empty", "onlyMoves"] },
    }] }));
    const r = await cli(["sim", doc, "--script", script, "--json"]);
    expect(r.code, r.text).toBe(0);
  });
});
