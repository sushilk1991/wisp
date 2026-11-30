import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = resolve(ROOT, "docs/media");
const SIMS = resolve(OUT, "sims");
const WISP = resolve(ROOT, "bin/wisp.mjs");
mkdirSync(SIMS, { recursive: true });

function easeInOut(t) {
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

function glide(steps, t0, t1, p0, p1, n = 12) {
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const e = easeInOut(u);
    steps.push({
      at: +(t0 + (t1 - t0) * u).toFixed(3),
      pointer: [+(p0[0] + (p1[0] - p0[0]) * e).toFixed(1), +(p0[1] + (p1[1] - p0[1]) * e).toFixed(1)],
    });
  }
}

function writeJson(p, obj) {
  writeFileSync(p, JSON.stringify(obj, null, 2) + "\n");
}

// ============================================================================
// Generate Part B demo sim scripts (all seamlessly looping!)
// ============================================================================

// 1. empty-states (3 cards synced to 4.4s loop, staggered taps)
{
  const s1 = [{ at: 0, pointer: [80, 120] }];
  glide(s1, 0.2, 0.7, [80, 120], [212, 148], 10);
  s1.push({ at: 0.78, click: [212, 148] });
  glide(s1, 2.3, 3.6, [212, 148], [80, 120], 12);
  writeJson(resolve(SIMS, "partb-empty-nothing.sim.json"), { seed: 1, fps: 60, until: 4.4, steps: s1 });

  const s2 = [{ at: 0, pointer: [280, 130] }];
  glide(s2, 1.3, 1.8, [280, 130], [180, 150], 10);
  s2.push({ at: 1.88, click: [180, 150] });
  glide(s2, 3.2, 4.1, [180, 150], [280, 130], 10);
  writeJson(resolve(SIMS, "partb-empty-inbox.sim.json"), { seed: 2, fps: 60, until: 4.4, steps: s2 });

  const s3 = [{ at: 0, pointer: [90, 120] }];
  glide(s3, 2.4, 2.9, [90, 120], [180, 196], 10);
  s3.push({ at: 2.98, click: [180, 196] });
  glide(s3, 3.8, 4.3, [180, 196], [90, 120], 8);
  writeJson(resolve(SIMS, "partb-empty-offline.sim.json"), { seed: 3, fps: 60, until: 4.4, steps: s3 });
}

// 2. charts (2 cards synced to 5.4s loop)
{
  writeJson(resolve(SIMS, "partb-bar-chart.sim.json"), {
    seed: 1,
    fps: 60,
    until: 5.4,
    steps: [
      { at: 1.5, set: { v0: 84, v1: 42, v2: 96, v3: 58, v4: 88 } },
      { at: 3.2, set: { v0: 46, v1: 78, v2: 62, v3: 92, v4: 58 } },
      { at: 4.5, click: [240, 150] },
    ],
  });
  writeJson(resolve(SIMS, "partb-line-chart.sim.json"), {
    seed: 1,
    fps: 60,
    until: 5.4,
    steps: [
      { at: 1.6, set: { p0: 66, p1: 38, p2: 88, p3: 50, p4: 94 } },
      { at: 3.3, set: { p0: 32, p1: 64, p2: 48, p3: 86, p4: 74 } },
      { at: 4.5, click: [240, 150] },
    ],
  });
}

// 3. chat (5.0s loop)
{
  const steps = [{ at: 0, pointer: [280, 240] }];
  glide(steps, 0.35, 0.72, [280, 240], [364, 296], 8);
  steps.push({ at: 0.8, click: [364, 296] });
  steps.push({ at: 2.25, click: [364, 296] });
  glide(steps, 2.7, 3.2, [364, 296], [280, 240], 8);
  steps.push({ at: 4.35, fire: "reset" });
  writeJson(resolve(SIMS, "partb-chat.sim.json"), { seed: 1, fps: 60, until: 5.0, steps });
}

// 4. not-found (5.2s loop)
{
  const steps = [{ at: 0, pointer: [100, 100] }];
  glide(steps, 0.2, 1.15, [100, 100], [405, 115], 16);
  glide(steps, 1.25, 1.85, [405, 115], [240, 174], 12);
  steps.push({ at: 1.95, click: [240, 174] });
  glide(steps, 3.55, 4.75, [240, 174], [100, 100], 14);
  writeJson(resolve(SIMS, "partb-not-found.sim.json"), { seed: 4, fps: 60, until: 5.2, steps });
}

// 5. pull-to-refresh (4.6s loop — real pointer drag down + release -> spin + emerald check!)
{
  const steps = [{ at: 0, pointer: [180, 155] }];
  steps.push({ at: 0.35, down: [180, 155] });
  glide(steps, 0.42, 1.45, [180, 155], [180, 248], 18);
  steps.push({ at: 1.7, up: [180, 248] });
  glide(steps, 2.0, 2.7, [180, 248], [180, 155], 10);
  writeJson(resolve(SIMS, "partb-pull-to-refresh.sim.json"), { seed: 1, fps: 60, until: 4.6, steps });
}

// 6. rating (4.8s loop — hover sweep 1->3 click 3 -> hover 4->5 click 5 burst -> reset)
{
  const steps = [{ at: 0, pointer: [28, 30] }];
  glide(steps, 0.2, 0.85, [28, 30], [180, 92], 14);
  steps.push({ at: 1.0, click: [180, 92] });
  glide(steps, 1.45, 2.05, [180, 92], [292, 92], 12);
  steps.push({ at: 2.2, click: [292, 92] });
  glide(steps, 3.1, 3.6, [292, 92], [28, 30], 10);
  steps.push({ at: 4.2, set: { rating: 0, hover: 0 } });
  writeJson(resolve(SIMS, "partb-rating.sim.json"), { seed: 1, fps: 60, until: 4.8, steps });
}

// 7. equalizer (4.8s loop)
{
  const steps = [{ at: 0, pointer: [280, 130] }];
  glide(steps, 0.9, 1.35, [280, 130], [84, 130], 10);
  steps.push({ at: 1.45, click: [84, 130] });
  steps.push({ at: 2.95, click: [84, 130] });
  glide(steps, 3.3, 4.0, [84, 130], [280, 130], 10);
  writeJson(resolve(SIMS, "partb-equalizer.sim.json"), { seed: 1, fps: 60, until: 4.8, steps });
}

// 8. landing-hero (6.0s exact sky cycle seamless loop + 4-plane parallax + shooting star!)
{
  const steps = [{ at: 0, pointer: [120, 120] }];
  glide(steps, 0.2, 1.8, [120, 120], [540, 105], 20);
  steps.push({ at: 2.1, click: [320, 174] });
  glide(steps, 2.3, 4.1, [320, 174], [520, 260], 18);
  glide(steps, 4.2, 5.7, [520, 260], [120, 120], 18);
  writeJson(resolve(SIMS, "partb-landing-hero.sim.json"), { seed: 1, fps: 60, until: 6.0, steps });
}

if (process.argv.includes("--sims-only")) {
  console.log("Generated Part B demo sims only.");
  process.exit(0);
}

// ============================================================================
// Record & Encode all 8 Part B GIFs
// ============================================================================
const TMP = mkdtempSync(join(tmpdir(), "wisp-partb-"));
// Run ffmpeg directly: run this whole script inside your job queue instead (WISP_ENCODE_WRAPPER).
const ENV = { ...process.env, WISP_ENCODE_WRAPPER: "off" };

function run(cmd, args, label) {
  console.log(`→ ${label}`);
  execFileSync(cmd, args, { cwd: ROOT, env: ENV, stdio: "inherit" });
}

function recordMp4(docPath, scriptPath, outMp4, { scale = 1, fps = 24, showPointer = false } = {}) {
  const args = [WISP, "record", docPath, "--script", scriptPath, "-o", outMp4, "--scale", String(scale), "--fps", String(fps)];
  if (showPointer) args.push("--show-pointer");
  run(process.execPath, args, `record ${outMp4.split("/").pop()}`);
}

function encodeGifFit(inMp4, outGif, { width, fps = 24 } = {}, maxBytes = 3.6 * 1024 * 1024) {
  const palette = join(TMP, `${outGif.split("/").pop()}.pal.png`);
  const optGif = join(TMP, `${outGif.split("/").pop()}.opt.gif`);
  const scaleF = width ? `scale=${width}:-2:flags=lanczos,` : "";
  const make = (colors) => {
    run("ffmpeg", ["-y", "-loglevel", "error", "-i", inMp4, "-vf", `fps=${fps},${scaleF}palettegen=stats_mode=diff:max_colors=${colors}`, palette], `palettegen ${outGif.split("/").pop()}`);
    run("ffmpeg", ["-y", "-loglevel", "error", "-i", inMp4, "-i", palette, "-lavfi", `fps=${fps},${scaleF}paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, "-loop", "0", outGif], `paletteuse ${outGif.split("/").pop()}`);
    return statSync(outGif).size;
  };
  let bytes = make(256);
  if (bytes > maxBytes) {
    run("gifsicle", ["-O3", "--lossy=35", "-o", optGif, outGif], `gifsicle lossy=35`);
    if (statSync(optGif).size <= maxBytes) {
      execFileSync("mv", [optGif, outGif]);
    } else {
      make(160);
      run("gifsicle", ["-O3", "--lossy=75", "-o", optGif, outGif], `gifsicle lossy=75`);
      execFileSync("mv", [optGif, outGif]);
    }
  } else {
    run("gifsicle", ["-O3", "-o", optGif, outGif], `gifsicle -O3`);
    if (statSync(optGif).size < bytes) execFileSync("mv", [optGif, outGif]);
  }
  const finalSz = statSync(outGif).size;
  console.log(`✓ ${outGif.split("/").pop()} — ${(finalSz / (1024 * 1024)).toFixed(2)} MB (${finalSz} bytes)`);
}

try {
  // 1. empty-states.gif (720x200 3-up horizontal)
  {
    const a = join(TMP, "es1.mp4"), b = join(TMP, "es2.mp4"), c = join(TMP, "es3.mp4"), grid = join(TMP, "es-grid.mp4");
    recordMp4(resolve(ROOT, "examples/empty-states/nothing-found.wisp.json"), resolve(SIMS, "partb-empty-nothing.sim.json"), a, { scale: 240 / 360, fps: 24, showPointer: true });
    recordMp4(resolve(ROOT, "examples/empty-states/inbox-zero.wisp.json"), resolve(SIMS, "partb-empty-inbox.sim.json"), b, { scale: 240 / 360, fps: 24, showPointer: true });
    recordMp4(resolve(ROOT, "examples/empty-states/offline.wisp.json"), resolve(SIMS, "partb-empty-offline.sim.json"), c, { scale: 240 / 360, fps: 24, showPointer: true });
    run("ffmpeg", [
      "-y", "-loglevel", "error", "-i", a, "-i", b, "-i", c,
      "-filter_complex", "[0:v]drawbox=x=0:y=0:w=240:h=200:color=0xDDD7CB:t=1[c0];[1:v]drawbox=x=0:y=0:w=240:h=200:color=0xDDD7CB:t=1[c1];[2:v]drawbox=x=0:y=0:w=240:h=200:color=0xDDD7CB:t=1[c2];[c0][c1][c2]hstack=inputs=3[v]",
      "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", grid,
    ], "compose empty-states 3-up");
    encodeGifFit(grid, resolve(OUT, "empty-states.gif"), { width: 720, fps: 24 });
  }

  // 2. charts.gif (720x226 2-up horizontal)
  {
    const a = join(TMP, "ch1.mp4"), b = join(TMP, "ch2.mp4"), grid = join(TMP, "ch-grid.mp4");
    recordMp4(resolve(ROOT, "examples/charts/bar-chart.wisp.json"), resolve(SIMS, "partb-bar-chart.sim.json"), a, { scale: 360 / 480, fps: 24, showPointer: false });
    recordMp4(resolve(ROOT, "examples/charts/line-chart.wisp.json"), resolve(SIMS, "partb-line-chart.sim.json"), b, { scale: 360 / 480, fps: 24, showPointer: false });
    run("ffmpeg", [
      "-y", "-loglevel", "error", "-i", a, "-i", b,
      "-filter_complex", "[0:v][1:v]hstack=inputs=2[v]",
      "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", grid,
    ], "compose charts 2-up");
    encodeGifFit(grid, resolve(OUT, "charts.gif"), { width: 720, fps: 24 });
  }

  // 3-8: single-scene GIFs
  const singles = [
    { name: "chat", doc: "examples/chat/chat.wisp.json", sim: "partb-chat.sim.json", width: 420, scale: 1, ptr: true },
    { name: "not-found", doc: "examples/not-found/not-found.wisp.json", sim: "partb-not-found.sim.json", width: 480, scale: 1, ptr: true },
    { name: "pull-to-refresh", doc: "examples/pull-to-refresh/pull-to-refresh.wisp.json", sim: "partb-pull-to-refresh.sim.json", width: 360, scale: 1, ptr: true },
    { name: "rating", doc: "examples/rating/rating.wisp.json", sim: "partb-rating.sim.json", width: 400, scale: 1, ptr: true },
    { name: "equalizer", doc: "examples/equalizer/equalizer.wisp.json", sim: "partb-equalizer.sim.json", width: 440, scale: 1, ptr: true },
    { name: "landing-hero", doc: "examples/landing-hero/landing-hero.wisp.json", sim: "partb-landing-hero.sim.json", width: 640, scale: 1, ptr: true },
  ];

  for (const s of singles) {
    const mp4 = join(TMP, `${s.name}.mp4`);
    recordMp4(resolve(ROOT, s.doc), resolve(SIMS, s.sim), mp4, { scale: s.scale, fps: 24, showPointer: s.ptr });
    encodeGifFit(mp4, resolve(OUT, `${s.name}.gif`), { width: s.width, fps: 24 });
  }

  console.log("\n=== PART B GIF SUMMARY ===");
  for (const name of ["empty-states", "charts", "chat", "not-found", "pull-to-refresh", "rating", "equalizer", "landing-hero"]) {
    const p = resolve(OUT, `${name}.gif`);
    if (existsSync(p)) {
      const sz = statSync(p).size;
      console.log(`  ${name}.gif: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
    }
  }
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
