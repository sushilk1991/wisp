// Records docs/media/cluster.gif (720 px wide, < 3.5 MB) from sim/tour.sim.json:
// `wisp record` to MP4, a two-pass ffmpeg palette, then gifsicle when it is installed.
// Run from the repository root: node examples/cluster/record.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'docs/media/cluster.gif');
const WIDTH = 720;
const FPS = 20;
const BUDGET = 3.4 * 1024 * 1024;
const TMP = mkdtempSync(join(tmpdir(), 'wisp-cluster-media-'));

const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
const size = (p) => statSync(p).size;
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;

function gif(mp4, out, colors, dither) {
  const pal = join(TMP, 'palette.png');
  const vf = `fps=${FPS},scale=${WIDTH}:-2:flags=lanczos`;
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `${vf},palettegen=stats_mode=diff:max_colors=${colors}`, pal]);
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-i', pal, '-lavfi', `${vf}[v];[v][1:v]paletteuse=dither=${dither}:diff_mode=rectangle`, '-loop', '0', out]);
  return size(out);
}

function hasGifsicle() {
  try {
    execFileSync('gifsicle', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

try {
  const mp4 = join(TMP, 'tour.mp4');
  run(process.execPath, [
    resolve(ROOT, 'bin/wisp.mjs'), 'record', 'examples/cluster/cluster.wisp.json',
    '--script', 'examples/cluster/sim/tour.sim.json', '-o', mp4,
    '--scale', String(WIDTH / 960), '--fps', String(FPS), '--show-pointer',
  ]);
  const raw = join(TMP, 'raw.gif');
  let bytes = gif(mp4, raw, 256, 'bayer:bayer_scale=5');
  console.log(`palette gif: ${mb(bytes)}`);
  if (hasGifsicle()) {
    for (const [lossy, colors] of [[0, 0], [30, 0], [60, 192], [90, 160]]) {
      const opt = join(TMP, 'opt.gif');
      const args = ['-O3'];
      if (lossy) args.push(`--lossy=${lossy}`);
      if (colors) args.push('--colors', String(colors));
      run('gifsicle', [...args, '-o', opt, raw]);
      bytes = size(opt);
      console.log(`gifsicle lossy=${lossy} colors=${colors || 'all'}: ${mb(bytes)}`);
      if (bytes <= BUDGET) {
        renameSync(opt, OUT);
        break;
      }
    }
  } else {
    if (bytes > BUDGET) bytes = gif(mp4, raw, 128, 'bayer:bayer_scale=5');
    renameSync(raw, OUT);
  }
  if (bytes > BUDGET) throw new Error(`cluster.gif is ${mb(bytes)}, over the 3.4 MB budget`);
  console.log(`wrote ${OUT} (${mb(size(OUT))})`);
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
