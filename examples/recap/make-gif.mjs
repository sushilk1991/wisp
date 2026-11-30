// Makes docs/media/recap.gif from recap-tour.sim.json: `wisp record` renders the sim to MP4, ffmpeg
// builds a palette-quantised GIF 400 px wide, gifsicle squeezes it under the size budget.
//
//   node examples/recap/make-gif.mjs [--fps 20] [--out docs/media/recap.gif]
//
// Needs ffmpeg and gifsicle on PATH. The encode is heavy: run it where your heavy jobs run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, renameSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const FPS = Number(arg('--fps', 20));
const OUT = resolve(root, arg('--out', 'docs/media/recap.gif'));
const BUDGET = 3.4 * 1024 * 1024;
const tmp = mkdtempSync(join(tmpdir(), 'recap-gif-'));
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: process.env });

try {
  const mp4 = join(tmp, 'recap.mp4');
  run(process.execPath, [join(root, 'bin/wisp.mjs'), 'record', join(here, 'recap.wisp.json'), '--script', join(here, 'recap-tour.sim.json'), '-o', mp4, '--scale', '1', '--fps', '60', '--show-pointer']);
  mkdirSync(dirname(OUT), { recursive: true });
  const attempts = [
    { colors: 128, lossy: 40 },
    { colors: 96, lossy: 70 },
    { colors: 80, lossy: 100 },
    { colors: 64, lossy: 130 },
  ];
  let size = Infinity;
  for (const { colors, lossy } of attempts) {
    const palette = join(tmp, `palette-${colors}.png`);
    const raw = join(tmp, `raw-${colors}.gif`);
    const squeezed = join(tmp, `squeezed-${colors}.gif`);
    const scale = `fps=${FPS},scale=400:-2:flags=lanczos`;
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `${scale},palettegen=stats_mode=diff:max_colors=${colors}`, palette]);
    run('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-i', palette, '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, '-loop', '0', raw]);
    run('gifsicle', ['-O3', `--lossy=${lossy}`, '--colors', String(colors), '-o', squeezed, raw]);
    size = statSync(squeezed).size;
    console.log(`colors=${colors} lossy=${lossy} fps=${FPS}: ${(size / 1048576).toFixed(2)} MB`);
    if (size <= BUDGET) { renameSync(squeezed, OUT); break; }
  }
  if (size > BUDGET) { console.error('could not fit the budget; lower --fps'); process.exitCode = 1; }
  else console.log(`wrote ${OUT} (${(size / 1048576).toFixed(2)} MB)`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
