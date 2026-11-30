import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli/main.ts";
import { callWispTool } from "../../src/mcp/tools.ts";

async function cli(argv: string[]) {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}

const COMP_DOC = {
  wisp: "0.1" as const,
  name: "cli-comp-test",
  description: "Test component CLI tools.",
  artboard: { width: 320, height: 140, background: "#141824" },
  palette: { off: "#3a3f4b", gold: "#ffd166" },
  components: {
    star: {
      nodes: [
        { id: "shape", type: "rect" as const, cx: 0, cy: 0, width: 32, height: 32, radius: 6, fill: "$off" },
      ],
      clips: {
        lit: { duration: 0.2, loop: "once" as const, tracks: { "shape.fill": "$gold", "shape.scale": 1.15 } },
      },
      machine: {
        inputs: { on: { type: "bool" as const, default: false } },
        layers: [
          {
            name: "main",
            initial: "off",
            states: { off: {}, on: { clip: "lit" } },
            transitions: [
              { from: "off", to: "on", when: "on", duration: 0.1 },
              { from: "on", to: "off", when: "!on", duration: 0.1 },
            ],
          },
        ],
        listeners: [{ on: "click" as const, target: "shape", do: [{ emit: "pick" }] }],
      },
    },
  },
  nodes: [
    { id: "s1", type: "instance" as const, of: "star", x: 100, y: 70, inputs: { on: "rating >= 1" } },
    { id: "s2", type: "instance" as const, of: "star", x: 220, y: 70, inputs: { on: "rating >= 2" } },
  ],
  machine: {
    inputs: { rating: { type: "number" as const, default: 1, min: 0, max: 2 } },
    layers: [{ name: "root", initial: "idle", states: { idle: {} } }],
    listeners: [
      { on: "event" as const, from: "s1", name: "pick", do: [{ set: { rating: 1 } }] },
      { on: "event" as const, from: "s2", name: "pick", do: [{ set: { rating: 2 } }] },
    ],
  },
};

describe("0.2.2 CLI & MCP components tooling", () => {
  it("inspect shows instance subtrees, describe lists components, typegen emits component types, and sheet --component renders alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-comp-cli-"));
    try {
      const docPath = join(dir, "stars.wisp.json");
      writeFileSync(docPath, JSON.stringify(COMP_DOC, null, 2));

      // inspect --json includes expanded instance subtree nodes & instances metadata
      const insp = await cli(["inspect", docPath, "--t", "0.3", "--json"]);
      expect(insp.code, insp.text).toBe(0);
      const ij = JSON.parse(insp.text);
      const treeIds = (ij.tree as { id: string }[]).map((n) => n.id);
      expect(treeIds).toEqual(["s1", "s1/shape", "s2", "s2/shape"]);
      expect(ij.instances).toHaveLength(2);
      expect(ij.instances[0].path).toBe("s1");
      expect(ij.instances[0].states.main).toBe("on");
      expect(ij.instances[1].states.main).toBe("off");

      // describe prints component inputs and emitted events
      const desc = await cli(["describe", docPath, "--json"]);
      expect(desc.code, desc.text).toBe(0);
      const dj = JSON.parse(desc.text);
      expect(dj.components).toHaveLength(1);
      expect(dj.components[0].name).toBe("star");
      expect(dj.components[0].events).toEqual(["pick"]);
      expect(dj.summary).toContain("Components:");
      expect(dj.summary).toContain("emits: pick");

      // typegen includes component events, WispComponent, and WispEventSource
      const dtsPath = join(dir, "stars.d.ts");
      const tg = await cli(["typegen", docPath, "-o", dtsPath, "--json"]);
      expect(tg.code, tg.text).toBe(0);
      const dts = await import("node:fs").then((fs) => fs.readFileSync(dtsPath, "utf8"));
      expect(dts).toContain('export type WispEventName = "pick"');
      expect(dts).toContain('export type WispComponent = "star"');
      expect(dts).toContain('export type WispEventSource = "s1" | "s2"');

      // sheet --component star renders one component alone with --set addressing its inputs
      const sheetOut = join(dir, "star-sheet.png");
      const sh = await cli(["sheet", docPath, "--component", "star", "--set", "on=true", "--frames", "3", "-o", sheetOut, "--json"]);
      expect(sh.code, sh.text).toBe(0);
      expect(existsSync(sheetOut)).toBe(true);

      // MCP wisp_sheet passes `component` through and returns PNG image content
      const mcpRes = await callWispTool(
        "wisp_sheet",
        { doc: COMP_DOC, component: "star", set: { on: true }, frames: 2 },
        dir,
        run,
      );
      expect(mcpRes.isError).toBeFalsy();
      expect(mcpRes.content.some((c) => c.type === "image" && c.mimeType === "image/png")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sim expect.states addresses layers inside instances by path, and names what exists when wrong", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-comp-states-"));
    try {
      const docPath = join(dir, "comp.wisp.json");
      writeFileSync(docPath, JSON.stringify(COMP_DOC));
      const script = (states: Record<string, string>) => {
        const p = join(dir, `s${Math.random().toString(36).slice(2)}.sim.json`);
        writeFileSync(p, JSON.stringify({ seed: 1, until: 1, steps: [
          { at: 0.5, expect: { states } },
          { at: 0.6, set: { rating: 2 } },
          { at: 0.9, expect: { states: { "s2/main": "on" } } },
        ] }));
        return p;
      };
      const ok = await cli(["sim", docPath, "--script", script({ "s1/main": "on", "s2/main": "off", root: "idle" }), "--json"]);
      expect(ok.code).toBe(0);
      expect(JSON.parse(ok.text).ok).toBe(true);

      const badInstance = JSON.parse((await cli(["sim", docPath, "--script", script({ "s9/main": "on" }), "--json"])).text);
      expect(badInstance.ok).toBe(false);
      expect(badInstance.diagnostics[0].message).toContain('no component instance at "s9"');
      expect(badInstance.diagnostics[0].hint).toContain("s1, s2");

      const badLayer = JSON.parse((await cli(["sim", docPath, "--script", script({ "s1/look": "on" }), "--json"])).text);
      expect(badLayer.diagnostics[0].message).toContain('instance "s1" (component "star") has no layer "look"');
      expect(badLayer.diagnostics[0].hint).toContain("s1/main");

      const badRoot = JSON.parse((await cli(["sim", docPath, "--script", script({ main: "on" }), "--json"])).text);
      expect(badRoot.diagnostics[0].message).toContain('no layer "main" at the root');
      expect(badRoot.diagnostics[0].hint).toContain('"s1/main"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
