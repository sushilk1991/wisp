import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli/main.ts";
import { diffDocs } from "../../src/cli/diff.ts";
import type { WispDoc } from "../../src/core/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out");
beforeAll(() => mkdirSync(outDir, { recursive: true }));

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

const base = (): WispDoc => ({
  wisp: "0.1",
  name: "diffdoc",
  artboard: { width: 200, height: 200, background: "#fff" },
  nodes: [
    { type: "group", id: "face", children: [
      { type: "ellipse", id: "lidL", cx: 60, cy: 80, rx: 12, ry: 6, fill: "#333" },
    ]},
    { type: "ellipse", id: "tearL", cx: 60, cy: 100, rx: 4, ry: 7, fill: "#6ec6ff", visible: false },
  ],
  clips: {
    blink: { duration: 0.3, loop: "once", tracks: { "lidL.y": [{ t: 0, v: 0 }, { t: 0.04, v: 3 }, { t: 0.07, v: 6 }, { t: 0.2, v: 0 }] } },
  },
  poses: { wet: { "tearL.visible": true } },
  machine: {
    inputs: { go: { type: "trigger" } },
    layers: [{ name: "mood", initial: "idle", states: { idle: { clip: "blink" } },
      transitions: [{ from: "idle", to: "idle", when: "go" }] }],
  },
});

function write(name: string, doc: unknown): string {
  const p = join(outDir, name);
  writeFileSync(p, typeof doc === "string" ? doc : JSON.stringify(doc, null, 2));
  return p;
}

describe("wisp diff", () => {
  it("identical docs (even reformatted) diff clean, exit 0", async () => {
    const a = base();
    const reverseKeys = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(reverseKeys);
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).reverse().map(([k, x]) => [k, reverseKeys(x)]));
      return v;
    };
    const reordered = JSON.stringify(reverseKeys(a));
    const r = await cli(["diff", write("diff-a.json", a), write("diff-b.json", reordered), "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.text).changes).toEqual([]);
  });

  it("keyframe, state-added and node-moved messages read like a review", async () => {
    const a = base();
    const b = base();
    // key 2: t 0.07 -> 0.10
    (b.clips!["blink"]!.tracks!["lidL.y"] as { t: number }[])[2]!.t = 0.1;
    // state cry added
    b.machine!.layers[0]!.states["cry"] = { clip: "blink" };
    // tearL moved under face
    const tear = b.nodes.pop()!;
    (b.nodes[0] as { children: unknown[] }).children.push(tear);
    const r = await cli(["diff", write("diff-a2.json", a), write("diff-b2.json", b)]);
    expect(r.code).toBe(1);
    expect(r.text).toContain("clip `blink`: `lidL.y` key 2: t 0.07 → 0.1");
    expect(r.text).toContain("state `cry` added to layer `mood`");
    expect(r.text).toContain("node `tearL` moved from `root` to `face`");
  });

  it("node prop, pose, input and transition changes", async () => {
    const a = base();
    const b = base();
    (b.nodes[1] as { fill: string }).fill = "#ff0000";
    b.poses!["wet"]!["tearL.opacity"] = 0.5;
    b.machine!.inputs!["energy"] = { type: "number", default: 0.5, min: 0, max: 1 };
    b.machine!.layers[0]!.transitions![0]!.duration = 0.5;
    const { changes } = diffDocs(a, b);
    const msgs = changes.map((c) => c.message).join("\n");
    expect(msgs).toContain("node `tearL`: `fill`: #6ec6ff → #ff0000");
    expect(msgs).toContain("pose `wet`: `tearL.opacity` added (0.5)");
    expect(msgs).toContain("input `energy` added");
    expect(msgs).toContain("`duration`: (none) → 0.5");
  });

  it("-o writes a side-by-side sheet only for states whose rendering changed", async () => {
    const a = base();
    const b = base();
    (b.nodes[1] as { visible: boolean }).visible = true;
    const png = join(outDir, "diff.png");
    const r = await cli(["diff", write("diff-a3.json", a), write("diff-b3.json", b), "-o", png, "--json"]);
    expect(r.code).toBe(1);
    const j = JSON.parse(r.text);
    expect(j.renderedChanged.length).toBeGreaterThan(0);
    expect(j.renderedChanged[0]).toMatchObject({ layer: "mood", state: "idle" });
    expect(readFileSync(png).subarray(1, 4).toString("latin1")).toBe("PNG");

    const same = await cli(["diff", write("diff-a4.json", base()), write("diff-b4.json", base()), "-o", join(outDir, "diff-none.png"), "--json"]);
    expect(same.code).toBe(0);
    expect(JSON.parse(same.text).renderedChanged).toEqual([]);
    expect(existsSync(join(outDir, "diff-none.png"))).toBe(false);
  });

  it("usage: one file is exit 2", async () => {
    const r = await cli(["diff", write("diff-a5.json", base()), "--json"]);
    expect(r.code).toBe(2);
  });
});
