import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema } from "../../src/cli/schema.ts";
import { generateTypes } from "../../src/cli/typegen.ts";
import { run } from "../../src/cli/main.ts";
import type { WispDoc } from "../../src/core/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const spec = readFileSync(join(root, "docs/SPEC.md"), "utf8");
const schema = buildSchema();

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

describe("schema covers SPEC §3.1 animatable properties", () => {
  it("every property in the §3.1 table is an animatable schema key", () => {
    const section = spec.slice(spec.indexOf("### 3.1"), spec.indexOf("Everything else"));
    const names = new Set<string>();
    for (const line of section.split("\n")) {
      if (!line.startsWith("|")) continue;
      for (const tok of line.matchAll(/`([^`]+)`/g)) {
        for (const part of tok[1]!.split(",")) {
          const name = part.trim().replace(/^emitter\s+/, "");
          if (/^[A-Za-z][A-Za-z0-9.]*$/.test(name) && !/^[EL]\d{3}$/.test(name)) names.add(name);
        }
      }
    }
    // table mentions these at minimum
    for (const must of ["rotation", "scale", "d", "fill", "visible", "rate"]) expect(names.has(must), must).toBe(true);

    const animatable = new Set<string>();
    for (const t of schema.types) for (const k of t.keys) if (k.animatable) animatable.add(k.key);
    for (const [type, prefix] of [
      ["Stroke", "stroke"], ["LinearGradient", "fill"], ["RadialGradient", "fill"], ["GradientStop", "fill.stops.<i>"],
    ] as const) {
      for (const k of schema.types.find((t) => t.name === type)!.keys) {
        if (k.animatable) animatable.add(`${prefix}.${k.key}`);
      }
    }

    for (const name of names) expect(animatable.has(name), `§3.1 property "${name}" missing from schema animatable keys`).toBe(true);
  });
});

describe("schema covers SPEC §11-§12 codes", () => {
  it("every E…/L… code in the spec is listed with a meaning", () => {
    const section = spec.slice(spec.indexOf("## 11."), spec.indexOf("## 13."));
    const codes = new Set<string>();
    for (const m of section.matchAll(/`([EL]\d{3})`/g)) codes.add(m[1]!);
    for (const m of section.matchAll(/`([EL])(\d{3})`–`\1(\d{3})`/g)) {
      for (let n = Number(m[2]); n <= Number(m[3]); n++) codes.add(`${m[1]}${n}`);
    }
    expect(codes.size).toBeGreaterThan(40);
    const listed = new Map([...schema.errors, ...schema.lints].map((c) => [c.code, c.meaning]));
    for (const code of codes) {
      expect(listed.has(code), `SPEC code ${code} missing from schema`).toBe(true);
      expect(listed.get(code)!.length).toBeGreaterThan(3);
    }
    expect(listed.has("L214")).toBe(true); // CLI lint, round 2
  });
});

describe("wisp schema command", () => {
  it("--json carries schemaVersion and counts", async () => {
    const r = await cli(["schema", "--json"]);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.text);
    expect(j.schemaVersion).toBe("0.2.2");
    expect(j.limits.length).toBeGreaterThanOrEqual(10);
    expect((j.errors as { code: string }[]).map((e) => e.code)).toContain("E170");
    expect(j.expressionNames.join(" ")).toContain("pointer.present");
    expect(j.counts.properties).toBeGreaterThan(150);
    expect(j.counts.codes).toBeGreaterThan(40);
    expect(j.easings).toContain("inOutSine");
    expect(j.expressionFunctions.map((f: { name: string }) => f.name).join(" ")).toContain("lookX");
    expect(j.expressionFunctions.map((f: { name: string }) => f.name).join(" ")).toContain("prop(");
  });
  it("per-type, --search and --animatable filters", async () => {
    const t = await cli(["schema", "ellipse", "--json"]);
    const tj = JSON.parse(t.text);
    expect(tj.types.map((x: { name: string }) => x.name)).toEqual(["EllipseNode"]);
    expect(tj.types[0].keys.map((k: { key: string }) => k.key)).toContain("fillRule");

    const text = await cli(["schema", "text", "--json"]);
    expect(text.code).toBe(0);
    const textKeys = JSON.parse(text.text).types[0].keys.map((k: { key: string }) => k.key);
    expect(textKeys).toEqual(expect.arrayContaining(["fill", "stroke", "shadow"]));
    expect(textKeys).not.toContain("fillRule");

    const sim = await cli(["schema", "SimStep", "--json"]);
    expect(sim.code).toBe(0);
    expect(JSON.parse(sim.text).types[0].keys).toContainEqual(expect.objectContaining({ key: "cancel", type: "true" }));

    const s = await cli(["schema", "--search", "rotation", "--json"]);
    const sj = JSON.parse(s.text);
    expect(sj.types.length).toBeGreaterThan(0);
    const matchedKeys = sj.types.flatMap((ty: { name: string; keys: { key: string }[] }) => ty.keys.map((k) => `${ty.name}.${k.key}`));
    expect(matchedKeys).toContain("GroupNode.rotation");
    expect(matchedKeys).not.toContain("GroupNode.clip"); // filtered out
    // search also matches notes ("origin: rotation/scale/skew pivot"), by design

    const a = await cli(["schema", "--animatable", "--json"]);
    const aj = JSON.parse(a.text);
    for (const ty of aj.types) for (const k of ty.keys) expect(k.animatable).toBe(true);
  });
  it("unknown type is an E102 diagnostic", async () => {
    const r = await cli(["schema", "frobnicator", "--json"]);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.text).diagnostics[0].code).toBe("E102");
  });
});

describe("typegen", () => {
  it("emits unions for inputs, triggers, layers/states and events", async () => {
    const out = join(here, "out/toggle.d.ts");
    const r = await cli(["typegen", join(root, "examples/hello/toggle.wisp.json"), "-o", out, "--json"]);
    expect(r.code, r.text).toBe(0);
    const text = readFileSync(out, "utf8");
    expect(text.split("\n")[0]).toContain("from ../../../examples/hello/toggle.wisp.json");
    expect(text).toContain('"on": boolean');
    expect(text).toContain("export type MainState = \"off\" | \"on\"");
    expect(text).toContain("export type WispTrigger = never");

    const doc = JSON.parse(readFileSync(join(root, "examples/hello/toggle.wisp.json"), "utf8")) as WispDoc;
    doc.machine!.inputs = { ...doc.machine!.inputs, go: { type: "trigger" }, label: { type: "string", default: "Hi" } };
    doc.clips = { c: { duration: 1, events: [{ t: 0.5, name: "ping" }] } };
    const gen = generateTypes(doc, "x.json");
    expect(gen).toContain("export type WispTrigger = \"go\"");
    expect(gen).toContain('"label": string');
    expect(gen).toContain("export type WispEventName = \"ping\"");
    expect(existsSync(out)).toBe(true);
  });
});
