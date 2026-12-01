import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "wisp-mood-media-"));
const video = join(temp, "tour.mp4");
const palette = join(temp, "palette.png");
const gif = join(temp, "mood.gif");
const target = "docs/media/mood.gif";
const limit = 3_500_000;
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: "inherit" });
const ffmpeg = (args) => run("ffmpeg", ["-y", "-loglevel", "error", ...args]);

function encode(width, fps) {
  const filter = `fps=${fps},scale=${width}:-2:flags=lanczos`;
  ffmpeg(["-i", video, "-vf", `${filter},palettegen=stats_mode=diff`, palette]);
  ffmpeg(["-i", video, "-i", palette, "-filter_complex_threads", "1",
    "-lavfi", `${filter},paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, "-loop", "0", gif]);
  return statSync(gif).size;
}

try {
  run(process.execPath, [
    "bin/wisp.mjs", "record", "examples/mood/mood-checkin.wisp.json",
    "--script", "examples/mood/mood-checkin-tour.sim.json", "-o", video, "--fps", "20", "--show-pointer",
  ]);
  let size = encode(390, 20);
  if (size > limit) size = encode(360, 18);
  if (size > limit) throw new Error(`GIF exceeds the 3.5 MB limit (${size} bytes)`);
  cpSync(gif, join(root, target));
  console.log(`${target} · ${size} bytes`);
} finally {
  for (const file of [video, palette, gif]) {
    try { unlinkSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  rmdirSync(temp);
}
