/** Record the executable tour at gallery size with a shared FFmpeg GIF palette. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "wisp-aquarium-"));
const video = join(temp, "aquarium.mp4");
const palette = join(temp, "palette.png");
const output = "docs/media/aquarium.gif";
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
const ffmpeg = (args) => run("ffmpeg", ["-y", "-loglevel", "error", ...args]);

try {
  run(process.execPath, [
    "bin/wisp.mjs", "record", "examples/aquarium/aquarium.wisp.json",
    "--script", "examples/aquarium/aquarium-tour.sim.json",
    "--scale", "0.75", "--fps", "20", "--show-pointer", "-o", video,
  ]);
  const orderedDither = "bayer:bayer_scale=5";
  const presets = [
    { width: 540, fps: 20, colors: 192, dither: orderedDither },
    { width: 480, fps: 18, colors: 192, dither: "none" },
    { width: 432, fps: 15, colors: 160, dither: "none" },
    { width: 396, fps: 14, colors: 144, dither: orderedDither },
    { width: 360, fps: 12, colors: 128, dither: "none" },
  ];
  let size = 0;
  for (const { width, fps, colors, dither } of presets) {
    const filter = `fps=${fps},scale=${width}:-2:flags=lanczos`;
    ffmpeg(["-i", video, "-vf", `${filter},palettegen=stats_mode=diff:max_colors=${colors}`, palette]);
    ffmpeg(["-i", video, "-i", palette, "-lavfi",
      `${filter},paletteuse=dither=${dither}:diff_mode=rectangle`, "-loop", "0", output]);
    ({ size } = statSync(join(root, output)));
    console.log(`${output} · ${width}px wide · ${fps} fps · ${size} bytes`);
    if (size <= 3_500_000) break;
  }
  if (size > 3_500_000) throw new Error(`${output} exceeds 3.5 MB (${size} bytes)`);
} finally {
  for (const file of [video, palette]) {
    try { unlinkSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  rmdirSync(temp);
}
