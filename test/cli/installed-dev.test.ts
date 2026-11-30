import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "@playwright/test";
import { afterAll, beforeAll, expect, it } from "vitest";
// @ts-expect-error Plain ESM build helper without declarations.
import { loadEsbuild } from "../../build/load-esbuild.mjs";
// @ts-expect-error Plain ESM build helper without declarations.
import { buildStaticStudio } from "../../build/build-studio.mjs";

const root = resolve(import.meta.dirname, "..", "..");
const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const bundledVersion = "9.8.7-test";

let sandbox = "";
let cli: string;
let documentPath: string;

function writeDocument(name: string): void {
  writeFileSync(documentPath, JSON.stringify({
    wisp: "0.1", name, artboard: { width: 100, height: 100 }, nodes: [],
  }));
}

function execCli(entry: string, args: string[], env = process.env) {
  return spawnSync(process.execPath, [entry, ...args], {
    cwd: sandbox, env, encoding: "utf8", timeout: 10_000,
  });
}

beforeAll(async () => {
  sandbox = mkdtempSync(join(tmpdir(), "wisp-installed-"));
  const pkg = join(sandbox, "node_modules", "wisp-anim");
  const outdir = join(pkg, "lib", "cli");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "wisp-anim", version: "7.6.5" }));
  cli = join(outdir, "wisp.mjs");
  documentPath = join(sandbox, "live # edit.wisp.json");
  writeDocument("installed-v1");

  const { build } = await loadEsbuild();
  await build({
    absWorkingDir: root,
    entryPoints: { wisp: "src/cli/main.ts" },
    outdir,
    outExtension: { ".js": ".mjs" },
    format: "esm",
    platform: "node",
    target: "node20",
    bundle: true,
    splitting: true,
    packages: "external",
    define: { __WISP_VERSION__: JSON.stringify(bundledVersion) },
  });
  const sdk = join(pkg, "node_modules", "@modelcontextprotocol", "sdk");
  mkdirSync(dirname(sdk), { recursive: true });
  symlinkSync(realpathSync(join(root, "node_modules", "@modelcontextprotocol", "sdk")), sdk, "junction");
  await buildStaticStudio({ outDir: join(pkg, "studio-dist") });
}, 45_000);

afterAll(() => {
  if (sandbox) rmSync(sandbox, { recursive: true, force: true });
});

it("prints the bundled version for --version and version", () => {
  for (const command of ["--version", "version"]) {
    const result = execCli(cli, [command]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(bundledVersion);
  }
});

it("uses the root package version when the CLI runs through tsx", () => {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const result = execCli(join(root, "bin", "wisp.mjs"), ["--version", "--json"], { ...process.env, WISP_CLI: "tsx" });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ ok: true, command: "version", version });
});

it("reports the bundled version in the MCP initialize response", async () => {
  const client = new Client({ name: "wisp-install-test", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, "mcp"], cwd: sandbox });
  try {
    await client.connect(transport);
    expect(client.getServerVersion()).toEqual({ name: "wisp-mcp", version: bundledVersion });
  } finally {
    await client.close();
  }
});

it("reports actionable usage when the prebuilt Studio is missing", () => {
  const missingCli = join(sandbox, "incomplete", "lib", "cli", "wisp.mjs");
  cpSync(dirname(cli), dirname(missingCli), { recursive: true });
  const result = execCli(missingCli, ["dev", documentPath, "--json"]);
  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(JSON.parse(result.stdout).diagnostics[0]).toMatchObject({
    code: "USAGE",
    message: expect.stringContaining("prebuilt Wisp Studio"),
    hint: expect.stringContaining("pnpm build:studio"),
  });
});

it("serves Studio and reloads an edited document from the installed package", async () => {
  const child = spawn(process.execPath, [cli, "dev", documentPath, "--port", "0", "--json"], {
    cwd: sandbox, stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const startupTimeout = AbortSignal.timeout(5000);
  try {
    const [line] = await Promise.race([
      once(lines, "line", { signal: startupTimeout }),
      closed.then(([code]) => { throw new Error(`Installed dev exited with ${code}: ${stderr}`); }),
    ]);
    const { url, baseUrl } = JSON.parse(line);
    const studioResponse = await fetch(new URL("/studio/", baseUrl));
    expect(studioResponse.status).toBe(200);
    expect(await studioResponse.text()).toContain("Wisp Studio");
    const docPath = new URL(url).searchParams.get("doc");
    expect(docPath).toMatch(/^__wisp_dev__\//);
    const docUrl = new URL(`/${docPath}`, baseUrl);
    const original = await fetch(docUrl);
    expect(original.status).toBe(200);
    expect(original.headers.get("Cache-Control")).toBe("no-store");
    expect(await original.json()).toMatchObject({ name: "installed-v1" });

    const browser = await chromium.launch({
      headless: true,
      ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
    });
    try {
      const page = await browser.newPage();
      await page.goto(url);
      const hasName = (name: string) => window.__studio?.instance?.doc.name === name;
      await page.waitForFunction(hasName, "installed-v1", { timeout: 5000 });
      writeDocument("installed-v2");
      expect(await (await fetch(docUrl)).json()).toMatchObject({ name: "installed-v2" });
      await page.waitForFunction(hasName, "installed-v2", { timeout: 5000 });
    } finally {
      await browser.close();
    }
  } finally {
    lines.close();
    child.kill("SIGTERM");
    await closed;
  }
}, 25_000);
