import { existsSync, mkdirSync } from "node:fs";
import { dirname, extname } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createCanvas } from "@napi-rs/canvas";
import type { WispDoc } from "../core/types.ts";
import { createInstance } from "../core/index.ts";
import { drawDisplayList, type CtxLike } from "../canvas/draw.ts";
import { checkRasterSize } from "./raster.ts";

export interface RecordSimStep {
  at: number;
  pointer?: [number, number] | null;
  down?: [number, number];
  up?: [number, number];
  cancel?: true;
  click?: [number, number];
  set?: Record<string, number | boolean | string>;
  fire?: string;
}

export interface RecordSimScript {
  seed?: number;
  fps?: number;
  until?: number;
  steps?: RecordSimStep[];
}

export interface RecordOptions {
  outPath: string;
  script: RecordSimScript;
  scale?: number;
  fps?: number;
  showPointer?: boolean;
}

export interface RecordResult {
  output: string;
  frames: number;
  fps: number;
  width: number;
  height: number;
  duration: number;
}

const SUPPORTED_EXTS = new Set([".mp4", ".gif", ".webm"]);

function resolveFfmpeg(): string | null {
  const candidates = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"];
  for (const cand of candidates) {
    if (cand.startsWith("/") && !existsSync(cand)) continue;
    const probe = spawnSync(cand, ["-version"], { stdio: "ignore" });
    if (probe.status === 0) return cand;
  }
  return null;
}

/**
 * The command that runs the encoder. `WISP_ENCODE_WRAPPER` holds a command prefix — for
 * example a local job queue's "run this command" form — that is placed in front of the
 * ffmpeg command; unset, empty or `off` runs ffmpeg directly. Set it to `off` inside a job
 * the queue already scheduled, or the encoder waits for a slot behind its own parent.
 * The prefix is split on whitespace; single or double quotes keep a word together.
 */
export function encoderCommand(ffmpegBin: string, ffmpegArgs: string[], env: NodeJS.ProcessEnv = process.env): { cmd: string; args: string[] } {
  const wrapper = (env.WISP_ENCODE_WRAPPER ?? "").trim();
  if (!wrapper || wrapper === "off") return { cmd: ffmpegBin, args: ffmpegArgs };
  const words = [...wrapper.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
  return { cmd: words[0]!, args: [...words.slice(1), ffmpegBin, ...ffmpegArgs] };
}

function drawPointerOverlay(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  down: boolean,
  clickPulse: number,
): void {
  const px = x * scale;
  const py = y * scale;
  const r = (down ? 7 : 5.5) * scale;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.shadowColor = "rgba(0,0,0,0)";
  ctx.shadowBlur = 0;

  if (clickPulse > 0) {
    const pr = (8 + (1 - clickPulse) * 18) * scale;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(91, 140, 255, ${(clickPulse * 0.85).toFixed(3)})`;
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(px, py, r + 2 * scale, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(91, 140, 255, 0.28)";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.fillStyle = down ? "#5b8cff" : "#ffffff";
  ctx.fill();
  ctx.lineWidth = 1.75 * scale;
  ctx.strokeStyle = "#161a24";
  ctx.stroke();
  ctx.restore();
}

/**
 * Deterministically simulate a Wisp document according to a sim script,
 * rasterize every frame with the existing @napi-rs/canvas + src/canvas renderer,
 * and pipe raw RGBA frames to ffmpeg (through `WISP_ENCODE_WRAPPER` when it is set).
 */
export async function recordVideo(doc: WispDoc, opts: RecordOptions): Promise<RecordResult> {
  const ext = extname(opts.outPath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) {
    throw new Error(
      `Unsupported output extension "${ext || "(none)"}". Use .mp4, .gif, or .webm.`,
    );
  }

  const ffmpegBin = resolveFfmpeg();
  if (!ffmpegBin) {
    throw new Error(
      "ffmpeg was not found (checked /opt/homebrew/bin/ffmpeg and PATH). Install it with: brew install ffmpeg",
    );
  }

  const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const fps = opts.fps ?? opts.script.fps ?? 60;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120) {
    throw new Error(`Invalid --fps value "${fps}". Pass 30 or 60 (1..120).`);
  }

  const duration = opts.script.until ?? 3;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Invalid script duration "${duration}". Set "until" > 0.`);
  }
  if (duration > 600) {
    throw new Error(`Script duration ${duration}s exceeds the CLI cap of 600s.`);
  }

  const inst = createInstance(doc, { seed: opts.script.seed ?? 1 });
  const width = Math.max(2, Math.round(doc.artboard.width * scale));
  const height = Math.max(2, Math.round(doc.artboard.height * scale));
  checkRasterSize(width, height);
  const canvas = createCanvas(width, height);
  const ctx2d = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
  const ctxLike = ctx2d as unknown as CtxLike;

  const steps = [...(opts.script.steps ?? [])].sort((a, b) => a.at - b.at);
  let stepIdx = 0;

  // Track pointer overlay state
  let ptrVisible = false;
  let ptrX = doc.artboard.width * 0.5;
  let ptrY = doc.artboard.height * 0.5;
  let ptrDown = false;
  let clickPulse = 0;

  const applyStep = (s: RecordSimStep): void => {
    if (s.pointer === null) {
      inst.pointerLeave();
      ptrVisible = false;
    } else if (s.pointer) {
      inst.pointerMove(s.pointer[0], s.pointer[1]);
      ptrX = s.pointer[0];
      ptrY = s.pointer[1];
      ptrVisible = true;
    }
    if (s.down) {
      inst.pointerDown(s.down[0], s.down[1]);
      ptrX = s.down[0];
      ptrY = s.down[1];
      ptrVisible = true;
      ptrDown = true;
    }
    if (s.up) {
      inst.pointerUp(s.up[0], s.up[1]);
      ptrX = s.up[0];
      ptrY = s.up[1];
      ptrDown = false;
    }
    if (s.cancel === true) {
      inst.pointerCancel();
      ptrDown = false;
    }
    if (s.click) {
      inst.pointerDown(s.click[0], s.click[1]);
      inst.pointerUp(s.click[0], s.click[1]);
      ptrX = s.click[0];
      ptrY = s.click[1];
      ptrVisible = true;
      ptrDown = false;
      clickPulse = 1;
    }
    for (const [k, v] of Object.entries(s.set ?? {})) inst.setInput(k, v);
    if (s.fire) inst.fire(s.fire);
  };

  mkdirSync(dirname(opts.outPath), { recursive: true });

  const ffmpegArgs: string[] = [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "rawvideo",
    "-pixel_format",
    "rgba",
    "-video_size",
    `${width}x${height}`,
    "-framerate",
    String(fps),
    "-i",
    "pipe:0",
  ];

  if (ext === ".mp4") {
    ffmpegArgs.push(
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "18",
      "-preset",
      "fast",
      "-movflags",
      "+faststart",
      opts.outPath,
    );
  } else if (ext === ".webm") {
    ffmpegArgs.push(
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-c:v",
      "libvpx-vp9",
      "-pix_fmt",
      "yuv420p",
      "-b:v",
      "0",
      "-crf",
      "30",
      opts.outPath,
    );
  } else {
    // .gif with high-quality palette
    ffmpegArgs.push(
      "-vf",
      "split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer",
      opts.outPath,
    );
  }

  const encoder = encoderCommand(ffmpegBin, ffmpegArgs);

  const proc = spawn(encoder.cmd, encoder.args, { stdio: ["pipe", "ignore", "pipe"] });
  let stderrText = "";
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderrText += chunk.toString("utf8");
  });

  const procExit = new Promise<number | null>((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", (code) => resolve(code));
  });

  // Step deterministically at 60 Hz (matching SPEC §1.4 & `wisp sim`) and capture `totalFrames` at `fps`
  const simFps = 60;
  const totalSimTicks = Math.max(1, Math.round(duration * simFps));
  const totalFrames = Math.max(1, Math.round(duration * fps));

  // Apply steps at t <= 0 after initial t=0 evaluation (matching `wisp sim`)
  inst.advance(0);
  while (stepIdx < steps.length && steps[stepIdx]!.at <= 0) {
    applyStep(steps[stepIdx++]!);
  }

  let simTick = 0;
  let framesWritten = 0;

  try {
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      const targetTick = Math.min(totalSimTicks, Math.round(((frameIdx + 1) * simFps) / fps));
      while (simTick < targetTick) {
        inst.advance(1 / simFps);
        simTick++;
        const t = simTick / simFps;
        if (clickPulse > 0) clickPulse = Math.max(0, clickPulse - (1 / simFps) / 0.18);
        while (stepIdx < steps.length && steps[stepIdx]!.at <= t + 1e-6) {
          applyStep(steps[stepIdx++]!);
        }
      }

      const list = inst.displayList();
      ctx2d.clearRect(0, 0, width, height);
      drawDisplayList(ctxLike, list, [scale, 0, 0, scale, 0, 0]);
      if (opts.showPointer && ptrVisible) {
        drawPointerOverlay(ctx2d, ptrX, ptrY, scale, ptrDown, clickPulse);
      }

      const img = ctx2d.getImageData(0, 0, width, height);
      const buf = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
      if (!proc.stdin!.write(buf)) {
        await once(proc.stdin!, "drain");
      }
      framesWritten++;
    }
  } finally {
    proc.stdin!.end();
  }

  const exitCode = await procExit;
  if (exitCode !== 0) {
    throw new Error(`ffmpeg exited with code ${exitCode}: ${stderrText.trim() || "(no stderr)"}`);
  }

  return {
    output: opts.outPath,
    frames: framesWritten,
    fps,
    width,
    height,
    duration,
  };
}
