/**
 * Record docs/media/mascot.gif (480px wide, <3.5 MB) and
 * docs/media/mascot-everywhere.gif (680px wide, <3.5 MB)
 * using the same two-pass ffmpeg palette + gifsicle pipeline as docs/media/build.mjs.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = resolve(ROOT, 'docs/media');
const WISP = resolve(ROOT, 'bin/wisp.mjs');
mkdirSync(OUT, { recursive: true });

const TMP = mkdtempSync(join(tmpdir(), 'wisp-mascot-media-'));

function run(cmd, args, label) {
  console.log(`→ ${label}`);
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
}

function recordMp4(docPath, scriptPath, outMp4, { scale = 1, fps = 24, showPointer = true } = {}) {
  const args = [
    WISP,
    'record',
    docPath,
    '--script',
    scriptPath,
    '-o',
    outMp4,
    '--scale',
    String(scale),
    '--fps',
    String(fps),
  ];
  if (showPointer) args.push('--show-pointer');
  run(process.execPath, args, `record ${outMp4.split('/').pop()} (scale=${scale.toFixed(3)}, fps=${fps})`);
}

function encodeGif(inMp4, outGif, { width, fps = 24, statsMode = 'diff', dither = 'bayer:bayer_scale=5', maxColors = 256 } = {}) {
  const palette = join(TMP, `${outGif.split('/').pop()}.palette.png`);
  const scaleFilter = width ? `scale=${width}:-2:flags=lanczos,` : '';
  run(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inMp4,
      '-vf',
      `fps=${fps},${scaleFilter}palettegen=stats_mode=${statsMode}:max_colors=${maxColors}`,
      palette,
    ],
    `palettegen ${outGif.split('/').pop()}`,
  );
  run(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inMp4,
      '-i',
      palette,
      '-lavfi',
      `fps=${fps},${scaleFilter}paletteuse=dither=${dither}:diff_mode=rectangle`,
      '-loop',
      '0',
      outGif,
    ],
    `paletteuse ${outGif.split('/').pop()}`,
  );
  const bytes = statSync(outGif).size;
  console.log(`✓ ${outGif} — ${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} bytes)`);
  return bytes;
}

function hasGifsicle() {
  try {
    execFileSync('gifsicle', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function encodeGifFitBudget(inMp4, outGif, opts, maxBytes = 3.4 * 1024 * 1024) {
  let bytes = encodeGif(inMp4, outGif, { ...opts, dither: opts.dither ?? 'bayer:bayer_scale=5', statsMode: 'diff', maxColors: 256 });
  if (!hasGifsicle()) {
    if (bytes > maxBytes) {
      bytes = encodeGif(inMp4, outGif, { ...opts, maxColors: 160, dither: 'bayer:bayer_scale=5', statsMode: 'diff' });
    }
    if (bytes > maxBytes) {
      bytes = encodeGif(inMp4, outGif, { ...opts, maxColors: 128, fps: 20, dither: 'bayer:bayer_scale=5', statsMode: 'diff' });
    }
    return bytes;
  }

  const optGif = join(TMP, `${outGif.split('/').pop()}.opt.gif`);
  const tryGifsicle = (lossy, colors) => {
    const args = ['-O3', `--lossy=${lossy}`];
    if (colors) args.push('--colors', String(colors));
    args.push('-o', optGif, outGif);
    run('gifsicle', args, `gifsicle lossy=${lossy}${colors ? ` colors=${colors}` : ''} ${outGif.split('/').pop()}`);
    const sz = statSync(optGif).size;
    console.log(`  → optimized: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
    return sz;
  };

  if (bytes > maxBytes) {
    let sz = tryGifsicle(35, null);
    if (sz <= maxBytes) {
      execFileSync('mv', [optGif, outGif]);
      return sz;
    }
    sz = tryGifsicle(70, 192);
    if (sz <= maxBytes) {
      execFileSync('mv', [optGif, outGif]);
      return sz;
    }
    encodeGif(inMp4, outGif, { ...opts, maxColors: 160, dither: 'bayer:bayer_scale=5', statsMode: 'diff' });
    sz = tryGifsicle(95, 160);
    if (sz <= maxBytes) {
      execFileSync('mv', [optGif, outGif]);
      return sz;
    }
    encodeGif(inMp4, outGif, { ...opts, maxColors: 128, dither: 'bayer:bayer_scale=5', statsMode: 'diff' });
    sz = tryGifsicle(110, 128);
    execFileSync('mv', [optGif, outGif]);
    return sz;
  } else {
    run('gifsicle', ['-O3', '-o', optGif, outGif], `gifsicle -O3 ${outGif.split('/').pop()}`);
    const sz = statSync(optGif).size;
    if (sz < bytes) {
      execFileSync('mv', [optGif, outGif]);
      console.log(`  → lossless -O3: ${(sz / (1024 * 1024)).toFixed(2)} MB (${sz} bytes)`);
      return sz;
    }
  }
  return bytes;
}

const ONLY = process.argv.includes('--only')
  ? new Set(process.argv[process.argv.indexOf('--only') + 1].split(','))
  : null;
const want = (name) => !ONLY || ONLY.has(name);

try {
  // 1. docs/media/mascot.gif (480x480, 20fps, visible cursor, < 3.5 MB)
  if (want('mascot')) {
    const heroMp4 = join(TMP, 'mascot.mp4');
    recordMp4(
      resolve(ROOT, 'examples/mascot/mascot.wisp.json'),
      resolve(ROOT, 'examples/mascot/mascot-demo.sim.json'),
      heroMp4,
      { scale: 1, fps: 20, showPointer: true },
    );
    encodeGifFitBudget(heroMp4, resolve(OUT, 'mascot.gif'), { width: 480, fps: 20 }, 3.4 * 1024 * 1024);
  }

  // 2. docs/media/mascot-everywhere.gif (680x382, 24fps, visible cursor, < 3.5 MB)
  if (want('everywhere')) {
    const evMp4 = join(TMP, 'mascot-everywhere.mp4');
    recordMp4(
      resolve(ROOT, 'examples/mascot/mascot-everywhere.wisp.json'),
      resolve(ROOT, 'examples/mascot/mascot-everywhere-demo.sim.json'),
      evMp4,
      { scale: 680 / 960, fps: 24, showPointer: true },
    );
    encodeGifFitBudget(evMp4, resolve(OUT, 'mascot-everywhere.gif'), { width: 680, fps: 24 }, 3.4 * 1024 * 1024);
  }
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
