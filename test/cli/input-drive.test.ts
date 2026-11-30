import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { run } from "../../src/cli/main.ts";

const FONT_PATH = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));
const FONT_B64 = readFileSync(FONT_PATH).toString("base64");

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

/** Every input kind, one text node, one trigger-driven transition. */
function fixture(tag: string) {
  return {
    wisp: "0.1",
    name: `drive-${tag}`,
    artboard: { width: 260, height: 120, background: "#ffffff" },
    fonts: { ui: { data: FONT_B64 } },
    nodes: [
      { id: "label", type: "text", text: "${title}", font: "ui", size: 24, at: [10, 60], fill: "#000000" },
      { id: "dot", type: "ellipse", cx: 200, cy: 60, rx: 12, ry: 12, fill: "#4488ff" },
    ],
    clips: { pop: { duration: 0.2, loop: "once", tracks: { "dot.scaleX": [{ t: 0, v: 1 }, { t: 0.1, v: 1.4 }, { t: 0.2, v: 1 }] } } },
    machine: {
      inputs: {
        title: { type: "string", default: "hi", maxLength: 32 },
        level: { type: "number", default: 0.5, min: 0, max: 1 },
        on: { type: "bool", default: false },
        bump: { type: "trigger" },
      },
      layers: [{ name: "main", initial: "idle", states: { idle: {}, popped: { clip: "pop" } },
        transitions: [{ from: "idle", to: "popped", when: "bump" }, { from: "popped", to: "idle", onDone: true }] }],
    },
  };
}

it("--set checks the declared input and its kind instead of silently doing nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-drive-"));
  try {
    const docPath = join(dir, "drive.wisp.json");
    writeFileSync(docPath, JSON.stringify(fixture("set")));

    // string inputs take the text as written, even when it looks like a number or a bool
    for (const [text, want] of [["42", "42"], ["true", "true"], ["12.5", "12.5"]] as const) {
      const r = await cli(["inspect", docPath, "--set", `title=${text}`, "--t", "0.1", "--json"]);
      expect(r.code, r.text).toBe(0);
      expect(JSON.parse(r.text).tree[0].resolvedText).toBe(want);
    }
    expect(JSON.parse((await cli(["inspect", docPath, "--set", "title=Hi there", "--json"])).text).tree[0].resolvedText).toBe("Hi there");

    const unknown = await cli(["inspect", docPath, "--set", "preesing=true", "--json"]);
    expect(unknown.code).toBe(1);
    const unknownDiag = JSON.parse(unknown.text).diagnostics[0];
    expect(unknownDiag.code).toBe("E143");
    expect(unknownDiag.message).toContain("preesing");
    expect(unknownDiag.hint).toContain("bump, level, on, title");

    const wrongBool = await cli(["inspect", docPath, "--set", "on=3", "--json"]);
    expect(wrongBool.code).toBe(1);
    expect(JSON.parse(wrongBool.text).diagnostics[0].code).toBe("E144");

    const wrongNumber = await cli(["inspect", docPath, "--set", "level=high", "--json"]);
    expect(wrongNumber.code).toBe(2); // not a number at all: still a usage error
    expect(wrongNumber.text).toContain("USAGE");

    const triggerAsValue = await cli(["inspect", docPath, "--set", "bump=true", "--json"]);
    expect(triggerAsValue.code).toBe(1);
    const triggerDiag = JSON.parse(triggerAsValue.text).diagnostics[0];
    expect(triggerDiag.code).toBe("E144");
    expect(triggerDiag.hint).toContain('"fire": "bump"');

    // render and sheet use the same check (one shared path, no silent frames)
    const render = await cli(["render", docPath, "-o", join(dir, "x.png"), "--set", "nope=1", "--json"]);
    expect(render.code).toBe(1);
    expect(JSON.parse(render.text).diagnostics[0].code).toBe("E143");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("sim reports a bad set or fire per step and still runs the rest", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-drive-sim-"));
  try {
    const docPath = join(dir, "drive.wisp.json");
    writeFileSync(docPath, JSON.stringify(fixture("sim")));
    const script = (steps: unknown[]) => {
      const p = join(dir, `s-${steps.length}-${Math.random().toString(36).slice(2)}.sim.json`);
      writeFileSync(p, JSON.stringify({ until: 0.6, steps }));
      return p;
    };

    const bad = await cli(["sim", docPath, "--script", script([
      { at: 0.05, set: { title: 5 } },           // number into a string input
      { at: 0.10, set: { nope: true } },         // unknown input
      { at: 0.15, set: { on: "yes" } },          // text into a bool
      { at: 0.20, fire: "level" },               // not a trigger
      { at: 0.25, fire: "nope" },                // unknown trigger
    ]), "--json"]);
    expect(bad.code).toBe(1);
    const codes = JSON.parse(bad.text).diagnostics.map((d: { code: string; path: string }) => `${d.code} ${d.path}`);
    expect(codes).toEqual([
      "E144 /steps/0.05/set/title",
      "E143 /steps/0.1/set/nope",
      "E144 /steps/0.15/set/on",
      "E144 /steps/0.2/fire",
      "E143 /steps/0.25/fire",
    ]);
    // Nothing was driven by the bad steps, and the run still reached its horizon.
    expect(JSON.parse(bad.text).time).toBeCloseTo(0.6, 6);

    // A valid string set and a valid trigger both work.
    const good = await cli(["sim", docPath, "--script", script([
      { at: 0.05, set: { title: "Saved" } },
      { at: 0.1, expect: { values: { "label.text": { eq: "Saved" } } } },
      { at: 0.2, fire: "bump" },
      { at: 0.3, expect: { states: { main: "popped" } } },
      { at: 0.55, expect: { states: { main: "idle" } } },
    ]), "--json"]);
    expect(good.code, good.text).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("record rejects a bad drive before spending a single frame on encoding", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-drive-record-"));
  try {
    const docPath = join(dir, "drive.wisp.json");
    writeFileSync(docPath, JSON.stringify(fixture("record")));
    const scriptPath = join(dir, "bad.sim.json");
    writeFileSync(scriptPath, JSON.stringify({ until: 0.2, steps: [{ at: 0.05, set: { nope: 1 } }] }));
    const r = await cli(["record", docPath, "--script", scriptPath, "-o", join(dir, "out.mp4"), "--json"]);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.text).diagnostics[0].code).toBe("E143");
    expect(JSON.parse(r.text).diagnostics[0].path).toBe("/steps/0/set/nope");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("typegen and schema describe string inputs and rest for the host", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-drive-types-"));
  try {
    const docPath = join(dir, "drive.wisp.json");
    writeFileSync(docPath, JSON.stringify(fixture("types")));

    const out = join(dir, "drive.d.ts");
    const gen = await cli(["typegen", docPath, "-o", out, "--json"]);
    expect(gen.code, gen.text).toBe(0);
    const dts = readFileSync(out, "utf8");
    // A string input is a string to the host; a trigger is a method, not a value.
    expect(dts).toContain('"title": string;');
    expect(dts).toContain('"level": number;');
    expect(dts).toContain('"on": boolean;');
    expect(dts).toContain('export type WispTrigger = "bump";');
    expect(dts).toContain('export type WispInput = "title" | "level" | "on";');

    const schema = await cli(["schema", "InputDef", "--json"]);
    expect(schema.code, schema.text).toBe(0);
    const inputDef = JSON.parse(schema.text).types[0];
    expect(inputDef.keys.find((k: { key: string }) => k.key === "type").values).toEqual(["bool", "number", "trigger", "string"]);
    expect(inputDef.keys.find((k: { key: string }) => k.key === "maxLength")).toMatchObject({ type: "number", range: "1..4096" });

    // The codes this feature set introduces are queryable.
    const codes = await cli(["schema", "--json"]);
    const all = [...JSON.parse(codes.text).errors, ...JSON.parse(codes.text).lints].map((c: { code: string }) => c.code);
    for (const code of ["E143", "E144", "E182", "L216"]) expect(all, code).toContain(code);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("inspect reports rest and why not, and describe names a string input's default", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-drive-rest-"));
  try {
    const docPath = join(dir, "drive.wisp.json");
    writeFileSync(docPath, JSON.stringify(fixture("rest")));

    // The loop is alive (a looping clip in state `idle`? no: idle is empty), so after a quiet step it rests.
    const settled = await cli(["inspect", docPath, "--t", "0.2", "--json"]);
    expect(settled.code, settled.text).toBe(0);
    const j = JSON.parse(settled.text);
    expect(j.settled).toBe(true);
    expect(j.awake).toEqual([]);

    // A looping clip in a current state means the document never rests.
    const alive = fixture("rest-alive");
    (alive.clips as Record<string, unknown>).alive = { duration: 1, loop: "loop", tracks: { "dot.rotation": [{ t: 0, v: 0 }, { t: 1, v: 360 }] } };
    alive.machine.layers[0]!.states.idle = { clip: "alive" } as never;
    const alivePath = join(dir, "alive.wisp.json");
    writeFileSync(alivePath, JSON.stringify(alive));
    const awake = await cli(["inspect", alivePath, "--t", "0.5", "--why-awake", "--json"]);
    expect(JSON.parse(awake.text).settled).toBe(false);
    expect(JSON.parse(awake.text).awake.join(" ")).toContain("loop");

    const described = await cli(["describe", docPath, "--json"]);
    expect(JSON.parse(described.text).summary).toContain('set("title", <string>) (default hi');
    expect(JSON.parse(described.text).listeners).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
