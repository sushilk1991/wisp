/**
 * The CLI bundle (`pnpm build:cli`): start-up must never pay for heavy packages, and
 * bin/wisp.mjs must give the same answers from the bundle and from the TypeScript sources.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — plain ESM build script without declarations
import { buildCli, CLI_MANIFEST } from "../../build/build-cli.mjs";

const ROOT = resolve(import.meta.dirname, "..", "..");
const BIN = join(ROOT, "bin", "wisp.mjs");
const HEAVY = ["@napi-rs/canvas", "@modelcontextprotocol/sdk", "opentype.js", "fast-xml-parser", "vite"];

interface MetaOutput { imports: { path: string; kind: string; external?: boolean }[] }

describe("CLI bundle", () => {
  it("keeps heavy packages off the static import graph of the entry", async () => {
    await buildCli({ quiet: true });
    const { metafile } = JSON.parse(readFileSync(CLI_MANIFEST, "utf8")) as { metafile: { outputs: Record<string, MetaOutput> } };
    const outputs = metafile.outputs;
    const entry = Object.keys(outputs).find((p) => p.endsWith("dist/cli/wisp.mjs"));
    expect(entry).toBeTruthy();
    // Everything reachable from the entry through static `import` statements loads at start-up.
    const seen = new Set<string>();
    const externals = new Set<string>();
    const walk = (path: string) => {
      if (seen.has(path)) return;
      seen.add(path);
      for (const imp of outputs[path]?.imports ?? []) {
        if (imp.kind !== "import-statement") continue;
        if (imp.external) externals.add(imp.path);
        else walk(imp.path);
      }
    };
    walk(entry!);
    const heavy = [...externals].filter((p) => HEAVY.some((h) => p === h || p.startsWith(`${h}/`)));
    expect(heavy).toEqual([]);
    // …and the lazy chunks really do hold them (the test would pass vacuously otherwise).
    const lazy = Object.values(outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path));
    expect(lazy).toContain("@napi-rs/canvas");
  }, 30_000);

  it("gives the same answers from the bundle and from the sources", () => {
    const argv = [BIN, "validate", "examples/baby/baby.wisp.json", "--json"];
    const bundled = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", env: { ...process.env, WISP_CLI: "bundle" } });
    const sources = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", env: { ...process.env, WISP_CLI: "tsx" } });
    expect(bundled.status).toBe(0);
    expect(sources.status).toBe(0);
    expect(JSON.parse(bundled.stdout)).toEqual(JSON.parse(sources.stdout));
    const usage = spawnSync(process.execPath, [BIN, "nope"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, WISP_CLI: "bundle" } });
    expect(usage.status).toBe(2);
  }, 30_000);

  it("check runs sim scripts on worker threads with results identical to running them in turn", () => {
    // The bundle runs three or more scripts in parallel; the sources run them one by one.
    const argv = [BIN, "check", "examples/baby/baby.wisp.json", "--json"];
    const parallel = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", env: { ...process.env, WISP_CLI: "bundle" } });
    const serial = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: "utf8", env: { ...process.env, WISP_CLI: "tsx" } });
    expect(parallel.stderr).toBe("");
    const p = JSON.parse(parallel.stdout), q = JSON.parse(serial.stdout);
    expect(p.sim.scripts.length).toBeGreaterThanOrEqual(3);
    expect(p).toEqual(q);
  }, 60_000);

  it("records sources relative to the package root wherever the rebuild starts, and keeps chunks a recent build used", () => {
    const outside = mkdtempSync(join(tmpdir(), "wisp-cwd-"));
    const stale = join(ROOT, "dist", "cli", "zz-old-ABCDEFGH.mjs");
    try {
      // Something unreferenced and two days old is removed; everything the last build used stays.
      writeFileSync(stale, "export {};");
      const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
      utimesSync(stale, twoDaysAgo, twoDaysAgo);
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { buildCli } from ${JSON.stringify(pathToFileURL(join(ROOT, "build", "build-cli.mjs")).href)}; await buildCli({ quiet: true });`], { cwd: outside, encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      const manifest = JSON.parse(readFileSync(CLI_MANIFEST, "utf8")) as { inputs: { path: string }[]; history: { chunks: string[] }[] };
      expect(manifest.inputs.map((i) => i.path)).toContain("src/cli/main.ts");
      expect(manifest.inputs.every((i) => !i.path.startsWith(".."))).toBe(true);
      expect(existsSync(stale)).toBe(false);
      for (const chunk of manifest.history[0]!.chunks) expect(existsSync(join(ROOT, "dist", "cli", chunk))).toBe(true);
    } finally {
      rmSync(outside, { recursive: true, force: true });
      rmSync(stale, { force: true });
    }
  }, 30_000);
});
