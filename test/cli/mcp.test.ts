import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  readWorkspaceFileUtf8,
  resolveWorkspacePath,
  WorkspacePathError,
  writeWorkspaceFile,
} from "../../src/mcp/sandbox.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const tsxBin = join(root, "node_modules", ".bin", "tsx");
const mainEntry = join(root, "src", "cli", "main.ts");

const EXPECTED_TOOLS = [
  "wisp_skill",
  "wisp_schema",
  "wisp_check",
  "wisp_validate",
  "wisp_lint",
  "wisp_inspect",
  "wisp_describe",
  "wisp_render",
  "wisp_sheet",
  "wisp_sim",
  "wisp_new",
  "wisp_import_svg",
  "wisp_export_html",
  "wisp_record",
  "wisp_typegen",
  "wisp_diff",
  "wisp_font_embed",
  "wisp_text",
];

let client: Client;
let transport: StdioClientTransport;

beforeAll(async () => {
  transport = new StdioClientTransport({
    command: tsxBin,
    args: [mainEntry, "mcp"],
    cwd: root,
    stderr: "pipe",
  });
  client = new Client({ name: "wisp-mcp-test", version: "0.1.0" }, { capabilities: {} });
  await client.connect(transport);
}, 20_000);

afterAll(async () => {
  await client?.close();
});

describe("wisp mcp (stdio)", () => {
  it("lists all 18 wisp_* tools with schemas and descriptions", async () => {
    const res = await client.listTools();
    const names = res.tools.map((t) => t.name);
    expect(names).toEqual(EXPECTED_TOOLS);
    for (const tool of res.tools) {
      expect(tool.description?.length).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("validates a cookbook document and rejects invalid inline JSON", async () => {
    const okRes = await client.callTool({
      name: "wisp_validate",
      arguments: { file: "examples/cookbook/eyes-follow.wisp.json" },
    });
    expect(okRes.isError).toBeFalsy();
    const okText = (okRes.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text ?? "";
    expect(JSON.parse(okText).ok).toBe(true);

    const badRes = await client.callTool({
      name: "wisp_validate",
      arguments: {
        doc: {
          wisp: "0.1",
          name: "bad",
          artboard: { width: -10, height: 100 },
          nodes: [],
        },
      },
    });
    expect(badRes.isError).toBe(true);
    const badText = (badRes.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text ?? "";
    expect(JSON.parse(badText).ok).toBe(false);
  });

  it("returns PNG image content from wisp_sheet on a cookbook document", async () => {
    const res = await client.callTool({
      name: "wisp_sheet",
      arguments: {
        file: "examples/cookbook/pulse-button.wisp.json",
        states: true,
        frames: 3,
      },
    });
    expect(res.isError).toBeFalsy();
    const content = res.content as { type: string; data?: string; mimeType?: string; text?: string }[];
    const img = content.find((c) => c.type === "image");
    expect(img).toBeDefined();
    expect(img!.mimeType).toBe("image/png");
    const pngBytes = Buffer.from(img!.data!, "base64");
    // Verify PNG signature: 89 50 4E 47 0D 0A 1A 0A
    expect(pngBytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const text = content.find((c) => c.type === "text")?.text ?? "";
    const meta = JSON.parse(text);
    expect(meta.ok).toBe(true);
    expect(meta.frames.length).toBeGreaterThanOrEqual(3);
  });

  it("renders inline JSON directly to MCP image content via wisp_render", async () => {
    const res = await client.callTool({
      name: "wisp_render",
      arguments: {
        doc: {
          wisp: "0.1",
          name: "inline-dot",
          artboard: { width: 120, height: 120, background: "#ffffff" },
          nodes: [{ type: "ellipse", id: "dot", cx: 60, cy: 60, rx: 30, ry: 30, fill: "#5b8cff" }],
        },
        t: 0,
      },
    });
    expect(res.isError).toBeFalsy();
    const content = res.content as { type: string; data?: string; mimeType?: string }[];
    const img = content.find((c) => c.type === "image");
    expect(img?.mimeType).toBe("image/png");
    expect(Buffer.from(img!.data!, "base64").length).toBeGreaterThan(200);
  });

  it("runs wisp_sim with an inline script and returns trace + ok", async () => {
    const res = await client.callTool({
      name: "wisp_sim",
      arguments: {
        file: "examples/cookbook/eyes-follow.wisp.json",
        script: {
          seed: 1,
          until: 0.5,
          steps: [
            { at: 0.0, pointer: [40, 80] },
            { at: 0.4, expect: { values: { "pupilL.x": { lt: 0 } } } },
          ],
        },
      },
    });
    expect(res.isError).toBeFalsy();
    const text = (res.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text ?? "";
    const payload = JSON.parse(text);
    expect(payload.ok).toBe(true);
    expect(payload.command).toBe("sim");
  });

  it("serves wisp_skill, wisp_schema, wisp_lint, wisp_inspect, and wisp_describe", async () => {
    const skillRes = await client.callTool({ name: "wisp_skill", arguments: {} });
    expect(skillRes.isError).toBeFalsy();
    const skillText = (skillRes.content as { type: string; text?: string }[])[0]?.text ?? "";
    expect(skillText).toContain("Wisp");
    // The guide leads with the starters and the look; a topic returns one of the longer documents.
    expect(skillText).toContain("wisp new buddy --kind character");
    const cookbookRes = await client.callTool({ name: "wisp_skill", arguments: { topic: "cookbook" } });
    expect(cookbookRes.isError).toBeFalsy();
    expect((cookbookRes.content as { type: string; text?: string }[])[0]?.text ?? "").toMatch(/^# Cookbook/);
    const riggingRes = await client.callTool({ name: "wisp_skill", arguments: { topic: "rigging" } });
    expect(riggingRes.isError).toBeFalsy();
    expect((riggingRes.content as { type: string; text?: string }[])[0]?.text ?? "").toMatch(/^# Rigging/);
    const badTopic = await client.callTool({ name: "wisp_skill", arguments: { topic: "recipes" } });
    expect(badTopic.isError).toBe(true);

    const schemaRes = await client.callTool({ name: "wisp_schema", arguments: { type: "binding" } });
    expect(schemaRes.isError).toBeFalsy();
    const schemaJson = JSON.parse((schemaRes.content as { type: string; text?: string }[])[0]!.text!);
    expect(schemaJson.types[0].name).toBe("Binding");

    const lintRes = await client.callTool({
      name: "wisp_lint",
      arguments: { file: "examples/cookbook/eyes-follow.wisp.json" },
    });
    expect(lintRes.isError).toBeFalsy();

    const inspectRes = await client.callTool({
      name: "wisp_inspect",
      arguments: { file: "examples/cookbook/eyes-follow.wisp.json", pointer: [20, 80], t: 0.2 },
    });
    expect(inspectRes.isError).toBeFalsy();
    const inspectJson = JSON.parse((inspectRes.content as { type: string; text?: string }[])[0]!.text!);
    expect(inspectJson.name).toBe("eyes-follow");

    const descRes = await client.callTool({
      name: "wisp_describe",
      arguments: { file: "examples/cookbook/pulse-button.wisp.json" },
    });
    expect(descRes.isError).toBeFalsy();
    const descJson = JSON.parse((descRes.content as { type: string; text?: string }[])[0]!.text!);
    expect(descJson.summary).toContain("stateDiagram-v2");
  });

  const payloadOf = (res: Awaited<ReturnType<Client["callTool"]>>) =>
    JSON.parse((res.content as { type: string; text?: string }[]).find((c) => c.type === "text")!.text!);
  const imageOf = (res: Awaited<ReturnType<Client["callTool"]>>) =>
    (res.content as { type: string; data?: string; mimeType?: string }[]).find((c) => c.type === "image");

  it("wisp_check finds the document's scripts, maps paths back to the workspace and returns the sheet", async () => {
    const res = await client.callTool({ name: "wisp_check", arguments: { file: "examples/ui-kit/toggle.wisp.json", sheet: true } });
    expect(res.isError).toBeFalsy();
    const payload = payloadOf(res);
    expect(payload).toMatchObject({ ok: true, command: "check", file: "examples/ui-kit/toggle.wisp.json" });
    expect(payload.sim.scripts.map((s: { script: string }) => s.script)).toEqual(["examples/ui-kit/sim/toggle.sim.json"]);
    expect(imageOf(res)?.mimeType).toBe("image/png");
    // An inline document with no script fails the rule, with the code and a hint.
    const bare = await client.callTool({ name: "wisp_check", arguments: { doc: readFileSync(join(root, "examples/hello/ball.wisp.json"), "utf8") } });
    expect(bare.isError).toBe(true);
    expect(payloadOf(bare).diagnostics.find((d: { code: string }) => d.code === "CHECK_SIM")?.hint).toBeTruthy();
  }, 30_000);

  it("wisp_typegen, wisp_diff and wisp_text answer inline", async () => {
    const types = payloadOf(await client.callTool({ name: "wisp_typegen", arguments: { file: "examples/cookbook/toggle-lamp.wisp.json" } }));
    expect(types.declarations).toContain("export");
    const a = JSON.parse(readFileSync(join(root, "examples/cookbook/pulse-button.wisp.json"), "utf8"));
    const b = { ...a, artboard: { ...a.artboard, background: "#000000" } };
    const same = await client.callTool({ name: "wisp_diff", arguments: { docA: a, docB: a } });
    expect(payloadOf(same).ok).toBe(true);
    const diff = await client.callTool({ name: "wisp_diff", arguments: { docA: a, docB: b } });
    expect(diff.isError).toBeFalsy(); // a difference is an answer, not an error
    expect(payloadOf(diff).ok).toBe(false);
    expect(payloadOf(diff).changes.length).toBeGreaterThan(0);
    const text = payloadOf(await client.callTool({ name: "wisp_text", arguments: { text: "Hi", fontFile: "test/fixtures/fonts/WispTestSans-Regular.ttf", size: 32 } }));
    expect(text.ok).toBe(true);
    expect(text.node.type).toBe("group");
  }, 30_000);

  it("wisp_new writes the document and its sim script; wisp_font_embed edits a workspace document", async () => {
    const dir = join(root, "out", `mcp-test-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const rel = (f: string) => `out/mcp-test-${process.pid}/${f}`;
    try {
      const made = payloadOf(await client.callTool({ name: "wisp_new", arguments: { name: "pop", out: rel("pop.wisp.json") } }));
      expect(made.ok).toBe(true);
      expect(existsSync(join(dir, "pop.sim.json"))).toBe(true);
      expect(payloadOf(await client.callTool({ name: "wisp_check", arguments: { file: rel("pop.wisp.json") } })).ok).toBe(true);
      // A finished-looking starter by kind and palette, as `wisp new --kind … --palette …` writes it.
      const starter = payloadOf(await client.callTool({ name: "wisp_new", arguments: { name: "buddy", kind: "character", palette: "calm", out: rel("buddy.wisp.json") } }));
      expect(starter).toMatchObject({ ok: true, kind: "character", palette: "calm" });
      const buddy = JSON.parse(readFileSync(join(dir, "buddy.wisp.json"), "utf8"));
      expect(buddy.palette.body).toBe("#8DBB93");
      // As written it passes, and says it is still the starter; strict fails on that until it is redrawn.
      const asWritten = payloadOf(await client.callTool({ name: "wisp_check", arguments: { file: rel("buddy.wisp.json") } }));
      expect(asWritten.ok).toBe(true);
      expect(asWritten.summary).toMatch(/NOT DONE: still 100% the `character` starter/);
      const strict = payloadOf(await client.callTool({ name: "wisp_check", arguments: { file: rel("buddy.wisp.json"), strict: true } }));
      expect(strict.ok).toBe(false);
      expect(strict.diagnostics.filter((d: { severity: string }) => d.severity !== "info").map((d: { code: string }) => d.code)).toEqual(["STARTER"]);
      copyFileSync(join(root, "examples/cookbook/counter.wisp.json"), join(dir, "counter.wisp.json"));
      const embedded = await client.callTool({ name: "wisp_font_embed", arguments: { file: rel("counter.wisp.json"), name: "counter", fontFile: "test/fixtures/fonts/WispTestSans-Regular.ttf", range: "digits" } });
      expect(embedded.isError).toBeFalsy();
      const doc = JSON.parse(readFileSync(join(dir, "counter.wisp.json"), "utf8"));
      expect(doc.fonts.counter.data.length).toBeGreaterThan(100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects file paths outside the server working directory", async () => {
    const traversal = await client.callTool({
      name: "wisp_validate",
      arguments: { file: "../../etc/passwd" },
    });
    expect(traversal.isError).toBe(true);
    const tJson = JSON.parse((traversal.content as { type: string; text?: string }[])[0]!.text!);
    expect(tJson.error.code).toBe("PATH_OUTSIDE_WORKSPACE");

    const absolute = await client.callTool({
      name: "wisp_validate",
      arguments: { file: "/etc/hosts" },
    });
    expect(absolute.isError).toBe(true);
    const aJson = JSON.parse((absolute.content as { type: string; text?: string }[])[0]!.text!);
    expect(aJson.error.code).toBe("PATH_OUTSIDE_WORKSPACE");
  });

  it("allows workspace filenames starting with two dots (..draft.wisp.json) and blocks leaf symlinks", () => {
    const tmp = mkdtempSync(join(tmpdir(), "wisp-mcp-sandbox-"));
    try {
      const dotFile = resolveWorkspacePath(tmp, "..draft.wisp.json");
      expect(dotFile.endsWith("..draft.wisp.json")).toBe(true);
      writeWorkspaceFile(tmp, "..draft.wisp.json", '{"ok":true}');
      expect(readWorkspaceFileUtf8(tmp, "..draft.wisp.json").text).toBe('{"ok":true}');

      // Traversal still rejected
      expect(() => resolveWorkspacePath(tmp, "../escape.json")).toThrow(WorkspacePathError);

      // Symlink pointing outside workspace rejected on both read and write
      const outside = mkdtempSync(join(tmpdir(), "wisp-mcp-outside-"));
      try {
        const outsideTarget = join(outside, "secret.txt");
        writeFileSync(outsideTarget, "nope", "utf8");
        const linkPath = join(tmp, "link.txt");
        symlinkSync(outsideTarget, linkPath);
        expect(() => readWorkspaceFileUtf8(tmp, "link.txt")).toThrow(WorkspacePathError);
        expect(() => writeWorkspaceFile(tmp, "link.txt", "overwrite")).toThrow(WorkspacePathError);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
