import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { textToNode } from "../../src/cli/text.ts";
import { run } from "../../src/cli/main.ts";
import { parse } from "../../src/core/index.ts";
import type { GroupNode, PathNode } from "../../src/core/types.ts";

const FONT = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));

const fontData = () => readFileSync(FONT);
async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

describe("wisp text", () => {
  it("lays out glyphs as a group of paths with a real advance width", () => {
    const r = textToNode("Wisp", fontData(), { size: 48, id: "word" });
    const g = r.node as GroupNode;
    expect(g.type).toBe("group");
    expect(g.children.map((c) => c.id)).toEqual(["word_0", "word_1", "word_2", "word_3"]);
    expect(r.width).toBeGreaterThan(80);
    expect(r.width).toBeLessThan(140);
    for (const c of g.children as PathNode[]) expect(c.d.startsWith("M")).toBe(true);
    // monotone layout: each glyph starts after the previous one
    const starts = (g.children as PathNode[]).map((c) => Number(c.d.match(/^M(-?[\d.]+)/)?.[1]));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("spaces advance but emit no path; ids keep string positions", () => {
    const r = textToNode("a b", fontData(), { size: 40, id: "t" });
    expect((r.node as GroupNode).children.map((c) => c.id)).toEqual(["t_0", "t_2"]);
  });

  it("letter-spacing adds space between glyphs; align shifts the group", () => {
    const plain = textToNode("III", fontData(), { size: 40 });
    const spaced = textToNode("III", fontData(), { size: 40, letterSpacing: 10 });
    expect(spaced.width - plain.width).toBeCloseTo(20, 0);
    const centered = textToNode("III", fontData(), { size: 40, align: "center", x: 200 });
    expect((centered.node as GroupNode).x).toBeCloseTo(200 - centered.width / 2, 0);
    const right = textToNode("III", fontData(), { size: 40, align: "right", x: 200 });
    expect((right.node as GroupNode).x).toBeCloseTo(200 - right.width, 0);
  });

  it("--single-path merges into one path node; output validates inside a doc", () => {
    const r = textToNode("Hi", fontData(), { size: 40, id: "hi", singlePath: true, y: 80 });
    expect(r.node.type).toBe("path");
    const doc = {
      wisp: "0.1", name: "texty", artboard: { width: 300, height: 140, background: "#fff" },
      nodes: [r.node],
    };
    const parsed = parse(doc);
    expect(parsed.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(parsed.doc).toBeTruthy();
  });

  it("CLI: -o writes the node JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-text-test-"));
    try {
      const out = join(dir, "text-word.json");
      const ok = await cli(["text", "Wisp", "--font", FONT, "--size", "48", "--id", "word", "-o", out]);
      expect(ok.code, ok.text).toBe(0);
      expect(JSON.parse(readFileSync(out, "utf8")).children).toHaveLength(4);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("CLI: missing font is a clean E100, and omitting --font is a usage error", async () => {
    const bad = await cli(["text", "x", "--font", "/nope/none.ttf", "--json"]);
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.text).diagnostics[0].code).toBe("E100");
    expect((await cli(["text", "x", "--json"])).code).toBe(2);
  });
});
