#!/usr/bin/env node
/**
 * Outside-install proof for the npm package: pack `dist/npm`, install the tarball into empty
 * folders outside the repository with each available package manager, and use it the way a
 * stranger would.
 *
 *   pnpm build:npm && node build/npm/install-proof.mjs [options]
 *
 *   --tarball <file>        use this tarball instead of packing dist/npm
 *   --managers npm,pnpm,yarn  (default: all three; yarn runs as yarn@1 through `npm exec`)
 *   --browser               also load the player in headless Chromium (needs the repo's Playwright
 *                           and an installed Chromium: `pnpm exec playwright install chromium`)
 *   --keep                  keep the temporary folders and print where they are
 *
 * The Node that runs this script is the Node under test: its directory goes first on PATH, so
 * `npm`, `npx` and the package managers' shebangs all use it. Exit 0 only when every check passes.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const PKG_DIR = join(REPO, "dist", "npm");

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const has = (name) => argv.includes(`--${name}`);

const manifest = JSON.parse(readFileSync(join(PKG_DIR, "package.json"), "utf8"));
const NAME = manifest.name;
const VERSION = manifest.version;
const managers = (opt("managers") ?? "npm,pnpm,yarn").split(",").filter(Boolean);
const YARN = "yarn@1.22.22";

// The Node under test first on PATH; npm's own child processes inherit it.
const env = {
  ...process.env,
  PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
  npm_config_update_notifier: "false",
  npm_config_fund: "false",
  npm_config_audit: "false",
  // A clean temp folder outside any workspace: keep pnpm and yarn from walking up into one.
  COREPACK_ENABLE_STRICT: "0",
  CI: "1",
};

const results = [];
function record(scope, check, ok, detail = "") {
  results.push({ scope, check, ok, detail });
  console.log(`${ok ? "pass" : "FAIL"}  ${scope.padEnd(6)} ${check}${detail ? `  (${detail})` : ""}`);
}

function sh(cmd, args, cwd, { input, timeout = 300_000 } = {}) {
  const r = spawnSync(cmd, args, { cwd, env, input, encoding: "utf8", timeout, shell: process.platform === "win32" });
  return { code: r.status ?? (r.error ? -1 : 1), out: `${r.stdout ?? ""}${r.stderr ?? ""}`, error: r.error };
}
const tail = (s, n = 600) => (s.length > n ? `…${s.slice(-n)}` : s).replace(/\s+/g, " ").trim();
const version = (cmd, args) => sh(cmd, args, tmpdir()).out.trim().split("\n").pop();

// ── the tarball ─────────────────────────────────────────────────────────────────────────────
const work = mkdtempSync(join(tmpdir(), "wisp-install-proof-"));
let tarball = opt("tarball") ? resolve(opt("tarball")) : undefined;
if (!tarball) {
  const packed = sh("npm", ["pack", "--json", "--pack-destination", work], PKG_DIR);
  if (packed.code !== 0) {
    console.error(packed.out);
    process.exit(1);
  }
  const info = JSON.parse(packed.out.slice(packed.out.indexOf("[")))[0];
  tarball = join(work, info.filename);
  console.log(
    `packed ${info.filename}: ${info.entryCount} files, ${(info.size / 1024).toFixed(0)} KiB tarball, ` +
      `${(info.unpackedSize / 1024).toFixed(0)} KiB unpacked`,
  );
}
console.log(`node ${process.version} · npm ${version("npm", ["--version"])} · ${process.platform}-${process.arch}`);

// ── one manager ─────────────────────────────────────────────────────────────────────────────
function runner(manager) {
  if (manager === "npm") return (args) => ["npx", ["--no-install", NAME, ...args]];
  if (manager === "pnpm") return (args) => ["pnpm", ["exec", NAME, ...args]];
  return (args) => ["npm", ["exec", "--yes", `--package=${YARN}`, "--", "yarn", "--silent", NAME, ...args]];
}

function install(manager, dir) {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "outside", private: true, type: "module" }, null, 2));
  if (manager === "npm") return sh("npm", ["install", tarball], dir);
  if (manager === "pnpm") {
    // A lone folder: no workspace above it may claim it.
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: []\n");
    return sh("pnpm", ["add", tarball], dir);
  }
  return sh("npm", ["exec", "--yes", `--package=${YARN}`, "--", "yarn", "add", `file:${tarball}`, "--non-interactive"], dir);
}

const isPng = (file) => existsSync(file) && readFileSync(file).subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

async function proveManager(manager) {
  const dir = join(work, manager);
  mkdirSync(dir, { recursive: true });
  const managerVersion =
    manager === "npm" ? version("npm", ["--version"])
    : manager === "pnpm" ? version("pnpm", ["--version"])
    : version("npm", ["exec", "--yes", `--package=${YARN}`, "--", "yarn", "--version"]);
  const scope = manager;

  const inst = install(manager, dir);
  record(scope, `install ${manager} ${managerVersion}`, inst.code === 0, inst.code === 0 ? "" : tail(inst.out));
  if (inst.code !== 0) return;

  const run = runner(manager);
  const cli = (args, opts) => {
    const [cmd, a] = run(args);
    return sh(cmd, a, dir, opts);
  };

  let r = cli(["--help"]);
  record(scope, `${NAME} --help`, r.code === 0 && r.out.includes("check <file>"), r.code === 0 ? "" : tail(r.out));

  if (manager === "npm") {
    r = sh("npx", ["--no-install", "wisp", "--help"], dir);
    record(scope, "second bin name: wisp --help", r.code === 0 && r.out.includes("check <file>"), r.code === 0 ? "" : tail(r.out));
  }

  r = cli(["new", "hello"]);
  record(scope, "new hello", r.code === 0 && existsSync(join(dir, "hello.wisp.json")) && existsSync(join(dir, "hello.sim.json")), tail(r.out, 200));

  r = cli(["check", "hello.wisp.json", "--sheet", "hello.png"]);
  const png = join(dir, "hello.png");
  record(
    scope,
    "check hello.wisp.json --sheet hello.png",
    r.code === 0 && isPng(png) && statSync(png).size > 1000,
    r.code === 0 ? `${isPng(png) ? statSync(png).size : 0} B sheet` : tail(r.out),
  );

  r = cli(["export", "hello.wisp.json", "--html", "hello.html"]);
  const html = existsSync(join(dir, "hello.html")) ? readFileSync(join(dir, "hello.html"), "utf8") : "";
  record(scope, "export hello.wisp.json --html hello.html", r.code === 0 && html.includes("<script") && html.length > 50_000, r.code === 0 ? `${html.length} B` : tail(r.out));

  r = cli(["skill"]);
  record(scope, "skill (prints the authoring guide)", r.code === 0 && r.out.length > 20_000, r.code === 0 ? "" : tail(r.out));

  r = cli(["install-skill", "--dir", "agent-skills/wisp", "--yes"]);
  record(scope, "install-skill --dir … --yes", r.code === 0 && existsSync(join(dir, "agent-skills", "wisp", "SKILL.md")), r.code === 0 ? "" : tail(r.out));

  record(scope, "mcp (initialize + tools/list over stdio)", ...(await mcpProbe(run, dir)));

  // Library: plain Node import of every entry point, then 120 frames.
  writeFileSync(
    join(dir, "consumer.mjs"),
    `import { readFileSync } from "node:fs";
import { parse, createInstance } from "${NAME}";
import * as core from "${NAME}/core";
import * as canvas from "${NAME}/canvas";
import * as player from "${NAME}/player";
const { doc, diagnostics } = parse(readFileSync("hello.wisp.json", "utf8"));
if (!doc) throw new Error(JSON.stringify(diagnostics));
const wisp = createInstance(doc);
for (let i = 0; i < 120; i++) wisp.advance(1 / 60);
const ops = wisp.displayList?.() ?? [];
if (typeof core.lint !== "function" || typeof canvas.drawDisplayList !== "function" || typeof player.load !== "function") throw new Error("missing export");
console.log(JSON.stringify({ time: Math.round(wisp.time * 1000) / 1000, states: wisp.states(), ops: ops.length }));
`,
  );
  r = sh(process.execPath, ["consumer.mjs"], dir);
  const lib = r.code === 0 ? JSON.parse(r.out.trim().split("\n").pop()) : null;
  record(scope, "import parse/createInstance, step 120 frames", r.code === 0 && lib?.time === 2, r.code === 0 ? r.out.trim() : tail(r.out));

  if (manager === "npm") {
    // A strict TypeScript consumer, resolved through the package's exports and types.
    writeFileSync(
      join(dir, "consumer.ts"),
      `import { parse, createInstance, type WispDoc } from "${NAME}";
import { load } from "${NAME}/player";
const result = parse("{}");
const doc: WispDoc | undefined = result.doc;
if (doc) createInstance(doc).advance(1 / 60);
export const loader: typeof load = load;
`,
    );
    const tsc = join(REPO, "node_modules", "typescript", "bin", "tsc");
    r = sh(process.execPath, [tsc, "--noEmit", "--strict", "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2022", "--lib", "es2022,dom", "--skipLibCheck", "false", "consumer.ts"], dir);
    record(scope, "TypeScript consumer (strict, nodenext)", r.code === 0, r.code === 0 ? "" : tail(r.out));

    // A bundler honours `exports` and `sideEffects`: the engine must survive tree-shaking and
    // importing the player must still register <wisp-player>.
    record(scope, "bundled with esbuild: engine runs, <wisp-player> kept", ...(await bundlerProbe(dir)));

  }

  r = cli(["--version"]);
  record(scope, `--version prints ${VERSION}`, r.code === 0 && r.out.trim().split("\n").pop() === VERSION, tail(r.out, 120));

  record(scope, "dev: Studio page 200, document served, an edit shows on the next fetch", ...(await devProbe(run, dir)));

  if (has("browser") && manager === "npm") await browserProof(dir);
}

async function bundlerProbe(dir) {
  try {
    const { loadEsbuild } = await import(pathToFileURL(join(REPO, "build", "load-esbuild.mjs")).href);
    const { build } = await loadEsbuild();
    // A bare import, as a page that only wants the element writes it: kept only through `sideEffects`.
    writeFileSync(join(dir, "app-player.mjs"), `import "${NAME}/player";\n`);
    const common = { bundle: true, minify: true, write: false, absWorkingDir: dir, logLevel: "silent", format: "esm" };
    const engine = await build({ ...common, entryPoints: [join(dir, "consumer.mjs")], platform: "node", external: ["node:*"] });
    const player = await build({ ...common, entryPoints: [join(dir, "app-player.mjs")], platform: "browser" });
    const playerCode = player.outputFiles[0].text;
    if (!playerCode.includes("wisp-player") || !playerCode.includes("customElements")) return [false, "<wisp-player> registration was dropped"];
    writeFileSync(join(dir, "consumer.bundled.mjs"), engine.outputFiles[0].text);
    const r = sh(process.execPath, ["consumer.bundled.mjs"], dir);
    const out = r.code === 0 ? JSON.parse(r.out.trim().split("\n").pop()) : null;
    return [r.code === 0 && out?.time === 2, `engine ${(engine.outputFiles[0].text.length / 1024).toFixed(0)} KiB, player ${(playerCode.length / 1024).toFixed(0)} KiB${r.code ? `; ${tail(r.out)}` : ""}`];
  } catch (error) {
    return [false, String(error?.message ?? error)];
  }
}

/**
 * A long-running CLI (`mcp`, `dev`) behind a package-manager wrapper. Its own process group, so
 * stopping it also stops the server the wrapper started.
 */
function startLong([cmd, args], dir) {
  const windows = process.platform === "win32";
  return spawn(cmd, args, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"], shell: windows, detached: !windows });
}
function stopLong(child) {
  try {
    if (process.platform === "win32") child.kill();
    else process.kill(-child.pid, "SIGTERM");
  } catch {}
}

/**
 * `<name> dev hello.wisp.json --json` from the installed package: the prebuilt Studio answers 200,
 * the document is served, and an edit on disk is what the next fetch returns (Studio polls it).
 */
function devProbe(run, dir) {
  return new Promise((done) => {
    const port = String(41000 + Math.floor(Math.random() * 2000));
    const child = startLong(run(["dev", "hello.wisp.json", "--port", port, "--json"]), dir);
    let out = "";
    let finished = false;
    const timer = setTimeout(() => finish(false, `timeout ${tail(out, 300)}`), 60_000);
    function finish(ok, detail) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stopLong(child);
      done([ok, detail]);
    }
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => finish(false, `exited ${code}: ${tail(out, 300)}`));
    child.stdout.on("data", async (d) => {
      out += d;
      const line = out.split("\n").find((l) => l.startsWith("{") && l.includes('"command":"dev"'));
      if (!line || finished) return;
      try {
        const { url, baseUrl, port: actual } = JSON.parse(line);
        const page = await fetch(url);
        const html = await page.text();
        if (page.status !== 200 || !/<html/i.test(html)) return finish(false, `studio page ${page.status}`);
        const docUrl = `${baseUrl}/${new URL(url).searchParams.get("doc")}`;
        const before = await (await fetch(docUrl)).json();
        const edited = { ...before, name: "hello-edited" };
        writeFileSync(join(dir, "hello.wisp.json"), JSON.stringify(edited, null, 2));
        const after = await (await fetch(docUrl)).json();
        writeFileSync(join(dir, "hello.wisp.json"), JSON.stringify(before, null, 2) + "\n");
        // Studio's own script and stylesheet load too.
        const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => new URL(m[1], url).href);
        const assetCodes = await Promise.all(assets.map(async (a) => (await fetch(a)).status));
        const ok = before.name === "hello" && after.name === "hello-edited" && assets.length > 0 && assetCodes.every((c) => c === 200);
        finish(ok, `port ${actual}, page 200, ${assets.length} assets ${assetCodes.join("/")}, doc "${before.name}" → "${after.name}"`);
      } catch (error) {
        finish(false, String(error?.message ?? error));
      }
    });
  });
}

/** Speak MCP to `<name> mcp` over stdio: initialize, then list the tools. */
function mcpProbe(run, dir) {
  return new Promise((done) => {
    const child = startLong(run(["mcp"]), dir);
    let buffer = "";
    let stderr = "";
    let serverVersion;
    let finished = false;
    const timer = setTimeout(() => finish(false, `timeout ${tail(stderr, 200)}`), 60_000);
    function finish(ok, detail) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stopLong(child);
      done([ok, detail]);
    }
    const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
    child.stderr.on("data", (d) => (stderr += d));
    child.stdout.on("data", (d) => {
      buffer += d;
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          serverVersion = msg.result?.serverInfo?.version;
          send({ method: "notifications/initialized" });
          send({ id: 2, method: "tools/list", params: {} });
        } else if (msg.id === 2) {
          const tools = msg.result?.tools ?? [];
          finish(tools.some((t) => t.name === "wisp_check") && serverVersion === VERSION, `${tools.length} tools, server version ${serverVersion}`);
        }
      }
    });
    child.on("exit", (code) => finish(false, `exited ${code} ${tail(stderr, 200)}`));
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "install-proof", version: "1" } } });
  });
}

/**
 * The player in headless Chromium, loaded the way a CDN serves it: the installed package is
 * mounted at /npm/<name>@<version>/ (the jsDelivr URL shape; unpkg's is the same after the host),
 * and a bare /npm/<name>@<version> answers with the file the manifest's `jsdelivr` field names.
 */
async function browserProof(dir) {
  const scope = "browser";
  let chromium;
  try {
    ({ chromium } = await import(pathToFileURL(join(REPO, "node_modules", "@playwright", "test", "index.mjs")).href));
  } catch (error) {
    record(scope, "load Playwright", false, String(error));
    return;
  }
  const pkgRoot = join(dir, "node_modules", NAME);
  const prefix = `/npm/${NAME}@${VERSION}`;
  const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
  writeFileSync(
    join(dir, "cdn.html"),
    `<!doctype html><meta charset="utf-8">
<script src="${prefix}/dist/wisp.player.iife.min.js"></script>
<wisp-player id="p" src="hello.wisp.json" pointer="canvas" style="width:320px;height:240px"></wisp-player>`,
  );
  writeFileSync(
    join(dir, "cdn-bare.html"),
    `<!doctype html><meta charset="utf-8">
<script src="${prefix}"></script>
<wisp-player id="p" src="hello.wisp.json" style="width:320px;height:240px"></wisp-player>`,
  );
  writeFileSync(
    join(dir, "esm.html"),
    `<!doctype html><meta charset="utf-8"><canvas id="c" style="width:320px;height:240px"></canvas>
<script type="module">
  import { load } from "${prefix}/dist/wisp.player.min.js";
  window.player = await load("hello.wisp.json", document.getElementById("c"), { pointer: "canvas" });
  window.ready = true;
</script>`,
  );
  const server = createServer((req, res) => {
    let path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let file;
    if (path === prefix) file = join(pkgRoot, manifest.jsdelivr);
    else if (path.startsWith(`${prefix}/`)) file = join(pkgRoot, path.slice(prefix.length + 1));
    else file = join(dir, path.slice(1));
    if (!resolve(file).startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) {
      res.statusCode = 404;
      return res.end("not found");
    }
    res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

    const paintedCanvas = (selector) =>
      page.evaluate((sel) => {
        const c = document.querySelector(sel);
        if (!c || !c.width) return 0;
        const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
        return n;
      }, selector);

    for (const [file, label] of [
      ["cdn.html", `<script src="…/${NAME}@${VERSION}/dist/wisp.player.iife.min.js"> + <wisp-player>`],
      ["cdn-bare.html", `<script src="…/${NAME}@${VERSION}"> (jsdelivr/unpkg field) + <wisp-player>`],
    ]) {
      errors.length = 0;
      await page.goto(`${base}/${file}`);
      const ok = await page
        .waitForFunction(() => document.getElementById("p")?.player?.instance?.time > 0.2, null, { timeout: 15_000 })
        .then(() => true, () => false);
      const painted = ok ? await paintedCanvas("#p canvas") : 0;
      record(scope, label, ok && painted > 1000 && errors.length === 0, `${painted} painted px${errors.length ? `; ${errors.join("; ")}` : ""}`);
    }

    errors.length = 0;
    await page.goto(`${base}/esm.html`);
    const esmOk = await page.waitForFunction(() => window.ready === true, null, { timeout: 15_000 }).then(() => true, () => false);
    const esmPainted = esmOk ? await paintedCanvas("#c") : 0;
    record(scope, "ES module import of dist/wisp.player.min.js + load()", esmOk && esmPainted > 1000 && errors.length === 0, `${esmPainted} painted px${errors.length ? `; ${errors.join("; ")}` : ""}`);

    errors.length = 0;
    await page.goto(`${base}/hello.html`);
    await page.waitForTimeout(500);
    const exported = await paintedCanvas("canvas");
    record(scope, "exported hello.html plays offline", exported > 1000 && errors.length === 0, `${exported} painted px${errors.length ? `; ${errors.join("; ")}` : ""}`);
  } finally {
    await browser.close();
    server.close();
  }
}

/**
 * The no-install path: `npx <spec>` in a folder with no package.json picks the bin named like
 * the package, exactly as `npx <name>` will once the package is on the registry.
 */
function proveNoInstall() {
  const scope = "npx";
  const dir = join(work, "no-install");
  mkdirSync(dir, { recursive: true });
  // `file:` makes npx read the argument as a package spec, not as a command on the PATH.
  const npx = (args) => sh("npx", ["--yes", `file:${tarball}`, ...args], dir);
  let r = npx(["--help"]);
  record(scope, `npx <tarball> --help in an empty folder`, r.code === 0 && r.out.includes("check <file>"), r.code === 0 ? "" : tail(r.out));
  r = npx(["new", "hello"]);
  record(scope, "npx <tarball> new hello", r.code === 0 && existsSync(join(dir, "hello.wisp.json")), r.code === 0 ? "" : tail(r.out));
  r = npx(["check", "hello.wisp.json", "--sheet", "hello.png"]);
  record(scope, "npx <tarball> check … --sheet (canvas fetched on the fly)", r.code === 0 && isPng(join(dir, "hello.png")), r.code === 0 ? "" : tail(r.out));
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────
if (managers.includes("npm")) {
  try {
    proveNoInstall();
  } catch (error) {
    record("npx", "unexpected error", false, String(error?.stack ?? error));
  }
}
for (const manager of managers) {
  try {
    await proveManager(manager);
  } catch (error) {
    record(manager, "unexpected error", false, String(error?.stack ?? error));
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\ninstall proof: ${results.length - failed.length}/${results.length} passed on node ${process.version} (${managers.join(", ")})`);
if (has("keep")) console.log(`kept ${work}`);
else rmSync(work, { recursive: true, force: true });
process.exit(failed.length ? 1 : 0);
