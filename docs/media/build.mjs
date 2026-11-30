import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = resolve(ROOT, "docs/media");
const SIMS = resolve(OUT, "sims");
const WISP = resolve(ROOT, "bin/wisp.mjs");
mkdirSync(OUT, { recursive: true });

const TMP = mkdtempSync(join(tmpdir(), "wisp-media-"));
// Run ffmpeg directly: run this whole script inside your job queue instead (WISP_ENCODE_WRAPPER).
const ENV = { ...process.env, WISP_ENCODE_WRAPPER: "off" };

function run(cmd, args, label) {
  console.log(`→ ${label}`);
  execFileSync(cmd, args, { cwd: ROOT, env: ENV, stdio: "inherit" });
}

function recordMp4(docPath, scriptPath, outMp4, { scale = 1, fps = 24, showPointer = false } = {}) {
  const args = [
    WISP,
    "record",
    docPath,
    "--script",
    scriptPath,
    "-o",
    outMp4,
    "--scale",
    String(scale),
    "--fps",
    String(fps),
  ];
  if (showPointer) args.push("--show-pointer");
  run(process.execPath, args, `record ${outMp4.split("/").pop()} (scale=${scale.toFixed(3)}, fps=${fps})`);
}

function encodeGif(inMp4, outGif, { width, fps = 24, statsMode = "diff", dither = "bayer:bayer_scale=4", maxColors = 256 } = {}) {
  const palette = join(TMP, `${outGif.split("/").pop()}.palette.png`);
  const scaleFilter = width ? `scale=${width}:-2:flags=lanczos,` : "";
  run(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      inMp4,
      "-vf",
      `fps=${fps},${scaleFilter}palettegen=stats_mode=${statsMode}:max_colors=${maxColors}`,
      palette,
    ],
    `palettegen ${outGif.split("/").pop()}`,
  );
  run(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      inMp4,
      "-i",
      palette,
      "-lavfi",
      `fps=${fps},${scaleFilter}paletteuse=dither=${dither}:diff_mode=rectangle`,
      "-loop",
      "0",
      outGif,
    ],
    `paletteuse ${outGif.split("/").pop()}`,
  );
  const bytes = statSync(outGif).size;
  console.log(`✓ ${outGif} — ${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} bytes)`);
  return bytes;
}

function encodeGifFitBudget(inMp4, outGif, opts, maxBytes = 3.8 * 1024 * 1024) {
  let bytes = encodeGif(inMp4, outGif, { ...opts, dither: opts.dither ?? "bayer:bayer_scale=5", statsMode: "diff", maxColors: 256 });
  const optGif = join(TMP, `${outGif.split("/").pop()}.opt.gif`);
  const tryGifsicle = (lossy, colors) => {
    const args = ["-O3", `--lossy=${lossy}`];
    if (colors) args.push("--colors", String(colors));
    args.push("-o", optGif, outGif);
    run("gifsicle", args, `gifsicle lossy=${lossy}${colors ? ` colors=${colors}` : ""} ${outGif.split("/").pop()}`);
    const sz = statSync(optGif).size;
    console.log(`  → optimized: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
    return sz;
  };

  if (bytes > maxBytes) {
    // Pass 1: gentle lossy=35 on 256 colors
    let sz = tryGifsicle(35, null);
    if (sz <= maxBytes) {
      execFileSync("mv", [optGif, outGif]);
      return sz;
    }
    // Pass 2: lossy=70, 192 colors
    sz = tryGifsicle(70, 192);
    if (sz <= maxBytes) {
      execFileSync("mv", [optGif, outGif]);
      return sz;
    }
    // Pass 3: re-encode with floyd/bayer_scale=5 + 160 colors + lossy=95
    encodeGif(inMp4, outGif, { ...opts, maxColors: 160, dither: "bayer:bayer_scale=5", statsMode: "diff" });
    sz = tryGifsicle(95, 160);
    if (sz <= maxBytes) {
      execFileSync("mv", [optGif, outGif]);
      return sz;
    }
    // Pass 4: 128 colors + lossy=120
    encodeGif(inMp4, outGif, { ...opts, maxColors: 128, dither: "bayer:bayer_scale=5", statsMode: "diff" });
    sz = tryGifsicle(120, 128);
    execFileSync("mv", [optGif, outGif]);
    return sz;
  } else {
    // Even if already under budget, run lossless -O3 to keep it crisp and lean
    run("gifsicle", ["-O3", "-o", optGif, outGif], `gifsicle -O3 ${outGif.split("/").pop()}`);
    const sz = statSync(optGif).size;
    if (sz < bytes) {
      execFileSync("mv", [optGif, outGif]);
      console.log(`  → lossless -O3: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
      return sz;
    }
  }
  return bytes;
}

const ONLY = process.argv.includes("--only")
  ? new Set(process.argv[process.argv.indexOf("--only") + 1].split(","))
  : null;
const want = (name) => !ONLY || ONLY.has(name);

try {
  // 1. hero-baby.gif (640x640, 24fps, cursor visible)
  if (want("hero-baby")) {
    const mp4 = join(TMP, "hero-baby.mp4");
    recordMp4(
      resolve(ROOT, "examples/baby/baby.wisp.json"),
      resolve(ROOT, "examples/baby/sim/hero-demo.sim.json"),
      mp4,
      { scale: 640 / 600, fps: 24, showPointer: true },
    );
    encodeGifFitBudget(mp4, resolve(OUT, "hero-baby.gif"), {
      width: 640,
      fps: 24,
      statsMode: "diff",
      dither: "bayer:bayer_scale=5",
      maxColors: 256,
    });
  }

  // 2. mochi.gif (640px wide -> 640x426, 24fps, cursor visible)
  if (want("mochi")) {
    const mp4 = join(TMP, "mochi.mp4");
    recordMp4(
      resolve(ROOT, "examples/mochi/mochi.wisp.json"),
      resolve(ROOT, "examples/mochi/sim/hero-demo.sim.json"),
      mp4,
      { scale: 640 / 720, fps: 24, showPointer: true },
    );
    encodeGifFitBudget(mp4, resolve(OUT, "mochi.gif"), {
      width: 640,
      fps: 24,
      statsMode: "diff",
      dither: "bayer:bayer_scale=5",
      maxColors: 256,
    });
  }

  // 3. ui-kit.gif (720px wide, 3x3 grid on #0F1218 dark surface, 24fps)
  if (want("ui-kit")) {
    const DARK = "#0F1218";
    const cellW = 240;
    const cellH = 144;
    const grid = [
      { id: "like-button", scale: 0.90 },
      { id: "toggle", scale: 1.04 },
      { id: "checkbox", scale: 0.90 },
      { id: "download-button", scale: 0.78 },
      { id: "slider", scale: 0.68 },
      { id: "bell", scale: 0.90 },
      { id: "menu-toggle", scale: 0.90 },
      { id: "tab-bar", scale: 0.60 },
      { id: "loaders", scale: 0.78 },
    ];

    const mp4s = [];
    for (const item of grid) {
      const srcDoc = JSON.parse(readFileSync(resolve(ROOT, `examples/ui-kit/${item.id}.wisp.json`), "utf8"));
      srcDoc.artboard = { ...srcDoc.artboard, background: DARK };
      const tmpDoc = join(TMP, `uikit-${item.id}.wisp.json`);
      writeFileSync(tmpDoc, JSON.stringify(srcDoc));
      const outMp4 = join(TMP, `uikit-${item.id}.mp4`);
      recordMp4(tmpDoc, resolve(SIMS, `uikit-${item.id}.sim.json`), outMp4, {
        scale: item.scale,
        fps: 24,
        showPointer: true,
      });
      mp4s.push(outMp4);
    }

    const composedMp4 = join(TMP, "ui-kit-grid.mp4");
    const inputs = mp4s.flatMap((p) => ["-i", p]);
    const pads = mp4s
      .map(
        (_, i) =>
          `[${i}:v]pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=0x0F1218,drawbox=x=0:y=0:w=${cellW}:h=${cellH}:color=0x1E2638:t=1[c${i}]`,
      )
      .join(";");
    const layout =
      "0_0|240_0|480_0|0_144|240_144|480_144|0_288|240_288|480_288";
    const filter = `${pads};[c0][c1][c2][c3][c4][c5][c6][c7][c8]xstack=inputs=9:layout=${layout}[v]`;
    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        ...inputs,
        "-filter_complex",
        filter,
        "-map",
        "[v]",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "16",
        composedMp4,
      ],
      "compose 3x3 ui-kit grid",
    );
    encodeGifFitBudget(composedMp4, resolve(OUT, "ui-kit.gif"), {
      width: 720,
      fps: 24,
      statsMode: "diff",
      dither: "bayer:bayer_scale=4",
      maxColors: 256,
    });
  }

  // 4. weather.gif (420x420, 24fps)
  if (want("weather")) {
    const mp4 = join(TMP, "weather.mp4");
    recordMp4(
      resolve(ROOT, "examples/proof/weather/weather.wisp.json"),
      resolve(SIMS, "weather-demo.sim.json"),
      mp4,
      { scale: 1, fps: 24, showPointer: true },
    );
    encodeGifFitBudget(mp4, resolve(OUT, "weather.gif"), {
      width: 420,
      fps: 24,
      statsMode: "diff",
      dither: "bayer:bayer_scale=5",
      maxColors: 256,
    });
  }

  // 5. cookbook.gif (720px wide, 4x3 grid of 12 recipes, 24fps)
  if (want("cookbook")) {
    const cellW = 180;
    const cellH = 136;
    const recipes = [
      { id: "eyes-follow", ptr: true },
      { id: "ghost-wave", ptr: true },
      { id: "sleepy-cat", ptr: false },
      { id: "heart-burst", ptr: true },
      { id: "toggle-lamp", ptr: true },
      { id: "pulse-button", ptr: true },
      { id: "check-draw", ptr: true },
      { id: "progress-ring-trim", ptr: false },
      { id: "spinner", ptr: false },
      { id: "loader", ptr: false },
      { id: "counter", ptr: true },
      { id: "text-stagger", ptr: false },
    ];

    const mp4s = [];
    const bgs = [];
    for (const r of recipes) {
      const docPath = resolve(ROOT, `examples/cookbook/${r.id}.wisp.json`);
      const doc = JSON.parse(readFileSync(docPath, "utf8"));
      const bgHex = (doc.artboard.background || "#0f1218").replace("#", "0x");
      bgs.push(bgHex);
      const fitScale = Math.min((cellW - 8) / doc.artboard.width, (cellH - 8) / doc.artboard.height);
      const outMp4 = join(TMP, `cb-${r.id}.mp4`);
      recordMp4(docPath, resolve(SIMS, `cookbook-${r.id}.sim.json`), outMp4, {
        scale: fitScale,
        fps: 24,
        showPointer: r.ptr,
      });
      mp4s.push(outMp4);
    }

    const composedMp4 = join(TMP, "cookbook-grid.mp4");
    const inputs = mp4s.flatMap((p) => ["-i", p]);
    const pads = mp4s
      .map(
        (_, i) =>
          `[${i}:v]scale=${cellW - 6}:${cellH - 6}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=${bgs[i]},drawbox=x=0:y=0:w=${cellW}:h=${cellH}:color=0x0B0E14:t=2[c${i}]`,
      )
      .join(";");
    const coords = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        coords.push(`${col * cellW}_${row * cellH}`);
      }
    }
    const filter = `${pads};${mp4s.map((_, i) => `[c${i}]`).join("")}xstack=inputs=12:layout=${coords.join("|")}[v]`;
    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        ...inputs,
        "-filter_complex",
        filter,
        "-map",
        "[v]",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "16",
        composedMp4,
      ],
      "compose 4x3 cookbook grid",
    );
    encodeGifFitBudget(composedMp4, resolve(OUT, "cookbook.gif"), {
      width: 720,
      fps: 24,
      statsMode: "diff",
      dither: "bayer:bayer_scale=4",
      maxColors: 256,
    });
  }

  // Extract 4 verification filmstrip frames per GIF into TMP? Let's write a small check sheet in /tmp or skip here and inspect locally!
  console.log("\n=== SUMMARY ===");
  for (const name of ["hero-baby.gif", "mochi.gif", "ui-kit.gif", "weather.gif", "cookbook.gif"]) {
    const p = resolve(OUT, name);
    if (existsSync(p)) {
      const sz = statSync(p).size;
      console.log(`  ${name}: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
    }
  }
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
