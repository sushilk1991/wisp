/** The tools' side of bones (SPEC §22.6): the overlay, inspect, describe, schema, continuity. */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli/main.ts";

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

const ARM = {
  wisp: "0.1",
  name: "arm",
  description: "An arm that reaches for the pointer.",
  artboard: { width: 320, height: 240, background: "#fff6e8" },
  nodes: [
    { id: "arm", type: "path", d: "M 60 120 L 200 120", fill: null,
      stroke: { color: "#ff8a5c", width: 24, cap: "round", join: "round" }, skin: { bones: ["upperArm", "forearm"] } },
    { id: "upperArm", type: "bone", from: [60, 120], to: [130, 120], children: [
      { id: "forearm", type: "bone", to: [200, 120], children: [
        { id: "hand", type: "ellipse", cx: 200, cy: 120, rx: 14, ry: 14, fill: "#ffb38a" } ] } ] },
  ],
  machine: { layers: [{ name: "main", initial: "idle", states: { idle: {} } }] },
  constraints: [
    { type: "ik", bones: ["upperArm", "forearm"], bend: 1, target: { x: "pointer.x", y: "pointer.y" }, spring: { smooth: 0.08 } },
  ],
};

describe("wisp CLI: bones", () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-bones-"));
  const doc = join(dir, "arm.wisp.json");
  writeFileSync(doc, JSON.stringify(ARM));

  it("validates and lints the document clean", async () => {
    expect((await cli(["validate", doc, "--json"])).code).toBe(0);
    const lint = JSON.parse((await cli(["lint", doc, "--json"])).text);
    expect(lint.diagnostics.filter((d: { code: string }) => d.code !== "L211")).toEqual([]);
  });

  it("render --bones draws the skeleton over the picture and leaves the plain render alone", async () => {
    const plain = join(dir, "plain.png"), again = join(dir, "again.png"), bones = join(dir, "bones.png");
    expect((await cli(["render", doc, "-o", plain, "--t", "1", "--pointer", "150,60"])).code).toBe(0);
    expect((await cli(["render", doc, "-o", again, "--t", "1", "--pointer", "150,60"])).code).toBe(0);
    expect((await cli(["render", doc, "-o", bones, "--t", "1", "--pointer", "150,60", "--bones"])).code).toBe(0);
    expect(readFileSync(plain).equals(readFileSync(again))).toBe(true);
    expect(readFileSync(plain).equals(readFileSync(bones))).toBe(false);
    const cmp = JSON.parse((await cli(["render", doc, "-o", join(dir, "c.png"), "--t", "1", "--pointer", "150,60", "--bones", "--compare", plain, "--tolerance", "1", "--json"])).text);
    expect(cmp.compare.diffRatio).toBeGreaterThan(0.001);
    expect(cmp.compare.diffRatio).toBeLessThan(0.1);
  });

  it("sheet --bones writes a sheet", async () => {
    const out = join(dir, "sheet.png");
    const r = JSON.parse((await cli(["sheet", doc, "-o", out, "--states", "--pointer", "150,60", "--bones", "--json"])).text);
    expect(r.ok).toBe(true);
    expect(readFileSync(out).length).toBeGreaterThan(1000);
  });

  it("inspect lists bones, skins and constraints with their numbers", async () => {
    const r = JSON.parse((await cli(["inspect", doc, "--t", "2", "--pointer", "150,60", "--json"])).text);
    expect(r.bones.map((b: { id: string }) => b.id)).toEqual(["upperArm", "forearm"]);
    const tip = r.bones[1].to as number[];
    expect(tip[0]).toBeCloseTo(150, 0);
    expect(tip[1]).toBeCloseTo(60, 0);
    expect(r.bones[1].parent).toBe("upperArm");
    expect(r.skins[0]).toMatchObject({ path: "arm", bones: ["upperArm", "forearm"], falloff: 17.5, detail: 8 });
    expect(r.skins[0].points).toBeGreaterThan(20);
    expect(r.constraints[0]).toMatchObject({ index: 0, type: "ik", bones: ["upperArm", "forearm"], bend: 1 });
    expect(r.tree.find((n: { id: string }) => n.id === "hand").type).toBe("ellipse");
    const rot = r.tree.find((n: { id: string }) => n.id === "forearm").properties.rotation;
    expect(rot.drivers).toEqual([{ kind: "constraint", index: 0, type: "ik" }]);
    const text = (await cli(["inspect", doc, "--t", "2", "--pointer", "150,60"])).text;
    expect(text).toContain("bones (artboard coordinates, now):");
    expect(text).toContain("constraints:");
  });

  it("inspect says how far an ik target is, how far the limb reaches, and why the tip is not on it", async () => {
    // The shoulder is at (60,120) and the two bones are 70 px each: reach 140.
    const at = async (pointer: string) => JSON.parse((await cli(["inspect", doc, "--t", "3", "--pointer", pointer, "--json"])).text).constraints[0];
    const far = await at("300,120");
    expect(far).toMatchObject({ reach: 140, clamped: "reach", mixNow: 1, targetAt: [300, 120] });
    expect(far.distance).toBeCloseTo(240, 1);
    expect(far.gap).toBeCloseTo(100, 1); // the arm lies straight along +x and stops 100 px short
    const inReach = await at("150,60");
    expect(inReach.clamped).toBeNull();
    expect(inReach.distance).toBeCloseTo(Math.hypot(90, 60), 1);
    expect(inReach.gap).toBeLessThan(0.05);
    expect(inReach.springLag).toBeLessThan(0.05);
    expect((await at("60,120")).clamped).toBe("pivot");

    const text = async (pointer: string) => (await cli(["inspect", doc, "--t", "3", "--pointer", pointer])).text;
    expect(await text("300,120")).toContain("reach 140 px; tip is 100 px from the target: out of reach by 100 px");
    expect(await text("150,60")).toContain("tip is 0 px from the target: reached");
    // Just after the pointer moves, the spring has not brought the target there yet.
    expect((await cli(["inspect", doc, "--t", "0.05", "--pointer", "150,60"])).text).toContain("px from where its spring is taking it");
  });

  it("inspect names the reason when an ik is off, and reads constraints inside a component", async () => {
    const off = join(dir, "off.wisp.json");
    writeFileSync(off, JSON.stringify({ ...ARM, constraints: [{ ...ARM.constraints[0], mix: 0 }] }));
    expect((await cli(["inspect", off, "--t", "1", "--pointer", "150,60"])).text).toContain("mix is 0: the ik is off");

    const placed = join(dir, "placed.wisp.json");
    writeFileSync(placed, JSON.stringify({
      ...ARM, nodes: [{ id: "L", type: "instance", of: "limb", x: 20, y: 0 }],
      components: { limb: { nodes: ARM.nodes, constraints: [{ type: "ik", bones: ["upperArm", "forearm"], bend: -1, soften: 0, target: { x: "150", y: "60" } }] } },
      constraints: undefined,
    }));
    const c = JSON.parse((await cli(["inspect", placed, "--t", "1", "--json"])).text).constraints[0];
    expect(c).toMatchObject({ scope: "L", bones: ["L/upperArm", "L/forearm"], bend: -1, targetAt: [170, 60], reach: 140, clamped: null });
    expect(c.gap).toBeLessThan(0.05);
  });

  it("skill rigging prints the rigging guide; an unknown guide is a usage error", async () => {
    const guide = await cli(["skill", "rigging"]);
    expect(guide.code).toBe(0);
    expect(guide.text).toContain("# Rigging");
    expect(guide.text).toContain("one straight line with a thick round stroke");
    expect(JSON.parse((await cli(["skill", "rigging", "--json"])).text).skill).toContain("# Rigging");
    expect((await cli(["skill"])).text).toContain("# Wisp authoring guide");
    expect((await cli(["skill", "nope"])).code).toBe(2);
  });

  it("inspect --skin prints one row per subdivided point, summing to 1", async () => {
    const r = JSON.parse((await cli(["inspect", doc, "--skin", "arm", "--json"])).text);
    expect(r.skin.bones).toEqual(["upperArm", "forearm"]);
    expect(r.skin.points.length).toBeGreaterThan(20);
    for (const p of r.skin.points) expect(Math.abs(p.weights[0] + p.weights[1] - 1)).toBeLessThan(1e-12);
    expect(r.skin.points[0].weights).toEqual([1, 0]);
    expect(r.skin.points[r.skin.points.length - 1].weights).toEqual([0, 1]);
    const missing = await cli(["inspect", doc, "--skin", "hand", "--json"]);
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.text).diagnostics[0].code).toBe("E202");
  });

  it("inspect --skin --json gives rows that work as skin.weights and draw the same thing", async () => {
    const { parse, createInstance } = await import("../../src/core/index.ts");
    const source = JSON.parse(readFileSync("examples/bones/bones.wisp.json", "utf8"));
    const rows = JSON.parse((await cli(["inspect", "examples/bones/bones.wisp.json", "--skin", "tailFur", "--json"])).text).skin.points
      .map((p: { weights: number[] }) => p.weights);
    expect(rows[0]).toHaveLength(7);
    const explicit = structuredClone(source);
    const find = (nodes: { id: string; children?: unknown[] }[]): { skin: { weights?: number[][] } } | undefined => {
      for (const n of nodes) {
        if (n.id === "tailFur") return n as never;
        const hit = n.children ? find(n.children as never) : undefined;
        if (hit) return hit;
      }
      return undefined;
    };
    find(explicit.nodes)!.skin.weights = rows;
    const a = parse(source), b = parse(explicit);
    expect(b.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const ia = createInstance(a.doc!, { seed: 1 }), ib = createInstance(b.doc!, { seed: 1 });
    for (let i = 0; i < 90; i++) { ia.advance(1 / 60); ib.advance(1 / 60); }
    const tail = (inst: typeof ia) => (inst.displayList().ops.find((o) => o.op === "path" && o.id === "tailFur") as { segs: (string | number)[][] }).segs;
    const sa = tail(ia), sb = tail(ib);
    expect(sb.length).toBe(sa.length);
    let worst = 0;
    for (let i = 0; i < sa.length; i++) for (let k = 1; k < sa[i]!.length; k++) worst = Math.max(worst, Math.abs((sa[i]![k] as number) - (sb[i]![k] as number)));
    expect(worst).toBeLessThan(1e-9);
  });

  it("describe says what the rig does; schema knows the new types", async () => {
    const d = (await cli(["describe", doc])).text;
    expect(d).toContain("Rig: 2 bones");
    expect(d).toContain("ik: the tip of forearm reaches for the point");
    const bone = (await cli(["schema", "bone"])).text;
    expect(bone).toContain("BoneNode.from");
    expect((await cli(["schema", "--search", "falloff"])).text).toContain("Skin.falloff");
    expect((await cli(["schema", "ik"])).text).toContain("IkConstraint.bend");
  });

  it("sim reads a bone's tip and the continuity check watches rotations a constraint writes", async () => {
    const reach = join(dir, "arm.sim.json");
    writeFileSync(reach, JSON.stringify({ seed: 1, until: 3, steps: [
      { at: 0, pointer: [150, 60] },
      { at: 1.5, expect: { values: { "forearm.tipX": { near: 150, tol: 1 }, "forearm.tipY": { near: 60, tol: 1 } } } },
      { at: 2.9, expect: { settled: true } },
    ] }));
    const ok = JSON.parse((await cli(["sim", doc, "--script", reach, "--check-continuity", "--no-snapshots", "--json"])).text);
    expect(ok.ok).toBe(true);

    // The same arm with no spring snaps when the pointer jumps: the check must see it on the bones.
    const snappy = join(dir, "snappy.wisp.json");
    writeFileSync(snappy, JSON.stringify({ ...ARM, constraints: [{ ...ARM.constraints[0], spring: undefined }] }));
    const jump = join(dir, "snappy.sim.json");
    writeFileSync(jump, JSON.stringify({ seed: 1, until: 2, steps: [
      { at: 0, pointer: [150, 60] },
      { at: 1, pointer: [90, 200] },
      { at: 1.5, expect: { values: { "forearm.tipX": { near: 90, tol: 1 } } } },
      { at: 1.9, expect: { values: { "forearm.tipY": { near: 200, tol: 1 } } } },
    ] }));
    const popped = await cli(["sim", snappy, "--script", jump, "--check-continuity", "--no-snapshots", "--json"]);
    expect(popped.code).toBe(1);
    const diags = JSON.parse(popped.text).diagnostics as { code: string; message: string }[];
    expect(diags.some((d) => d.code === "L210" && /(upperArm|forearm)\.rotation/.test(d.message))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
});
