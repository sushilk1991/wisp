/** `wisp check`: the whole rule in one call, and the script discovery it depends on. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { run } from "../../src/cli/main.ts";
import { findSimScripts, watchCheck } from "../../src/cli/check.ts";
import { parse, lint, createInstance } from "../../src/core/index.ts";
import { buildStudioManifest } from "../../studio/manifest-plugin.ts";
import { analyzeScenario } from "../../studio/scenario.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const ex = (p: string) => join(ROOT, "examples", p);
/** The number on Studio's "Continuity (n)" button. */
const continuityCount = (trace: ReturnType<typeof analyzeScenario>): number =>
  trace.continuity.reduce((n, f) => n + f.violations.length, 0);
const names = (doc: string) => findSimScripts(ex(doc)).map((p) => relative(ex(""), p)).sort();

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, lines, text: lines.join("\n") };
}

const DOC = {
  wisp: "0.1",
  name: "check-fixture",
  description: "A switch: set `on`.",
  artboard: { width: 120, height: 80 },
  nodes: [{ id: "knob", type: "ellipse", cx: 40, cy: 40, rx: 14, ry: 14, fill: "#ffffff" }],
  poses: { right: { "knob.x": 40 } },
  machine: {
    inputs: { on: { type: "bool", default: false } },
    layers: [{
      name: "main", initial: "off",
      states: { off: {}, on: { pose: "right" } },
      transitions: [{ from: "off", to: "on", when: "on", duration: 0.3 }, { from: "on", to: "off", when: "!on", duration: 0.3 }],
    }],
  },
};
const GOOD_SCRIPT = { seed: 1, until: 1, steps: [
  { at: 0.1, expect: { states: { main: "off" } } },
  { at: 0.2, set: { on: true } },
  { at: 0.8, expect: { states: { main: "on" }, values: { "knob.x": { near: 40, tol: 1 } } } },
] };

let dir = "";
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "wisp-check-")); });
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });
const write = (name: string, data: unknown) => { const p = join(dir, name); writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data)); return p; };

describe("findSimScripts", () => {
  it("matches the repository's layouts", () => {
    // sim/ scripts that name no document belong to the document named like the folder;
    // baby-base.wisp.json beside it gets none of them.
    expect(names("baby/baby.wisp.json")).toHaveLength(12);
    expect(names("baby/baby.wisp.json")).toContain("baby/sim/moods.sim.json");
    expect(names("baby/baby-base.wisp.json")).toEqual([]);
    // The longest document name wins: mascot-everywhere-demo is not mascot's.
    expect(names("mascot/mascot.wisp.json")).toEqual(["mascot/mascot-demo.sim.json", "mascot/mascot.sim.json"]);
    expect(names("mascot/mascot-everywhere.wisp.json")).toEqual(["mascot/mascot-everywhere-demo.sim.json", "mascot/mascot-everywhere.sim.json"]);
    // A shared sim/ folder: each document gets only its own.
    expect(names("ui-kit/toggle.wisp.json")).toEqual(["ui-kit/sim/toggle.sim.json"]);
    expect(names("ui-kit/tab-bar.wisp.json")).toEqual(["ui-kit/sim/tab-bar.sim.json"]);
    // `name.variant.sim.json` and `name-variant.sim.json` both belong to `name`.
    expect(names("onboarding/onboarding.wisp.json")).toEqual(["onboarding/onboarding.nav.sim.json", "onboarding/onboarding.sim.json"]);
    expect(names("proof/weather/weather.wisp.json")).toContain("proof/weather/weather-interactions.sim.json");
    expect(names("proof/weather/weather-v1.wisp.json")).toEqual([]);
    // Unnamed scripts go to the folder's name match, or to its only document.
    expect(names("proof/login-buddy/login-buddy.wisp.json")).toEqual(["proof/login-buddy/gaze.sim.json", "proof/login-buddy/login-buddy.sim.json", "proof/login-buddy/password.sim.json"]);
    expect(names("cookbook/toggle-lamp.wisp.json")).toEqual(["cookbook/toggle-lamp.sim.json"]);
  });

  it("falls back to the folder's only document", () => {
    const d = join(dir, "solo");
    mkdirSync(join(d, "sim"), { recursive: true });
    writeFileSync(join(d, "scene.wisp.json"), "{}");
    writeFileSync(join(d, "sim", "tour.sim.json"), "{}");
    expect(findSimScripts(join(d, "scene.wisp.json")).map((p) => basename(p))).toEqual(["tour.sim.json"]);
  });
});

describe("wisp check", () => {
  it("passes a good document: validate, lint, discovered sims with continuity, sheet", async () => {
    const doc = write("good.wisp.json", DOC);
    write("good.sim.json", GOOD_SCRIPT);
    const sheet = join(dir, "good-sheet.png");
    const r = await cli(["check", doc, "--sheet", sheet, "--json"]);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.text);
    expect(out).toMatchObject({ ok: true, command: "check", validate: { ok: true }, lint: { ok: true }, sim: { ok: true, expects: 2 }, sheet: { ok: true } });
    expect(out.sim.scripts).toHaveLength(1);
    expect(out.sim.scripts[0].continuity).toBeTruthy();
    expect(existsSync(sheet)).toBe(true);
    const human = await cli(["check", doc]);
    expect(human.code).toBe(0);
    expect(human.lines.at(-1)).toMatch(/^check ok — 1 sim script, 2 expects/);
  });

  it("reports a failing expect with its code, location, script and hint, and exits 1", async () => {
    const doc = write("bad.wisp.json", DOC);
    const script = write("bad.sim.json", { ...GOOD_SCRIPT, steps: [...GOOD_SCRIPT.steps, { at: 0.9, expect: { states: { main: "off" } } }] });
    const r = await cli(["check", doc, "--json"]);
    expect(r.code).toBe(1);
    const out = JSON.parse(r.text);
    expect(out.ok).toBe(false);
    const failing = out.diagnostics.filter((d: { severity: string }) => d.severity === "error");
    expect(failing).toHaveLength(1);
    expect(failing[0]).toMatchObject({ code: "SIM_EXPECT", part: "sim", script, path: "/steps/0.9" });
    expect(failing[0].hint).toBeTruthy();
    const human = await cli(["check", doc]);
    expect(human.text).toContain("FAIL");
    expect(human.text).toContain("SIM_EXPECT /steps/0.9");
    expect(human.lines.at(-1)).toBe("check FAILED: 1 of 1 sim script failed");
  });

  it("catches a pop (L210) because continuity is always on", async () => {
    const popDoc = { ...DOC, machine: { ...DOC.machine, layers: [{ ...DOC.machine.layers[0], transitions: [{ from: "off", to: "on", when: "on", duration: 0 }, { from: "on", to: "off", when: "!on", duration: 0 }] }] } };
    const doc = write("pop.wisp.json", popDoc);
    write("pop.sim.json", GOOD_SCRIPT);
    const sim = await cli(["sim", doc, "--script", join(dir, "pop.sim.json")]);
    expect(sim.code).toBe(0); // plain sim does not check continuity…
    const r = await cli(["check", doc, "--json"]);
    expect(r.code).toBe(1); // …check does.
    expect(JSON.parse(r.text).diagnostics.map((d: { code: string }) => d.code)).toContain("L210");
  });

  it("stops after validation errors and asks for a sim script when none belongs to the document", async () => {
    const broken = write("broken.wisp.json", { ...DOC, nodes: [{ id: "knob", type: "blob" }] });
    const r = JSON.parse((await cli(["check", broken, "--json"])).text);
    expect(r.ok).toBe(false);
    expect(r.validate.ok).toBe(false);
    expect(r.sim).toBeUndefined();
    const lonely = write("lonely.wisp.json", DOC);
    const l = await cli(["check", lonely, "--json"]);
    expect(l.code).toBe(1);
    expect(JSON.parse(l.text).diagnostics.find((d: { severity: string }) => d.severity === "error")).toMatchObject({ code: "CHECK_SIM", part: "sim" });
    const one = write("one-expect.sim.json", { seed: 1, until: 0.5, steps: [{ at: 0.1, expect: { states: { main: "off" } } }] });
    const thin = JSON.parse((await cli(["check", lonely, "--script", one, "--json"])).text);
    expect(thin.ok).toBe(false);
    expect(thin.diagnostics.at(-1).message).toContain("1 expect step");
  });

  it("a root layer whose name contains / is still read as a root layer", async () => {
    const doc = write("slash.wisp.json", { ...DOC, machine: { ...DOC.machine, layers: [{ ...DOC.machine.layers[0], name: "ui/main" }] } });
    const script = write("slash-only.sim.json", { seed: 1, until: 0.5, steps: [{ at: 0.1, expect: { states: { "ui/main": "off" } } }, { at: 0.2, expect: { states: { "ui/main": "off" } } }] });
    const r = JSON.parse((await cli(["check", doc, "--script", script, "--json"])).text);
    expect(r.sim.scripts[0].diagnostics).toEqual([]);
  });

  it("shows lint warnings without failing, and --strict fails on them", async () => {
    // A component that is never placed is lint L217, a warning.
    const doc = write("warn.wisp.json", { ...DOC, components: { spare: { nodes: [{ id: "dot", type: "ellipse", cx: 0, cy: 0, rx: 2, ry: 2, fill: "#fff" }] } } });
    write("warn.sim.json", GOOD_SCRIPT);
    const plain = JSON.parse((await cli(["check", doc, "--json"])).text);
    expect(plain.ok).toBe(true);
    expect(plain.diagnostics).toContainEqual(expect.objectContaining({ code: "L217", part: "lint", severity: "warning" }));
    const human = await cli(["check", doc]);
    expect(human.text).toMatch(/L217 \/components\/spare/);
    const strict = await cli(["check", doc, "--strict", "--json"]);
    expect(strict.code).toBe(1);
    expect(JSON.parse(strict.text).summary).toContain("lint finding");
  });

  it("--watch prints the first run, then only what changed", async () => {
    const doc = write("watch.wisp.json", DOC);
    const script = write("watch.sim.json", GOOD_SCRIPT);
    const lines: string[] = [];
    const ctl = new AbortController();
    const deps = { core: { parse, lint, createInstance }, extraLint: () => [], sheet: async () => ({}) };
    const done = watchCheck(doc, {}, deps, (s) => lines.push(s), false, ctl.signal);
    const until = async (pred: () => boolean) => { for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 30)); };
    await until(() => lines.some((l) => l.startsWith("watching")));
    expect(lines.some((l) => l.startsWith("check ok"))).toBe(true);
    const before = lines.length;
    writeFileSync(script, JSON.stringify({ ...GOOD_SCRIPT, steps: [...GOOD_SCRIPT.steps, { at: 0.9, expect: { states: { main: "off" } } }] }));
    await until(() => lines.slice(before).some((l) => l.startsWith("check FAILED")));
    const delta = lines.slice(before);
    expect(delta[0]).toMatch(/^\+ sim .*watch\.sim\.json: SIM_EXPECT/);
    expect(delta.some((l) => l.startsWith("validate"))).toBe(false); // only the change, not the whole report
    const fixed = lines.length;
    writeFileSync(script, JSON.stringify(GOOD_SCRIPT));
    await until(() => lines.slice(fixed).some((l) => l.startsWith("check ok")));
    expect(lines.slice(fixed).some((l) => l.startsWith("- sim") && l.includes("fixed SIM_EXPECT"))).toBe(true);
    ctl.abort();
    await done;
  });
});

describe("Studio's example index", () => {
  it("offers each document exactly the sim scripts `wisp check` runs for it", () => {
    const manifest = buildStudioManifest(ROOT);
    expect(manifest.docs.length).toBeGreaterThan(40);
    for (const doc of manifest.docs) {
      const fromCli = findSimScripts(join(ROOT, doc)).map((p) => relative(ROOT, p).split(sep).join("/")).sort();
      expect([...manifest.sims[doc]!].sort(), doc).toEqual(fromCli);
    }
    // The UI kit keeps nine documents beside one sim/ folder: each gets its own script, not all nine.
    expect(manifest.sims["examples/ui-kit/menu-toggle.wisp.json"]).toEqual(["examples/ui-kit/sim/menu-toggle.sim.json"]);
    const offered = Object.values(manifest.sims).flat();
    expect(new Set(offered).size).toBe(offered.length);
  });
});

describe("Studio's scenario runner", () => {
  it("fails no expectation in any example script, like `wisp sim`", () => {
    const manifest = buildStudioManifest(ROOT);
    const failures: string[] = [];
    let scripts = 0;
    for (const docPath of manifest.docs) {
      const { doc } = parse(readFileSync(join(ROOT, docPath), "utf8"));
      expect(doc, docPath).toBeTruthy();
      for (const sim of manifest.sims[docPath]!) {
        scripts++;
        const trace = analyzeScenario(doc!, JSON.parse(readFileSync(join(ROOT, sim), "utf8")));
        for (const e of trace.expects) {
          if (e.passed) continue;
          const why = e.checks.filter((c) => !c.passed).map((c) => `${c.label}: expected ${c.expected}, got ${c.actual}`).join("; ");
          failures.push(`${sim} t=${e.time.toFixed(2)}: ${why}`);
        }
      }
    }
    expect(scripts).toBeGreaterThan(80);
    expect(failures).toEqual([]);
  });

  it("flags no continuity pop in any example script, like `wisp check` (SPEC §11 L210)", () => {
    const manifest = buildStudioManifest(ROOT);
    const counts: string[] = [];
    let total = 0;
    for (const docPath of manifest.docs) {
      const { doc } = parse(readFileSync(join(ROOT, docPath), "utf8"));
      for (const sim of manifest.sims[docPath]!) {
        const trace = analyzeScenario(doc!, JSON.parse(readFileSync(join(ROOT, sim), "utf8")));
        const n = continuityCount(trace);
        if (n > 0) { counts.push(`${sim}: ${n}`); total += n; }
      }
    }
    expect(counts, `${counts.length} scripts, ${total} flags`).toEqual([]);
  });

  // `strip.x` follows input `x` through an unsprung binding, so a script decides each frame's change.
  const BOUND = {
    wisp: "0.1", name: "bound", description: "strip.x follows input x.", artboard: { width: 1200, height: 100 },
    nodes: [{ type: "rect", id: "strip", cx: 60, cy: 50, width: 80, height: 80, fill: "#123456" }],
    machine: { inputs: { x: { type: "number", default: 0 } }, layers: [{ name: "m", initial: "s", states: { s: {} } }] },
    bindings: [{ target: "strip.x", expr: "x", mode: "set" }],
  };
  /** A script that sets `x` once per frame, so the recorded per-frame changes are exactly `deltas`. */
  const driven = (deltas: number[]) => {
    let x = 0;
    return { until: (deltas.length + 10) / 60, steps: deltas.map((d, i) => ({ at: i / 60, set: { x: (x += d) } })) };
  };
  const both = async (name: string, script: unknown) => {
    const docPath = write(`${name}.wisp.json`, BOUND);
    const scriptPath = write(`${name}-run.json`, script);
    const r = await cli(["sim", docPath, "--script", scriptPath, "--check-continuity", "--json"]);
    const l210 = (JSON.parse(r.text).diagnostics as { code: string; path: string; message: string }[]).filter((d) => d.code === "L210");
    const { doc } = parse(JSON.stringify(BOUND));
    return { l210, trace: analyzeScenario(doc!, script as Parameters<typeof analyzeScenario>[1]) };
  };

  it("a real pop: the CLI reports one L210 and Studio one pop, at the same frame", async () => {
    // Still for 20 frames, 300 px in one frame, still again.
    const { l210, trace } = await both("pop", driven([...Array(20).fill(0), 300, ...Array(20).fill(0)]));
    expect(l210).toHaveLength(1);
    expect(l210[0]!.path).toBe("strip.x");
    expect(continuityCount(trace)).toBe(1);
    // The 300 px step is set at t=20/60, after frame 20 was drawn, so it shows on frame 21.
    const frame = trace.continuity[0]!.frame;
    expect(frame).toBe(21);
    expect(l210[0]!.message).toContain(`one frame at t=${(frame / 60).toFixed(2)}`);
  });

  it("fast but smooth motion: 30 px every frame for half a second is flagged by neither", async () => {
    const { l210, trace } = await both("smooth", driven([0, ...Array(30).fill(30), 0]));
    expect(l210).toEqual([]);
    expect(continuityCount(trace)).toBe(0);
  });
});
