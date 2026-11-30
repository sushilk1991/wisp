import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { run } from "../../src/cli/main.ts";
import { parseTrueTypeBase64 } from "../../src/core/font.ts";
import { callWispTool } from "../../src/mcp/tools.ts";

const FONT_PATH = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));
const FONT_B64 = readFileSync(FONT_PATH).toString("base64");

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

describe("0.2.1 CLI and MCP: sim expect.settled, inspect --why-awake, string --set, font --range", () => {
  it("inspect --why-awake and --set with string input, plus sim expect.settled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-cli-021-"));
    try {
      const docPath = join(dir, "label.wisp.json");
      writeFileSync(
        docPath,
        JSON.stringify(
          {
            wisp: "0.1",
            name: "label-demo",
            artboard: { width: 200, height: 100 },
            fonts: { ui: { data: FONT_B64 } },
            nodes: [
              { id: "lbl", type: "text", text: "Hi ${title}", font: "ui", size: 24, at: [10, 50], fill: "#fff" },
            ],
            machine: {
              inputs: { title: { type: "string", default: "World", maxLength: 32 } },
              layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
            },
          },
          null,
          2,
        ),
      );

      // inspect with string --set (even numeric-looking text stays a string!)
      const insp = await cli(["inspect", docPath, "--set", "title=42", "--t", "0.1", "--json"]);
      expect(insp.code, insp.text).toBe(0);
      const inspJson = JSON.parse(insp.text);
      expect(inspJson.settled).toBe(true);
      expect(inspJson.awake).toEqual([]);
      expect(inspJson.tree[0].resolvedText).toBe("Hi 42");

      // inspect --why-awake at t=0 (before first advance) vs t=0.1 (settled)
      const awake0 = await cli(["inspect", docPath, "--why-awake", "--json"]);
      expect(awake0.code).toBe(0);
      expect(JSON.parse(awake0.text).settled).toBe(false);
      expect(JSON.parse(awake0.text).awake.length).toBeGreaterThan(0);

      const awake1 = await cli(["inspect", docPath, "--t", "0.1", "--why-awake"]);
      expect(awake1.code).toBe(0);
      expect(awake1.text).toContain("settled");

      // sim with string set + expect.settled + expect.values eq string
      const simPath = join(dir, "label.sim.json");
      writeFileSync(
        simPath,
        JSON.stringify({
          until: 0.2,
          steps: [
            { at: 0.05, expect: { settled: true, values: { "lbl.text": { eq: "Hi World" } } } },
            { at: 0.05, set: { title: "Wisp" } },
            { at: 0.1, expect: { settled: true, values: { "lbl.text": { eq: "Hi Wisp" } } } },
          ],
        }),
      );
      const simRes = await cli(["sim", docPath, "--script", simPath, "--json"]);
      expect(simRes.code, simRes.text).toBe(0);
      expect(JSON.parse(simRes.text).ok).toBe(true);

      // Failing expect.settled reports diagnostic
      const badSimPath = join(dir, "bad.sim.json");
      writeFileSync(
        badSimPath,
        JSON.stringify({
          until: 0.1,
          steps: [{ at: 0.05, expect: { settled: false } }],
        }),
      );
      const badRes = await cli(["sim", docPath, "--script", badSimPath, "--json"]);
      expect(badRes.code).toBe(1);
      expect(JSON.parse(badRes.text).diagnostics[0].code).toBe("SIM_EXPECT");

      // MCP wisp_inspect passes through whyAwake and string set
      const mcpRes = await callWispTool(
        "wisp_inspect",
        { file: "label.wisp.json", set: { title: "MCP" }, t: 0.1, whyAwake: true },
        dir,
        run,
      );
      expect(mcpRes.isError).toBeUndefined();
      expect(mcpRes.structuredContent?.settled).toBe(true);
      expect(mcpRes.structuredContent?.awake).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("font embed --range ascii and --range digits subsets the expected glyphs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-font-range-"));
    try {
      const docPath = join(dir, "doc.wisp.json");
      writeFileSync(
        docPath,
        JSON.stringify({
          wisp: "0.1",
          name: "range-test",
          artboard: { width: 200, height: 100 },
          nodes: [{ id: "t", type: "text", text: "${title}", font: "ui", size: 24, fill: "#fff" }],
          machine: {
            inputs: { title: { type: "string", default: "" } },
            layers: [{ name: "m", initial: "a", states: { a: {} } }],
          },
        }),
      );

      // --range digits embeds 0..9, omits letters like 'A' -> lint reports L216
      const dig = await cli(["font", "embed", docPath, "--name", "ui", "--file", FONT_PATH, "--range", "digits", "--json"]);
      expect(dig.code, dig.text).toBe(0);
      const digDoc = JSON.parse(readFileSync(docPath, "utf8"));
      const digFont = parseTrueTypeBase64(digDoc.fonts.ui.data);
      expect(digFont.ok).toBe(true);
      if (digFont.ok) {
        expect(digFont.font.glyphIndex("0".codePointAt(0)!)).toBeGreaterThan(0);
        expect(digFont.font.glyphIndex("9".codePointAt(0)!)).toBeGreaterThan(0);
        expect(digFont.font.glyphIndex("A".codePointAt(0)!)).toBe(0);
      }
      const lintDig = await cli(["lint", docPath, "--json"]);
      expect(JSON.parse(lintDig.text).diagnostics.some((d: { code: string }) => d.code === "L216")).toBe(true);

      // --range ascii embeds all printable ASCII -> L216 clears
      const asc = await cli(["font", "embed", docPath, "--name", "ui", "--file", FONT_PATH, "--range", "ascii", "--json"]);
      expect(asc.code, asc.text).toBe(0);
      const lintAsc = await cli(["lint", docPath, "--json"]);
      expect(JSON.parse(lintAsc.text).diagnostics.some((d: { code: string }) => d.code === "L216")).toBe(false);

      // Unknown range exits 2
      const badRange = await cli(["font", "embed", docPath, "--name", "ui", "--file", FONT_PATH, "--range", "klingon"]);
      expect(badRange.code).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
