/** Record the tour at README size with the same two-pass palette approach as Kibo. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "wisp-lesson-cast-"));
const video = join(temp, "lesson-cast.mp4");
const palette = join(temp, "palette.png");
const out = "docs/media/lesson-cast.gif";
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
const ffmpeg = (args) => run("ffmpeg", ["-y", "-loglevel", "error", ...args]);

try {
  run(process.execPath, [
    "bin/wisp.mjs", "record", "examples/lesson-cast/lesson-cast.wisp.json",
    "--script", "examples/lesson-cast/lesson-cast.sim.json",
    "-o", video, "--scale", "0.85", "--fps", "20", "--show-pointer",
  ]);
  const filter = "fps=20,scale=612:-2:flags=lanczos";
  ffmpeg(["-i", video, "-vf", `${filter},palettegen=stats_mode=diff`, palette]);
  ffmpeg(["-i", video, "-i", palette, "-lavfi", `${filter},paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, "-loop", "0", out]);
  const { size } = statSync(join(root, out));
  if (size >= 3_500_000) throw new Error(`${out} exceeds the 3.5 MB limit (${size} bytes)`);
  console.log(`${out} · ${size} bytes`);
} finally {
  for (const file of [video, palette]) {
    try { unlinkSync(file); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  rmdirSync(temp);
}
