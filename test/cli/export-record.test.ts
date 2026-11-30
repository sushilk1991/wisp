import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { run } from "../../src/cli/main.ts";
import { encoderCommand } from "../../src/cli/record.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const eyesDoc = join(root, "examples/cookbook/eyes-follow.wisp.json");
const pulseDoc = join(root, "examples/cookbook/pulse-button.wisp.json");
const chromePath = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function resolveFfprobe(): string | null {
  for (const c of ["/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"]) {
    if (c.startsWith("/") && !existsSync(c)) continue;
    const p = spawnSync(c, ["-version"], { stdio: "ignore" });
    if (p.status === 0) return c;
  }
  return null;
}

function probeFrameCount(filePath: string): number {
  const ffprobe = resolveFfprobe();
  if (!ffprobe) throw new Error("ffprobe not found");
  const res = spawnSync(
    ffprobe,
    [
      "-v", "error",
      "-count_frames",
      "-select_streams", "v:0",
      "-show_entries", "stream=nb_read_frames",
      "-of", "default=nokey=1:noprint_wrappers=1",
      filePath,
    ],
    { encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${res.stderr}`);
  }
  return Number(res.stdout.trim());
}

async function cli(argv: string[]): Promise<{ code: number; lines: string[]; text: string }> {
  const lines: string[] = [];
  const code = await run(argv, (s) => lines.push(s));
  return { code, lines, text: lines.join("\n") };
}

let tempDir = "";

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), "wisp-export-record-"));
});

afterAll(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe("cli: wisp export", () => {
  it("exits 2 when --html is missing", async () => {
    const r = await cli(["export", eyesDoc, "--json"]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.text).diagnostics[0].code).toBe("USAGE");
  });

  it("exports a self-contained HTML file that loads cleanly in headless Chromium", async () => {
    const outHtml = join(tempDir, "eyes-follow.html");
    const r = await cli(["export", eyesDoc, "--html", outHtml, "--json"]);
    expect(r.code).toBe(0);

    const payload = JSON.parse(r.text);
    expect(payload.ok).toBe(true);
    expect(payload.command).toBe("export");
    expect(payload.output).toBe(outHtml);
    expect(payload.bytes).toBeGreaterThan(20_000);

    const html = readFileSync(outHtml, "utf8");
    expect(html).not.toMatch(/<script\s+[^>]*src=/i);
    expect(html).toContain('pointer: "window"');
    expect(html).toContain('reducedMotion: "respect"');

    const browser = await chromium.launch({
      headless: true,
      ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
    });
    try {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const page = await context.newPage();
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(String(err)));

      await page.goto(pathToFileURL(outHtml).href, { waitUntil: "load" });
      await page.waitForFunction(() => Boolean((window as unknown as { __wisp?: unknown }).__wisp), { timeout: 5000 });
      await page.waitForTimeout(120);

      const state = await page.evaluate(() => {
        const w = (window as unknown as { __wisp: { player: { playing: boolean }; instance: { time: number } } }).__wisp;
        const canvas = document.getElementById("wisp-canvas") as HTMLCanvasElement;
        const ctx = canvas.getContext("2d")!;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let nonZeroAlpha = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) nonZeroAlpha++;
        return {
          playing: w.player.playing,
          time: w.instance.time,
          width: canvas.width,
          height: canvas.height,
          nonZeroAlpha,
        };
      });

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(state.playing).toBe(true);
      expect(state.time).toBeGreaterThan(0);
      expect(state.width).toBeGreaterThan(0);
      expect(state.nonZeroAlpha).toBeGreaterThan(100);

      // Verify prefers-reduced-motion: reduce starts paused
      const reducedCtx = await browser.newContext({
        viewport: { width: 800, height: 600 },
        reducedMotion: "reduce",
      });
      const reducedPage = await reducedCtx.newPage();
      await reducedPage.goto(pathToFileURL(outHtml).href, { waitUntil: "load" });
      await reducedPage.waitForFunction(() => Boolean((window as unknown as { __wisp?: unknown }).__wisp), { timeout: 5000 });
      const reducedPlaying = await reducedPage.evaluate(
        () => (window as unknown as { __wisp: { player: { playing: boolean } } }).__wisp.player.playing,
      );
      expect(reducedPlaying).toBe(false);
      await reducedCtx.close();
      await context.close();
    } finally {
      await browser.close();
    }
  }, 30_000);
});

describe("cli: wisp record", () => {
  // The other tests check the encoder pipeline, not a host's job queue: run ffmpeg directly
  // even when the machine running the suite routes encodes through a wrapper.
  let savedWrapper: string | undefined;
  beforeAll(() => { savedWrapper = process.env.WISP_ENCODE_WRAPPER; process.env.WISP_ENCODE_WRAPPER = "off"; });
  afterAll(() => { if (savedWrapper === undefined) delete process.env.WISP_ENCODE_WRAPPER; else process.env.WISP_ENCODE_WRAPPER = savedWrapper; });

  it("puts WISP_ENCODE_WRAPPER in front of ffmpeg when set, and runs ffmpeg directly when not", () => {
    expect(encoderCommand("ffmpeg", ["-y", "out.gif"], {})).toEqual({ cmd: "ffmpeg", args: ["-y", "out.gif"] });
    expect(encoderCommand("ffmpeg", ["-y"], { WISP_ENCODE_WRAPPER: "" })).toEqual({ cmd: "ffmpeg", args: ["-y"] });
    expect(encoderCommand("ffmpeg", ["-y"], { WISP_ENCODE_WRAPPER: "off" })).toEqual({ cmd: "ffmpeg", args: ["-y"] });
    expect(encoderCommand("/opt/ffmpeg", ["-y"], { WISP_ENCODE_WRAPPER: ' queue run --lane "encode jobs" -- ' }))
      .toEqual({ cmd: "queue", args: ["run", "--lane", "encode jobs", "--", "/opt/ffmpeg", "-y"] });
  });

  it("records through the wrapper end to end", async () => {
    const wrapper = join(tempDir, "wrap.sh");
    const marker = join(tempDir, "wrapped.txt");
    // Leaves a marker with its arguments, then runs the encoder it was handed (stdin passes through).
    writeFileSync(wrapper, `#!/bin/sh\necho "$@" > "${marker}"\nexec "$@"\n`);
    const scriptPath = join(tempDir, "wrap.sim.json");
    writeFileSync(scriptPath, JSON.stringify({ seed: 1, until: 0.2, steps: [{ at: 0, pointer: [40, 80] }] }));
    const record = (out: string) => cli(["record", eyesDoc, "--script", scriptPath, "-o", out, "--fps", "30", "--json"]);

    process.env.WISP_ENCODE_WRAPPER = `sh ${wrapper}`;
    const wrapped = await record(join(tempDir, "wrapped.gif"));
    process.env.WISP_ENCODE_WRAPPER = "off";
    expect(wrapped.code).toBe(0);
    expect(readFileSync(marker, "utf8")).toMatch(/ffmpeg .*wrapped\.gif/);

    rmSync(marker);
    delete process.env.WISP_ENCODE_WRAPPER;
    const direct = await record(join(tempDir, "direct.gif"));
    process.env.WISP_ENCODE_WRAPPER = "off";
    expect(direct.code).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(tempDir, "direct.gif"))).toBe(true);
  }, 60_000);

  it("exits 2 when --script or -o is missing", async () => {
    const r1 = await cli(["record", pulseDoc, "-o", join(tempDir, "x.mp4"), "--json"]);
    expect(r1.code).toBe(2);
    const r2 = await cli(["record", pulseDoc, "--script", join(tempDir, "s.json"), "--json"]);
    expect(r2.code).toBe(2);
  });

  it("records a 1-second 30 fps mp4 with exact frame count and --show-pointer", async () => {
    const scriptPath = join(tempDir, "one-sec.sim.json");
    writeFileSync(
      scriptPath,
      JSON.stringify({
        seed: 1,
        until: 1.0,
        steps: [
          { at: 0.0, pointer: [80, 60] },
          { at: 0.3, pointer: [160, 80] },
          { at: 0.5, click: [160, 80] },
          { at: 0.8, pointer: [240, 100] },
        ],
      }),
    );

    const outMp4 = join(tempDir, "pulse-1s.mp4");
    const r = await cli([
      "record",
      pulseDoc,
      "--script",
      scriptPath,
      "-o",
      outMp4,
      "--fps",
      "30",
      "--scale",
      "1",
      "--show-pointer",
      "--json",
    ]);
    expect(r.code).toBe(0);

    const payload = JSON.parse(r.text);
    expect(payload.ok).toBe(true);
    expect(payload.command).toBe("record");
    expect(payload.frames).toBe(30);
    expect(payload.fps).toBe(30);
    expect(existsSync(outMp4)).toBe(true);
    expect(statSync(outMp4).size).toBeGreaterThan(1000);
    expect(probeFrameCount(outMp4)).toBe(30);
  }, 30_000);

  it("records a 1-second 30 fps gif of a cookbook document", async () => {
    const scriptPath = join(tempDir, "eyes-1s.sim.json");
    writeFileSync(
      scriptPath,
      JSON.stringify({
        seed: 1,
        until: 1.0,
        steps: [
          { at: 0.0, pointer: [40, 80] },
          { at: 0.5, pointer: [280, 60] },
        ],
      }),
    );

    const outGif = join(tempDir, "eyes-1s.gif");
    const r = await cli([
      "record",
      eyesDoc,
      "--script",
      scriptPath,
      "-o",
      outGif,
      "--fps",
      "30",
      "--json",
    ]);
    expect(r.code).toBe(0);
    expect(existsSync(outGif)).toBe(true);
    expect(statSync(outGif).size).toBeGreaterThan(500);
    expect(probeFrameCount(outGif)).toBe(30);
  }, 30_000);
});
