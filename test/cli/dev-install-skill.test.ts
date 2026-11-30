import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli/main.ts";
import { startDevServer } from "../../src/cli/dev.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const cookbookDoc = join(root, "examples", "cookbook", "sleepy-cat.wisp.json");
const sourceSkill = join(root, "skills", "wisp", "SKILL.md");

async function cli(argv: string[]): Promise<{ code: number; lines: string[]; text: string }> {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, lines, text: lines.join("\n") };
}

let tempDir = "";

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), "wisp-dev-skill-"));
});

afterAll(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe("cli: wisp install-skill", () => {
  it("defaults to dry-run (writes nothing) unless --yes is passed", async () => {
    const target = join(tempDir, "dry-only");
    const r = await cli(["install-skill", "--dir", target, "--json"]);
    expect(r.code).toBe(0);
    const payload = JSON.parse(r.text);
    expect(payload.ok).toBe(true);
    expect(payload.dryRun).toBe(true);
    expect(payload.files.some((f: { relativePath: string }) => f.relativePath === "SKILL.md")).toBe(true);
    expect(existsSync(join(target, "SKILL.md"))).toBe(false);
  });

  it("keeps --dry-run authoritative even when --yes is also supplied", async () => {
    const target = join(tempDir, "dry-wins");
    const r = await cli(["install-skill", "--dir", target, "--yes", "--dry-run", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.text).dryRun).toBe(true);
    expect(existsSync(join(target, "SKILL.md"))).toBe(false);
  });

  it("copies skills/wisp/ into the target directory when --yes is passed", async () => {
    const target = join(tempDir, "installed-skill");
    const r = await cli(["install-skill", "--dir", target, "--yes", "--json"]);
    expect(r.code).toBe(0);
    const payload = JSON.parse(r.text);
    expect(payload.ok).toBe(true);
    expect(payload.dryRun).toBe(false);
    const installedPath = join(target, "SKILL.md");
    expect(existsSync(installedPath)).toBe(true);
    expect(readFileSync(installedPath, "utf8")).toBe(readFileSync(sourceSkill, "utf8"));
  });
});

describe("cli: wisp dev", () => {
  it("exits 2 when no file is provided", async () => {
    const r = await cli(["dev", "--json"]);
    expect(r.code).toBe(2);
  });

  it("starts Studio on an in-repo document and serves both Studio and the doc", async () => {
    const handle = await startDevServer(cookbookDoc, { port: 0 });
    try {
      expect(handle.url).toContain("/studio/?doc=");
      expect(handle.docParam).toBe("examples/cookbook/sleepy-cat.wisp.json");

      const redirectRes = await fetch(handle.baseUrl + "/", { redirect: "manual" });
      expect(redirectRes.status).toBe(302);
      expect(redirectRes.headers.get("location")).toContain("sleepy-cat.wisp.json");

      const studioRes = await fetch(handle.url);
      expect(studioRes.status).toBe(200);
      expect(await studioRes.text()).toContain("Wisp Studio");

      const docRes = await fetch(`${handle.baseUrl}/${handle.docParam}`);
      expect(docRes.status).toBe(200);
      expect(docRes.headers.get("cache-control")).toBe("no-store");
      const docJson = (await docRes.json()) as { name: string };
      expect(docJson.name).toBe("sleepy-cat");
    } finally {
      await handle.close();
    }
  }, 15_000);

  it("serves and live-reloads an external .wisp.json outside the repo", async () => {
    const extDocPath = join(tempDir, "external.wisp.json");
    writeFileSync(
      extDocPath,
      JSON.stringify({
        wisp: "0.1",
        name: "external-v1",
        artboard: { width: 200, height: 200 },
        nodes: [{ type: "ellipse", id: "b", cx: 100, cy: 100, rx: 20, ry: 20, fill: "#ff0000" }],
      }),
    );

    const handle = await startDevServer(extDocPath, { port: 0 });
    try {
      expect(handle.docParam).toBe("__wisp_dev__/external.wisp.json");
      const r1 = await fetch(`${handle.baseUrl}/${handle.docParam}`);
      expect(r1.status).toBe(200);
      expect(((await r1.json()) as { name: string }).name).toBe("external-v1");

      // Edit file on disk and confirm fresh content is served immediately
      writeFileSync(
        extDocPath,
        JSON.stringify({
          wisp: "0.1",
          name: "external-v2",
          artboard: { width: 200, height: 200 },
          nodes: [{ type: "ellipse", id: "b", cx: 100, cy: 100, rx: 30, ry: 30, fill: "#00ff00" }],
        }),
      );
      const r2 = await fetch(`${handle.baseUrl}/${handle.docParam}`);
      expect(r2.status).toBe(200);
      expect(((await r2.json()) as { name: string }).name).toBe("external-v2");
    } finally {
      await handle.close();
    }
  }, 15_000);
});
