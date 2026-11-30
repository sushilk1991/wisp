import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { createCanvas } from "@napi-rs/canvas";
import type { WispDoc } from "../core/types.ts";
import { createInstance } from "../core/index.ts";
import { drawDisplayList, type CtxLike } from "../canvas/draw.ts";
import { usage } from "./common.ts";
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
  background?: string;
}

export interface RecordResult {
  output: string;
  frames: number;
  fps: number;
  width: number;
  height: number;
  duration: number;
  note?: string;
}

const SUPPORTED_EXTS = new Set([".mp4", ".gif", ".webm", ".mov"]);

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

function videoOptions(ext: string, transparent: boolean): string[] {
  const pad = "pad=ceil(iw/2)*2:ceil(ih/2)*2";
  switch (ext) {
    case ".mp4":
      return [
        "-vf", transparent ? `${pad}:color=white` : pad,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-preset", "fast", "-movflags", "+faststart",
      ];
    case ".webm":
      return [
        "-vf", transparent ? `format=rgba,${pad}:color=black@0` : pad,
        "-c:v", "libvpx-vp9", "-pix_fmt", transparent ? "yuva420p" : "yuv420p", "-b:v", "0", "-crf", "30",
      ];
    case ".mov":
      return ["-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", "-alpha_bits", "16"];
    default:
      return ["-vf", "split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer"];
  }
}

async function encodeVideo(args: string[], frames: Iterable<Buffer>): Promise<void> {
  const ffmpegBin = resolveFfmpeg();
  if (!ffmpegBin) {
    throw new Error(
      "ffmpeg was not found (checked /opt/homebrew/bin/ffmpeg and PATH). Install it with: brew install ffmpeg",
    );
  }
  const encoder = encoderCommand(ffmpegBin, args);
  const proc = spawn(encoder.cmd, encoder.args, { stdio: ["pipe", "ignore", "pipe"] });
  let stderrText = "";
  proc.stderr.on("data", (chunk: Buffer) => {
    stderrText += chunk.toString("utf8");
  });
  const exit = new Promise<number | null>((resolve, reject) => {
    proc.once("error", reject);
    proc.once("close", resolve);
  });
  const [sent, finished] = await Promise.allSettled([pipeline(frames, proc.stdin), exit]);
  if (finished.status === "rejected") throw finished.reason;
  if (finished.value !== 0) {
    throw new Error(`ffmpeg exited with code ${finished.value}: ${stderrText.trim() || "(no stderr)"}`);
  }
  if (sent.status === "rejected") throw sent.reason;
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
 * and write PNGs or pipe raw RGBA frames to ffmpeg through the configured wrapper.
 */
export async function recordVideo(doc: WispDoc, opts: RecordOptions): Promise<RecordResult> {
  const ext = extname(opts.outPath).toLowerCase();
  const sequence = opts.outPath.endsWith("/") || statSync(opts.outPath, { throwIfNoEntry: false })?.isDirectory();
  if (!sequence && !SUPPORTED_EXTS.has(ext)) {
    throw new Error(
      `Unsupported output extension "${ext || "(none)"}". Use .mp4, .gif, .webm, .mov, or a directory path ending in /.`,
    );
  }
  const background = opts.background;
  if (background !== undefined && background !== "transparent" && !/^#[0-9a-f]{6}$/i.test(background)) {
    throw usage(`Invalid --background value "${background}".`, "Pass a #rrggbb color or transparent.");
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
  const transparent = background === undefined
    ? (inst.displayList().background?.[3] ?? 0) < 1
    : background === "transparent";
  const flatten = transparent && !sequence && (ext === ".mp4" || ext === ".gif");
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
  const drawFrame = (frame: number): void => {
    const targetTick = Math.min(totalSimTicks, Math.round((frame * simFps) / fps));
    while (simTick < targetTick) {
      inst.advance(1 / simFps);
      simTick++;
      const t = simTick / simFps;
      if (clickPulse > 0) clickPulse = Math.max(0, clickPulse - (1 / simFps) / 0.18);
      while (stepIdx < steps.length && steps[stepIdx]!.at <= t + 1e-6) {
        applyStep(steps[stepIdx++]!);
      }
    }

    ctx2d.clearRect(0, 0, width, height);
    if (background !== undefined && background !== "transparent") {
      ctx2d.fillStyle = background;
      ctx2d.fillRect(0, 0, width, height);
    }
    const list = inst.displayList();
    drawDisplayList(ctxLike, background === undefined ? list : { ...list, background: null }, [scale, 0, 0, scale, 0, 0]);
    if (opts.showPointer && ptrVisible) {
      drawPointerOverlay(ctx2d, ptrX, ptrY, scale, ptrDown, clickPulse);
    }
    if (flatten) {
      ctx2d.save();
      ctx2d.globalCompositeOperation = "destination-over";
      ctx2d.fillStyle = "#fff";
      ctx2d.fillRect(0, 0, width, height);
      ctx2d.restore();
    }
  };

  mkdirSync(sequence ? opts.outPath : dirname(opts.outPath), { recursive: true });
  if (sequence) {
    for (let frame = 1; frame <= totalFrames; frame++) {
      drawFrame(frame);
      const name = `frame-${String(frame).padStart(6, "0")}.png`;
      writeFileSync(join(opts.outPath, name), canvas.toBuffer("image/png"));
    }
  } else {
    function* rgbaFrames(): Iterable<Buffer> {
      for (let frame = 1; frame <= totalFrames; frame++) {
        drawFrame(frame);
        const { data } = ctx2d.getImageData(0, 0, width, height);
        yield Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      }
    }
    await encodeVideo([
      "-y", "-loglevel", "error", "-f", "rawvideo", "-pixel_format", "rgba",
      "-video_size", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0",
      ...videoOptions(ext, transparent), opts.outPath,
    ], rgbaFrames());
  }

  return {
    output: opts.outPath,
    frames: totalFrames,
    fps,
    width,
    height,
    duration,
    ...(flatten ? { note: `${ext.slice(1).toUpperCase()} frames were composited over white to produce opaque output.` } : {}),
  };
}
