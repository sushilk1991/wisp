/**
 * Record docs/media/icons.gif from the demo script (the same two-pass palette approach as the other examples).
 *
 *   node examples/icons/record-media.mjs
 *
 * The set is recorded on the light surface its default palette is drawn for (ink #1F2330).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "wisp-icons-"));
const video = join(temp, "icons.mp4");
const palette = join(temp, "palette.png");
const out = "docs/media/icons.gif";
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
const ffmpeg = (args) => run("ffmpeg", ["-y", "-loglevel", "error", ...args]);

try {
  run(process.execPath, [
    "bin/wisp.mjs", "record", "examples/icons/icon-set.wisp.json",
    "--script", "examples/icons/icon-set-demo.sim.json",
    "-o", video, "--scale", "1", "--fps", "30", "--show-pointer", "--background", "#F7F6F2",
  ]);
  const filter = "fps=20,scale=552:-2:flags=lanczos";
  ffmpeg(["-i", video, "-vf", `${filter},palettegen=stats_mode=diff:max_colors=64`, palette]);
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
