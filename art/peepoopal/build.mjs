// Builds art/peepoopal/pal.wisp.json: Pal, the PeePooPal mascot, from the classic SwiftUI geometry
// (PeePooPal Shared/Pal.swift, a 200 × 200 box) placed at (16, 26) in a 232 × 232 transparent artboard.
//
//   node art/peepoopal/build.mjs && ./bin/wisp.mjs check art/peepoopal/pal.wisp.json
//
// Every coordinate below is in the classic 200 × 200 space; the `stage` group moves it into place.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'pal.wisp.json');

export const STAGE = { x: 16, y: 26 };

// ── palette: the classic Ink.pal* colours ───────────────────────────────────────────────────────
const palette = {
  body: '#FFDCC7', // Ink.palBody
  light: '#FFF2EA', // lit side of the body
  shade: '#F4BFA2', // far side, between palBody and palFoot
  arm: '#FFD3BA', // Ink.palArm
  armShade: '#F2BDA0',
  foot: '#F6C3A8', // Ink.palFoot
  curl: '#E8977A', // Ink.palCurl
  cheek: '#FFAEB8', // Ink.palCheek at 60% over palBody, made opaque (no muddy overlay)
  blush: '#FF93AA', // a pinker cheek for reactions
  diaper: '#FFFDFB', // the diaper's white, a touch warm
  diaperShade: '#F3E9E1',
  diaperLine: '#EADFD5',
  tab: '#7CC6E8', // Ink.palTab
  ink: '#2B2745', // Ink.palEye: eyes, mouth
  tongue: '#FF8FAE',
  accent: '#5B3FC4', // Ink.rightInk / Ink.accent: the "?" and the z's
  bubble: '#FFFFFF',
  shadow: '#2B274538', // palEye at ~22%, the classic ground shadow
  glint: '#FFFFFF',
  shine: '#FFFFFF61', // the classic highlight, white at 38%
  pee: '#1593C9',
  peeLight: '#8FD6F2',
  left: '#D9487A',
  right: '#7A5BD9',
  poo: '#C98500',
  milk: '#FFFFFF',
  milkEdge: '#2B274552',
};

// ── small helpers ───────────────────────────────────────────────────────────────────────────────
const k = (t, v, ease) => (ease ? { t: r3(t), v, ease } : { t: r3(t), v });
const r3 = (n) => Math.round(n * 1000) / 1000;
const ell = (id, cx, cy, rx, ry, fill, extra = {}) => ({ id, type: 'ellipse', cx, cy, rx, ry, fill, ...extra });
const pathNode = (id, d, extra = {}) => ({ id, type: 'path', d, ...extra });
const stroke = (color, width) => ({ color, width, cap: 'round', join: 'round' });
const radial = (cx, cy, r, stops) => ({ type: 'radial', cx, cy, r, stops: stops.map(([offset, color]) => ({ offset, color })) });
const smooth = (x) => x * x * (3 - 2 * x);

/** Pal.swift `keyframes`: piecewise smoothstep over (p, v) pairs. */
function keysAt(p, frames) {
  if (p <= frames[0][0]) return frames[0][1];
  for (let i = 1; i < frames.length; i++) {
    const [t1, v1] = frames[i];
    const [t0, v0] = frames[i - 1];
    if (p <= t1) return v0 + (v1 - v0) * smooth((p - t0) / Math.max(1e-4, t1 - t0));
  }
  return frames.at(-1)[1];
}

/** A track sampled from f(t) every `step` seconds over [0, duration], linear between samples. */
function sampled(duration, step, f, digits = 3) {
  const out = [];
  const n = Math.round(duration / step);
  const m = 10 ** digits;
  for (let i = 0; i <= n; i++) {
    const t = (duration * i) / n;
    out.push({ t: r3(t), v: Math.round(f(t) * m) / m, ...(i ? { ease: 'linear' } : {}) });
  }
  return out;
}

/** A cyclic, piecewise-linear function given as (u, v) breakpoints over one period, sampled at
 * its breakpoints (shifted by `phase`) so a looping track repeats it exactly with no seam. */
function cyclicTrack(duration, period, phase, points) {
  const value = (t) => {
    let u = ((t / period + phase) % 1 + 1) % 1;
    for (let i = 1; i < points.length; i++) {
      const [u0, v0] = points[i - 1];
      const [u1, v1] = points[i];
      if (u <= u1) return v0 + ((v1 - v0) * (u - u0)) / Math.max(1e-9, u1 - u0);
    }
    return points.at(-1)[1];
  };
  const times = new Set([0, duration]);
  for (let c = -1; c <= duration / period + 1; c++) {
    for (const [u] of points) {
      const t = (c + u - phase) * period;
      if (t > 0 && t < duration) times.add(r3(t));
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  // Merge breakpoints closer than two frames (L202) — they come from u = 0 and u = 1 of adjacent cycles.
  const keys = [];
  for (const t of sorted) {
    if (keys.length && t - keys.at(-1).t < 0.034) continue;
    keys.push({ t, v: r3(value(t)), ...(keys.length ? { ease: 'linear' } : {}) });
  }
  return keys;
}

// ── geometry (Pal.swift, verbatim) ──────────────────────────────────────────────────────────────
const BODY = 'M100 32 C148 32 170 70 170 112 C170 150 141 174 100 174 C59 174 30 150 30 112 C30 70 52 32 100 32 Z';
const DIAPER = 'M33 134 Q100 154 167 134 C162 158 136 174 100 174 C64 174 38 158 33 134 Z';
const DIAPER_LINE = 'M33 134 Q100 154 167 134';
const CURL = 'M100 34 C95 22 101 12 110 14 C117 16 117 25 110 26';
const SPARKLE = 'M0 -9 Q1.5 -1.5 9 0 Q1.5 1.5 0 9 Q-1.5 1.5 -9 0 Q-1.5 -1.5 0 -9 Z';
const HEART = 'M0 4.8 C-9.6 -2.4 -7.2 -10.8 0 -6 C7.2 -10.8 9.6 -2.4 0 4.8 Z';
const DROP = 'M0 -8.4 Q0.9 -5 4.4 0 C4.4 2.4 2.4 4.4 0 4.4 C-2.4 4.4 -4.4 2.4 -4.4 0 Q-0.9 -5 0 -8.4 Z';
const Z = 'M-5 -5.5 L5 -5.5 L-5 5.5 L5 5.5';

// Arm poses (centre x, y and the ellipse's own angle), from drawArms.
const ARM = {
  restL: [29, 124, 28], restR: [171, 124, -28],
  happyL: [27, 118, 40], happyR: [173, 118, -40],
  upL: [29, 79, -30], upR: [171, 79, 30],
  waveR: [175, 101, 30],
  droopL: [30, 126, 34], droopR: [170, 126, -34],
};

function arm(side) {
  const [x, y, rotation] = side === 'L' ? ARM.restL : ARM.restR;
  const pivot = side === 'L' ? [38, 116] : [162, 116];
  return {
    id: `arm${side}Pivot`, type: 'group', origin: pivot,
    note: 'Swings from the shoulder; the ellipse inside moves to each pose\'s place.',
    children: [
      ell(`arm${side}`, 0, 0, 11, 15, radial(-4, -6, 22, [[0, '$arm'], [0.6, '$arm'], [1, '$armShade']]),
        { x, y, rotation }),
    ],
  };
}

function eye(side) {
  const cx = side === 'L' ? 76 : 124;
  return [
    {
      id: `eye${side}`, type: 'group', origin: [cx, 98],
      note: 'Open eye. Poses and reactions scale or fade this group.',
      children: [{
        id: `blink${side}`, type: 'group', origin: [cx, 98], note: 'The blink layer squeezes this.',
        children: [{
          id: `pupil${side}`, type: 'group', origin: [cx, 98], note: 'Follows the pointer (a third of the eye\'s radius).',
          children: [
            ell(`eyeBall${side}`, cx, 98, 9, 11, radial(cx - 3, 94, 14, [[0, '#3A3560'], [1, '$ink']])),
            ell(`glint${side}`, cx + 3.5, 93.5, 3.6, 3.6, '$glint'),
            ell(`glintSmall${side}`, cx - 3, 103.2, 1.5, 1.5, '#FFFFFFCC'),
          ],
        }],
      }],
    },
    pathNode(`happyEye${side}`, `M${cx - 10} 102 Q${cx} 88 ${cx + 10} 102`, { origin: [cx, 97], fill: null, stroke: stroke('$ink', 5.5), opacity: 0 }),
    pathNode(`sleepEye${side}`, `M${cx - 10} 100 Q${cx} 108 ${cx + 10} 100`, { origin: [cx, 102], fill: null, stroke: stroke('$ink', 5), opacity: 0 }),
    {
      id: `halfEye${side}`, type: 'group', origin: [cx, 110], opacity: 0,
      note: 'Feeding: the lower half of the eye under a soft lid (PalFeeding.halfEye).',
      children: [
        pathNode(`halfEyeBall${side}`, `M${cx - 9.3} 100 Q${cx} 90.5 ${cx + 9.3} 100 A9.3 10 0 0 1 ${cx - 9.3} 100 Z`, { fill: '$ink' }),
        ell(`halfGlint${side}`, cx + 2.8, 99.6, 2.4, 2.4, '$glint'),
        ell(`halfGlintSmall${side}`, cx - 3, 105, 1.2, 1.2, '#FFFFFFCC'),
        pathNode(`lid${side}`, `M${cx - 8.6} 98.4 Q${cx} 90.9 ${cx + 8.6} 98.4`, { fill: null, stroke: stroke('$ink', 2) }),
      ],
    },
  ];
}

const nodes = [{
  id: 'stage', type: 'group', x: STAGE.x, y: STAGE.y,
  note: 'The classic 200 × 200 box. Everything inside uses Pal.swift coordinates.',
  children: [
    {
      id: 'question', type: 'group', origin: [160, 40], opacity: 0, note: 'Curious: the "?" bubble behind Pal.',
      children: [
        ell('questionBubble', 160, 40, 15, 15, '$bubble', { shadow: { color: '#2B27451F', blur: 6, y: 2 } }),
        pathNode('questionHook', 'M155.2 34.5 C155.2 28.6 164.8 28.6 164.8 34.5 C164.8 38.6 160 38.8 160 43', { fill: null, stroke: stroke('$accent', 3.4) }),
        ell('questionDot', 160, 48.6, 2.2, 2.2, '$accent'),
      ],
    },
    ell('shadow', 100, 188, 50, 7, '$shadow', { origin: [100, 188] }),
    {
      id: 'pal', type: 'group', origin: [100, 182], note: 'Lift (y) and lean (rotation) about the feet. Pressing it boops.',
      children: [
        ell('footL', 80, 179, 14, 8, '$foot'),
        ell('footR', 120, 179, 14, 8, '$foot'),
        {
          id: 'body', type: 'group', origin: [100, 182], note: 'Squash and stretch about the feet.',
          children: [
            arm('L'),
            arm('R'),
            pathNode('torso', BODY, { fill: radial(75, 70, 150, [[0, '$light'], [0.42, '$body'], [1, '$shade']]) }),
            ell('shine', 80, 60, 22, 11, '$shine', { origin: [80, 60], rotation: -12 }),
            pathNode('diaper', DIAPER, { fill: { type: 'linear', x1: 100, y1: 140, x2: 100, y2: 174, stops: [{ offset: 0, color: '$diaper' }, { offset: 1, color: '$diaperShade' }] } }),
            pathNode('diaperLine', DIAPER_LINE, { fill: null, stroke: stroke('$diaperLine', 2) }),
            { id: 'tabL', type: 'rect', cx: 51, cy: 142.5, width: 14, height: 9, radius: 4, origin: [51, 142], rotation: 14, fill: '$tab' },
            { id: 'tabR', type: 'rect', cx: 149, cy: 142.5, width: 14, height: 9, radius: 4, origin: [149, 142], rotation: -14, fill: '$tab' },
            {
              id: 'curl', type: 'group', origin: [100, 34], note: 'Sways, and trails every move of the body (a lagging spring).',
              children: [pathNode('curlStroke', CURL, { fill: null, stroke: stroke('$curl', 5) })],
            },
            {
              id: 'face', type: 'group', origin: [100, 108], note: 'Eyes, cheeks and mouth; drifts toward the pointer.',
              children: [
                ell('cheekL', 60, 116, 12, 7.5, '$cheek', { origin: [60, 116] }),
                ell('cheekR', 140, 116, 12, 7.5, '$cheek', { origin: [140, 116] }),
                ...eye('L'),
                ...eye('R'),
                pathNode('smile', 'M92 118 Q100 125 108 118', { origin: [100, 121], fill: null, stroke: stroke('$ink', 4) }),
                pathNode('mouthOpen', 'M88 115 Q100 134 112 115 Z', { origin: [100, 118], fill: '$ink', opacity: 0 }),
                ell('tongue', 100, 123, 5.5, 3, '$tongue', { clip: 'mouthOpen', opacity: 0 }),
                ell('lips', 100, 123, 8.6, 9.4, '$tongue', { opacity: 0 }),
                ell('mouthO', 100, 121, 4, 3.5, '$ink', { opacity: 0, note: 'Round mouth: curious, sleepy, feeding, yawns, surprise.' }),
                ell('mouthInner', 100, 125, 4.2, 2.4, '$tongue', { opacity: 0, clip: 'mouthO' }),
                pathNode('milk', DROP, { x: 110.5, y: 126, scaleX: 0.85, scaleY: 0.85, origin: [0, 0], fill: '$milk', stroke: { color: '$milkEdge', width: 1.1 }, opacity: 0 }),
              ],
            },
          ],
        },
      ],
    },
    pathNode('peeDrop', DROP, {
      x: 150, y: 150, origin: [0, 0], scaleX: 0.01, scaleY: 0.01, opacity: 0,
      fill: radial(-1.5, -3, 9, [[0, '$peeLight'], [1, '$pee']]), note: 'pee: the droplet that pops out.',
    }),
    pathNode('z1', Z, { x: 146, y: 62, origin: [0, 0], opacity: 0, fill: null, stroke: stroke('$accent', 3) }),
    pathNode('z2', Z, { x: 155, y: 42, origin: [0, 0], opacity: 0, fill: null, stroke: stroke('$accent', 2.6) }),
    ...[[36, 40, '$left'], [166, 34, '$right'], [178, 92, '$pee'], [22, 96, '$poo']].map(([x, y, fill], i) =>
      pathNode(`spark${i + 1}`, SPARKLE, { x, y, origin: [0, 0], opacity: 0, fill })),
    {
      id: 'burst', type: 'emitter', x: 100, y: 28,
      particle: { type: 'path', d: SPARKLE, fill: '$left' },
      colors: ['$left', '$right', '$pee', '$poo', '$tongue'],
      rate: 0, max: 128, life: [0.5, 0.85], speed: [110, 200], angle: [215, 325], spawnX: [-75, 75], spawnY: [-10, 10],
      gravity: [0, 200], spin: [-200, 200], scaleOverLife: [1, 0.35], opacityOverLife: [1, 0],
    },
    {
      id: 'hearts', type: 'emitter', x: 100, y: 36,
      particle: { type: 'path', d: HEART, fill: '$tongue' },
      colors: ['$tongue', '$left', '#FF6F96'],
      rate: 0, max: 12, life: [1.0, 1.5], speed: [30, 60], angle: [245, 295], spawnX: [-34, 34],
      gravity: [0, -30], spin: [-20, 20], scaleOverLife: [0.6, 1.15], opacityOverLife: [1, 0],
    },
  ],
}];

// ── clips ───────────────────────────────────────────────────────────────────────────────────────
const armTracks = (side, [x, y, r]) => ({ [`arm${side}.x`]: x, [`arm${side}.y`]: y, [`arm${side}.rotation`]: r });
const happyFace = { 'eyeL.opacity': 0, 'eyeR.opacity': 0, 'eyeL.scaleY': 0.2, 'eyeR.scaleY': 0.2, 'happyEyeL.opacity': 1, 'happyEyeR.opacity': 1, 'smile.opacity': 0, 'mouthOpen.opacity': 1, 'tongue.opacity': 1 };
const sleepFace = { 'eyeL.opacity': 0, 'eyeR.opacity': 0, 'eyeL.scaleY': 0.15, 'eyeR.scaleY': 0.15, 'sleepEyeL.opacity': 1, 'sleepEyeR.opacity': 1, 'smile.opacity': 0 };
const both = (prop, keys) => ({ [`${prop.replace('#', 'L')}`]: keys, [`${prop.replace('#', 'R')}`]: keys });
const scaleBoth = (prefix, keys) => ({ [`${prefix}L.scaleX`]: keys, [`${prefix}L.scaleY`]: keys, [`${prefix}R.scaleX`]: keys, [`${prefix}R.scaleY`]: keys });

const clips = {};

// idle — calm breathing; the body rises, the face and arms follow a beat later.
clips.idle = {
  duration: 3.8, loop: 'loop',
  note: 'Inhale ~42% of the cycle; face and arms peak later than the body. The first frame is the rest pose.',
  tracks: {
    'pal.y': [k(0, 0), k(1.6, -3), k(3.8, 0)],
    'body.scaleY': [k(0, 1), k(1.5, 1.025), k(3.8, 1)],
    'body.scaleX': [k(0, 1), k(1.5, 0.988), k(3.8, 1)],
    'face.y': [k(0, 0), k(1.7, -1.2), k(3.8, 0)],
    'armLPivot.rotation': [k(0, 0), k(1.75, -4), k(3.8, 0)],
    'armRPivot.rotation': [k(0, 0), k(1.85, 4), k(3.8, 0)],
  },
};

// wave — the right arm up beside the head, waving from the shoulder; the forearm (the ellipse) lags.
clips.wave = {
  duration: 2.6, loop: 'loop',
  note: 'Waves from the shoulder, held out beside the head (the classic pivot hid the arm behind the head); the arm\'s own angle trails the pivot by ~0.1 s (overlap).',
  tracks: {
    ...armTracks('R', ARM.waveR),
    'armRPivot.rotation': [k(0, 6), k(0.5, -16), k(1.0, 2), k(1.5, -16), k(2.05, 6), k(2.6, 6)],
    'armR.rotation': [k(0, 36), k(0.6, 16), k(1.1, 40), k(1.6, 16), k(2.15, 34), k(2.6, 36)],
    'pal.rotation': [k(0, 0.5), k(0.6, 2.5), k(1.3, 1.5), k(1.9, 2.5), k(2.6, 0.5)],
    'pal.y': [k(0, 0), k(1.3, -2), k(2.6, 0)],
    'body.scaleY': [k(0, 1), k(1.2, 1.02), k(2.6, 1)],
    'smile.scaleX': 1.15,
    'smile.scaleY': 1.2,
    'armLPivot.rotation': [k(0, 0), k(1.3, -3), k(2.6, 0)],
  },
};

// sleepy — slow breathing, closed eyes, a small round mouth, two drifting z's.
const zPoints = [[0, 0], [0.2, 0.25], [0.85, 1], [1, 0]];
const zOpacity = [[0, 0], [0.2, 1], [0.85, 0], [1, 0]];
const zTrack = (id, base, phase) => {
  const s = (pts) => cyclicTrack(4.5, 4.5, phase, pts);
  const scale = s(zPoints.map(([u, v]) => [u, (0.6 + 0.5 * v) * base]));
  return {
    [`${id}.x`]: s(zPoints.map(([u, v]) => [u, 146 + 18 * v])),
    [`${id}.y`]: s(zPoints.map(([u, v]) => [u, 64 - 40 * v])),
    [`${id}.scaleX`]: scale,
    [`${id}.scaleY`]: scale,
    [`${id}.opacity`]: s(zOpacity),
  };
};
clips.sleepy = {
  duration: 4.5, loop: 'loop',
  note: 'z\'s rise and fade, then return while invisible (no jump). Blink is off in this pose.',
  tracks: {
    ...sleepFace,
    'mouthO.opacity': 0.85,
    'mouthO.cy': 121,
    'mouthO.rx': [k(0, 4), k(2, 4.4), k(4.5, 4)],
    'mouthO.ry': [k(0, 3.5), k(2, 4.3), k(4.5, 3.5)],
    'pal.y': [k(0, 0), k(2, -2.5), k(4.5, 0)],
    'pal.rotation': [k(0, 2), k(2.2, 3.2), k(4.5, 2)],
    'body.scaleX': [k(0, 1), k(2, 1.03), k(4.5, 1)],
    'body.scaleY': [k(0, 1), k(2, 0.98), k(4.5, 1)],
    'face.y': [k(0, 2), k(2.2, 3), k(4.5, 2)],
    ...armTracks('L', ARM.droopL),
    ...armTracks('R', ARM.droopR),
    ...zTrack('z1', 1.1, 0),
    ...zTrack('z2', 0.75, 0.5),
  },
};

// happy — a hop and a little rebound, arms out, flapping a beat behind.
clips.happy = {
  duration: 2.4, loop: 'loop',
  note: 'Squash before the hop (anticipation), stretch up, squash on landing, settle with outBack.',
  tracks: {
    ...happyFace,
    ...armTracks('L', ARM.happyL),
    ...armTracks('R', ARM.happyR),
    'pal.y': [k(0, 0), k(0.29, 1.5, 'inQuad'), k(0.7, -20, 'outQuad'), k(1.08, 0, 'inQuad'), k(1.36, -5, 'outQuad'), k(1.6, 0, 'inQuad'), k(2.4, 0)],
    'body.scaleY': [k(0, 1), k(0.29, 0.92, 'inQuad'), k(0.5, 1.06, 'outQuad'), k(0.9, 1.02), k(1.08, 0.93, 'inQuad'), k(1.3, 1.03, 'outBack'), k(1.6, 0.97, 'inQuad'), k(1.85, 1, 'outBack'), k(2.4, 1)],
    'body.scaleX': [k(0, 1), k(0.29, 1.08, 'inQuad'), k(0.5, 0.95, 'outQuad'), k(0.9, 0.99), k(1.08, 1.07, 'inQuad'), k(1.3, 0.98, 'outBack'), k(1.6, 1.03, 'inQuad'), k(1.85, 1, 'outBack'), k(2.4, 1)],
    'armLPivot.rotation': [k(0, 0), k(0.29, 8), k(0.72, -14, 'outQuad'), k(1.1, 6), k(1.4, -6), k(1.64, 4), k(2.4, 0)],
    'armRPivot.rotation': [k(0, 0), k(0.29, -8), k(0.76, 14, 'outQuad'), k(1.14, -6), k(1.44, 6), k(1.68, -4), k(2.4, 0)],
    'cheekL.scaleX': 1.1, 'cheekL.scaleY': 1.1, 'cheekR.scaleX': 1.1, 'cheekR.scaleY': 1.1,
  },
};

// curious — head tilt with overshoot, the right eye bigger, a small "o", the "?" bobbing behind.
clips.curious = {
  duration: 4.2, loop: 'loop',
  note: 'Tilt with anticipation and an outBack arrival, hold, tilt back. The face slides with the tilt.',
  tracks: {
    'pal.rotation': [k(0, -1), k(0.22, -2.4, 'inQuad'), k(1.0, 6, 'outBack'), k(2.1, 5), k(3.2, -4.5), k(4.2, -1)],
    'face.x': [k(0, -0.5), k(1.05, 3, 'outBack'), k(2.1, 2.5), k(3.25, -2.2), k(4.2, -0.5)],
    'pal.y': [k(0, 0), k(2.1, -2), k(4.2, 0)],
    'eyeR.scaleX': [k(0, 1.18), k(1.1, 1.24, 'outBack'), k(4.2, 1.18)],
    'eyeR.scaleY': [k(0, 1.18), k(1.1, 1.24, 'outBack'), k(4.2, 1.18)],
    'eyeL.scaleX': 0.94,
    'eyeL.scaleY': [k(0, 0.86), k(1.1, 0.8), k(4.2, 0.86)],
    'pupilL.y': -1.5, 'pupilR.y': -1.5, 'pupilL.x': 1, 'pupilR.x': 1,
    'smile.opacity': 0,
    'mouthO.opacity': 1, 'mouthO.cx': 102, 'mouthO.cy': 120,
    'mouthO.rx': [k(0, 5), k(1.0, 4.4), k(4.2, 5)],
    'mouthO.ry': [k(0, 4.5), k(1.0, 5.2), k(4.2, 4.5)],
    'question.opacity': 1,
    'question.y': [k(0, 0), k(2.1, -6), k(4.2, 0)],
    'question.rotation': [k(0, -6), k(2.1, 6), k(4.2, -6)],
  },
};

// celebrate — three hops with arms up, the four classic sparkles twinkling around.
const hop = (o) => ({
  y: [k(o, 0), k(o + 0.12, 2, 'inQuad'), k(o + 0.5, -14, 'outQuad'), k(o + 0.86, 0, 'inQuad'), k(o + 1.0, 1.5, 'outQuad'), k(o + 1.2, 0, 'outBack')],
  sy: [k(o, 1), k(o + 0.12, 0.92, 'inQuad'), k(o + 0.3, 1.07, 'outQuad'), k(o + 0.5, 1.02), k(o + 0.86, 0.93, 'inQuad'), k(o + 1.05, 1.02, 'outBack'), k(o + 1.25, 1)],
  sx: [k(o, 1), k(o + 0.12, 1.07, 'inQuad'), k(o + 0.3, 0.94, 'outQuad'), k(o + 0.5, 0.99), k(o + 1.0 - 0.14, 1.07, 'inQuad'), k(o + 1.05, 0.98, 'outBack'), k(o + 1.25, 1)],
  aL: [k(o, 0), k(o + 0.12, 3), k(o + 0.54, -6, 'outQuad'), k(o + 0.9, 3), k(o + 1.25, 0)],
  aR: [k(o, 0), k(o + 0.12, -3), k(o + 0.58, 6, 'outQuad'), k(o + 0.94, -3), k(o + 1.29, 0)],
});
const hops = [0, 1.6, 3.2].map(hop);
const cat = (key) => [...hops.flatMap((h) => h[key]), k(4.8, key === 'sy' || key === 'sx' ? 1 : 0)];
const sparkTracks = {};
// Pal.swift drawSparkles: p over a 2.4 s cycle, scale 0.2 + p, opacity up by 0.3 then down, rising 10.
// Here the twinkle uses 80% of the cycle and returns, invisible, over the last 20%.
[[36, 40, 0], [166, 34, 0.33], [178, 92, 0.66], [22, 96, 0.5]].forEach(([, y, phase], i) => {
  const id = `spark${i + 1}`;
  const t = (pts) => cyclicTrack(4.8, 2.4, phase, pts);
  const scale = t([[0, 0.2], [0.8, 1.2], [1, 0.2]]);
  sparkTracks[`${id}.scaleX`] = scale;
  sparkTracks[`${id}.scaleY`] = scale;
  sparkTracks[`${id}.y`] = t([[0, y], [0.8, y - 10], [1, y]]);
  sparkTracks[`${id}.opacity`] = t([[0, 0], [0.24, 1], [0.8, 0], [1, 0]]);
  sparkTracks[`${id}.rotation`] = t([[0, 0], [0.8, 45], [1, 0]]);
});
clips.celebrate = {
  duration: 4.8, loop: 'loop',
  note: 'Three 1.6 s hops (anticipation, stretch, squash, outBack settle); sparkles on a 2.4 s cycle like the classic.',
  tracks: {
    ...happyFace,
    ...armTracks('L', ARM.upL),
    ...armTracks('R', ARM.upR),
    'pal.y': cat('y'), 'body.scaleY': cat('sy'), 'body.scaleX': cat('sx'),
    'armLPivot.rotation': cat('aL'), 'armRPivot.rotation': cat('aR'),
    'cheekL.scaleX': 1.12, 'cheekL.scaleY': 1.12, 'cheekR.scaleX': 1.12, 'cheekR.scaleY': 1.12,
    ...sparkTracks,
  },
};

// feeding — PalFeeding: about one suck a second, a swallow after every third, a milk drop, a slow
// blink; half-open soft eyes; gentle rocking.
const BEAT = 1.05;
function feedFrame(t) {
  const r = ((t / (BEAT * 4)) % 1) * 4;
  const p = r - Math.floor(r);
  let suck, swallow = 0;
  if (r < 3) suck = keysAt(p, [[0, 0], [0.1, 0], [0.42, 1], [0.6, 1], [0.92, 0], [1, 0]]);
  else {
    suck = keysAt(p, [[0, 0], [0.25, 0.7], [0.75, 0.7], [1, 0]]);
    swallow = keysAt(p, [[0, 0], [0.3, 1], [0.7, 0.2], [1, 0]]);
  }
  const b = (1 - Math.cos((2 * Math.PI * t) / 4.2)) / 2; // breath, two per loop
  return { suck, swallow, b };
}
const FEED = BEAT * 8; // 8.4 s: two suck-suck-suck-swallow rounds
const fs_ = (f, d = 3) => sampled(FEED, BEAT / 6, (t) => f(feedFrame(t)), d);
clips.feeding = {
  duration: FEED, loop: 'loop',
  note: 'Sampled from PalFeeding.frame at 1/6 beat. Rocking is an oscillator so the loop has no seam.',
  tracks: {
    'eyeL.opacity': 0, 'eyeR.opacity': 0, 'eyeL.scaleY': 0.4, 'eyeR.scaleY': 0.4, 'halfEyeL.opacity': 1, 'halfEyeR.opacity': 1, 'smile.opacity': 0,
    'mouthO.opacity': 1,
    'mouthO.rx': fs_(({ suck }) => 7.4 - 3.4 * suck),
    'mouthO.ry': fs_(({ suck }) => 8.2 - 3.2 * suck),
    'mouthInner.opacity': fs_(({ suck }) => Math.max(0, 1 - suck / 0.85)),
    'mouthInner.cy': fs_(({ suck }) => 123 - suck + (8.2 - 3.2 * suck) * 0.38),
    'mouthInner.rx': fs_(({ suck }) => (7.4 - 3.4 * suck) * 0.6),
    'mouthInner.ry': fs_(({ suck }) => (8.2 - 3.2 * suck) * 0.32),
    'mouthO.cy': fs_(({ suck }) => 123 - suck),
    'lips.rx': 7.4,
    'lips.ry': 8,
    'lips.cy': fs_(({ suck }) => 123 - suck),
    'lips.opacity': fs_(({ suck }) => (suck > 0.25 ? 0.7 * suck : 0.7 * 0.25 * (suck / 0.25))),
    'cheekL.cx': fs_(({ suck }) => 60 - 2.2 * suck), 'cheekR.cx': fs_(({ suck }) => 140 + 2.2 * suck),
    'cheekL.cy': fs_(({ suck }) => 116 + 1.2 * suck), 'cheekR.cy': fs_(({ suck }) => 116 + 1.2 * suck),
    'cheekL.rx': fs_(({ suck }) => 12 * (1 + 0.3 * suck)), 'cheekR.rx': fs_(({ suck }) => 12 * (1 + 0.3 * suck)),
    'cheekL.ry': fs_(({ suck }) => 7.5 * (1 + 0.28 * suck)), 'cheekR.ry': fs_(({ suck }) => 7.5 * (1 + 0.28 * suck)),
    'pal.y': fs_(({ b, suck, swallow }) => -2 * b + 3.4 * suck + 3.5 * swallow),
    'body.scaleX': fs_(({ b, suck, swallow }) => 1 + 0.012 * b + 0.008 * suck + 0.016 * swallow, 4),
    'body.scaleY': fs_(({ b, suck, swallow }) => 1 - 0.01 * b - 0.012 * suck - 0.022 * swallow, 4),
    // A drop after the second swallow (q 0.47–0.78 of the loop), sliding down the chin.
    'milk.opacity': [k(0, 0), k(FEED * 0.47, 0), k(FEED * 0.52, 1), k(FEED * 0.68, 1), k(FEED * 0.78, 0), k(FEED, 0)],
    'milk.y': [k(0, 126), k(FEED * 0.47, 126), k(FEED * 0.78, 135, 'linear'), k(FEED * 0.84, 126), k(FEED, 126)],
    // A slow content blink, out of step with the swallow.
    ...both('halfEye#.scaleY', [k(0, 1), k(5.55, 1), k(5.85, 0.22, 'inOutSine'), k(6.0, 0.22), k(6.35, 1, 'outSine'), k(FEED, 1)]),
  },
  osc: { 'pal.rotation': { wave: 'sine', amp: 2.2, freq: 1 / 4.2 } },
};

// ── reactions (one-shots on the `react` layer; each ends with `reacted`) ───────────────────────
const end = (d) => [{ t: r3(d - 0.02), name: 'reacted' }];
/** Drop keys that land under two frames after the one before (L202): a trailing hold key. */
const tidy = (keys) => keys.filter((key, i) => i === 0 || key.t - keys[i - 1].t >= 0.034);
const eyesTo = (look, tOn, tOff, d) => {
  // Two moves, not a crossfade: the open eyes squeeze shut by tOn, then `look` pops in (outBack);
  // at tOff it goes and the open eyes reopen like the end of a blink.
  return {
    ...both('eye#.scaleY', tidy([k(0, 1), k(tOn, 0.15, 'inQuad'), k(tOff + 0.02, 0.15), k(tOff + 0.16, 1, 'outSine'), k(d, 1)])),
    ...both('eye#.opacity', [k(0, 1), k(tOn, 1), k(tOn + 0.08, 0), k(tOff, 0), k(tOff + 0.08, 1), k(d, 1)]),
    ...both(`${look}#.opacity`, [k(0, 0), k(tOn, 0), k(tOn + 0.08, 1), k(tOff, 1), k(tOff + 0.08, 0), k(d, 0)]),
    ...both(`${look}#.scaleY`, [k(0, 0.4), k(tOn, 0.4), k(tOn + 0.18, 1, 'outBack'), k(tOff, 1), k(tOff + 0.08, 0.5), k(d, 0.5)]),
  };
};
const mouth = (id, tOn, tOff, d) => ({
  'smile.opacity': [k(0, 1), k(tOn, 0), k(tOff, 0), k(tOff + 0.12, 1), k(d, 1)],
  [`${id}.opacity`]: [k(0, 0), k(tOn, 1), k(tOff, 1), k(tOff + 0.12, 0), k(d, 0)],
});

clips.boop = {
  duration: 0.9, loop: 'once', events: end(0.9),
  note: 'A tap: squash on the press, stretch with overshoot, a decaying wobble, giggle eyes.',
  tracks: {
    'body.scaleY': [k(0, 1), k(0.08, 0.82, 'outQuad'), k(0.24, 1.1, 'outBack'), k(0.4, 0.96), k(0.56, 1.02), k(0.9, 1)],
    'body.scaleX': [k(0, 1), k(0.08, 1.2, 'outQuad'), k(0.24, 0.93, 'outBack'), k(0.4, 1.03), k(0.56, 0.99), k(0.9, 1)],
    'body.rotation': [k(0, 0), k(0.1, 0), k(0.26, 6, 'outQuad'), k(0.42, -4.5), k(0.58, 2.5), k(0.74, -1), k(0.9, 0)],
    'pal.y': [k(0, 0), k(0.08, 2), k(0.3, -6, 'outQuad'), k(0.48, 0, 'inQuad'), k(0.9, 0)],
    ...eyesTo('happyEye', 0.1, 0.72, 0.9),
    ...mouth('mouthOpen', 0.06, 0.72, 0.9),
    'tongue.opacity': [k(0, 0), k(0.06, 1), k(0.72, 1), k(0.84, 0), k(0.9, 0)],
    ...scaleBoth('cheek', [k(0, 1), k(0.2, 1.2, 'outBack'), k(0.7, 1.12), k(0.9, 1)]),
  },
  osc: { 'face.y': { wave: 'sine', amp: 1.2, freq: 9 }, 'mouthOpen.scaleY': { wave: 'sine', amp: 0.12, freq: 9, phase: 0.25 } },
  oscEnvelope: { in: 0.1, out: 0.3 },
};

clips.yay = {
  duration: 1.9, loop: 'once', events: end(1.9),
  note: 'Anticipation squat, a big hop with both arms up, sparkle burst on the way up, squash, settle.',
  tracks: {
    'pal.y': [k(0, 0), k(0.14, 5, 'inQuad'), k(0.46, -24, 'outQuad'), k(0.78, 0, 'inQuad'), k(0.9, 3, 'outQuad'), k(1.1, 0, 'outBack'), k(1.9, 0)],
    'body.scaleY': [k(0, 1), k(0.14, 0.84, 'inQuad'), k(0.3, 1.12, 'outQuad'), k(0.6, 1.02), k(0.78, 0.88, 'inQuad'), k(0.98, 1.04, 'outBack'), k(1.2, 1), k(1.9, 1)],
    'body.scaleX': [k(0, 1), k(0.14, 1.15, 'inQuad'), k(0.3, 0.92, 'outQuad'), k(0.6, 0.99), k(0.78, 1.12, 'inQuad'), k(0.98, 0.97, 'outBack'), k(1.2, 1), k(1.9, 1)],
    'armL.x': [k(0, 29), k(0.14, 31), k(0.42, 30, 'outBack'), k(1.45, 30), k(1.85, 29)],
    'armL.y': [k(0, 124), k(0.14, 128), k(0.42, 80, 'outBack'), k(1.45, 84), k(1.85, 124)],
    'armL.rotation': [k(0, 28), k(0.14, 34), k(0.42, -30, 'outBack'), k(1.45, -24), k(1.85, 28)],
    'armR.x': [k(0, 171), k(0.14, 169), k(0.42, 170, 'outBack'), k(1.45, 170), k(1.85, 171)],
    'armR.y': [k(0, 124), k(0.14, 128), k(0.42, 80, 'outBack'), k(1.45, 84), k(1.85, 124)],
    'armR.rotation': [k(0, -28), k(0.14, -34), k(0.42, 30, 'outBack'), k(1.45, 24), k(1.85, -28)],
    'armLPivot.rotation': [k(0, 0), k(0.42, 0), k(0.6, -10), k(0.8, 6), k(1.0, -6), k(1.2, 3), k(1.45, 0)],
    'armRPivot.rotation': [k(0, 0), k(0.46, 0), k(0.64, 10), k(0.84, -6), k(1.04, 6), k(1.24, -3), k(1.49, 0)],
    ...eyesTo('happyEye', 0.1, 1.55, 1.9),
    ...mouth('mouthOpen', 0.1, 1.55, 1.9),
    'tongue.opacity': [k(0, 0), k(0.1, 1), k(1.55, 1), k(1.67, 0), k(1.9, 0)],
    'mouthOpen.scaleX': [k(0, 1), k(0.3, 1.2, 'outBack'), k(1.4, 1.15), k(1.7, 1)],
    'mouthOpen.scaleY': [k(0, 1), k(0.3, 1.3, 'outBack'), k(1.4, 1.2), k(1.7, 1)],
    ...scaleBoth('cheek', [k(0, 1), k(0.3, 1.18, 'outBack'), k(1.5, 1.12), k(1.9, 1)]),
    'burst.rate': [k(0, 0), k(0.34, 0), k(0.38, 140), k(0.56, 140), k(0.6, 0), k(1.9, 0)],
  },
};

clips.pee = {
  duration: 1.4, loop: 'once', events: end(1.4),
  note: 'A startled jolt, eyes pop wide, a quick double blink, and a droplet springs out and falls.',
  tracks: {
    'pal.y': [k(0, 0), k(0.07, -5, 'outQuad'), k(0.22, 0, 'inQuad'), k(1.4, 0)],
    'body.scaleY': [k(0, 1), k(0.07, 1.06, 'outQuad'), k(0.22, 0.95, 'inQuad'), k(0.38, 1.01, 'outBack'), k(1.4, 1)],
    'body.scaleX': [k(0, 1), k(0.07, 0.95, 'outQuad'), k(0.22, 1.05, 'inQuad'), k(0.38, 0.99, 'outBack'), k(1.4, 1)],
    ...scaleBoth('eye', [k(0, 1), k(0.08, 1.24, 'outBack'), k(0.95, 1.18), k(1.3, 1)]),
    ...both('blink#.scaleY', [k(0, 1), k(0.2, 1), k(0.27, 0.1, 'inQuad'), k(0.31, 0.1), k(0.42, 1, 'outSine'), k(0.5, 1), k(0.57, 0.1, 'inQuad'), k(0.61, 0.1), k(0.72, 1, 'outSine'), k(1.4, 1)]),
    ...mouth('mouthO', 0.08, 1.05, 1.4),
    'mouthO.rx': 3.6, 'mouthO.ry': 4.2, 'mouthO.cy': 121,
    'peeDrop.scaleX': [k(0, 0.01), k(0.16, 0.01), k(0.32, 1.7, 'outBack'), k(0.48, 1.5), k(1.2, 1.35), k(1.4, 1.35)],
    'peeDrop.scaleY': [k(0, 0.01), k(0.16, 0.01), k(0.32, 1.7, 'outBack'), k(0.48, 1.5), k(1.2, 1.35), k(1.4, 1.35)],
    'peeDrop.x': [k(0, 150), k(0.16, 150), k(0.34, 158, 'outQuad'), k(1.15, 176, 'linear'), k(1.4, 178)],
    'peeDrop.y': [k(0, 150), k(0.16, 150), k(0.34, 138, 'outQuad'), k(0.6, 132, 'outQuad'), k(1.15, 176, 'inQuad'), k(1.4, 178)],
    'peeDrop.rotation': [k(0, 0), k(0.34, 12), k(1.15, 40), k(1.4, 40)],
    'peeDrop.opacity': [k(0, 0), k(0.16, 0), k(0.24, 1), k(0.95, 1), k(1.2, 0), k(1.4, 0)],
  },
};

clips.poo = {
  duration: 1.6, loop: 'once', events: end(1.6),
  note: 'Comic surprise: a startled "O", then eyes wide and cheeks puffed while it strains (a shudder), then relief.',
  tracks: {
    'pal.y': [k(0, 0), k(0.1, 2, 'inQuad'), k(0.3, -9, 'outQuad'), k(0.5, 0, 'inQuad'), k(1.6, 0)],
    'body.scaleY': [k(0, 1), k(0.1, 0.9, 'inQuad'), k(0.3, 1.1, 'outBack'), k(0.55, 0.96), k(1.15, 0.95), k(1.35, 1.03, 'outBack'), k(1.6, 1)],
    'body.scaleX': [k(0, 1), k(0.1, 1.1, 'inQuad'), k(0.3, 0.93, 'outBack'), k(0.55, 1.05), k(1.15, 1.06), k(1.35, 0.98, 'outBack'), k(1.6, 1)],
    'pal.rotation': [k(0, 0), k(0.5, 0), k(0.58, 1.5), k(0.66, -1.5), k(0.74, 1.5), k(0.82, -1.5), k(0.9, 1.2), k(0.98, -1), k(1.06, 0.6), k(1.14, 0)],
    ...scaleBoth('eye', [k(0, 1), k(0.1, 0.85, 'inQuad'), k(0.3, 1.32, 'outBack'), k(1.15, 1.28), k(1.45, 1, 'outBack')]),
    ...both('cheek#.scaleX', [k(0, 1), k(0.3, 1.05), k(0.55, 1.5, 'outBack'), k(1.15, 1.46), k(1.4, 1, 'outBack')]),
    ...both('cheek#.scaleY', [k(0, 1), k(0.3, 1.05), k(0.55, 1.42, 'outBack'), k(1.15, 1.4), k(1.4, 1, 'outBack')]),
    ...both('cheek#.fill', [k(0, '#FFAEB8'), k(0.55, '#FF93AA'), k(1.15, '#FF93AA'), k(1.45, '#FFAEB8')]),
    ...mouth('mouthO', 0.1, 1.2, 1.6),
    'mouthO.rx': [k(0, 4), k(0.3, 6.2, 'outBack'), k(0.5, 3.2), k(1.6, 3.2)],
    'mouthO.ry': [k(0, 3.5), k(0.3, 7.8, 'outBack'), k(0.5, 2.4), k(1.6, 2.4)],
    'mouthO.cy': [k(0, 121), k(0.3, 123), k(0.5, 121.5), k(1.6, 121.5)],
  },
};

clips.feed = {
  duration: 1.8, loop: 'once', events: end(1.8),
  note: 'Contented: eyes close happily, a bigger smile, rosy cheeks, a sway, hearts rising.',
  tracks: {
    ...eyesTo('happyEye', 0.12, 1.5, 1.8),
    'smile.scaleX': [k(0, 1), k(0.25, 1.28, 'outBack'), k(1.4, 1.22), k(1.7, 1)],
    'smile.scaleY': [k(0, 1), k(0.25, 1.55, 'outBack'), k(1.4, 1.45), k(1.7, 1)],
    ...scaleBoth('cheek', [k(0, 1), k(0.25, 1.16, 'outBack'), k(1.4, 1.12), k(1.8, 1)]),
    ...both('cheek#.fill', [k(0, '#FFAEB8'), k(0.3, '#FF9DB0'), k(1.4, '#FF9DB0'), k(1.75, '#FFAEB8')]),
    'pal.rotation': [k(0, 0), k(0.35, 3), k(0.8, -3), k(1.25, 2), k(1.7, 0)],
    'pal.y': [k(0, 0), k(0.15, -3, 'outQuad'), k(0.4, 0, 'inQuad'), k(1.8, 0)],
    'body.scaleY': [k(0, 1), k(0.15, 1.04, 'outQuad'), k(0.4, 0.98), k(0.62, 1, 'outBack'), k(1.8, 1)],
    'body.scaleX': [k(0, 1), k(0.15, 0.97, 'outQuad'), k(0.4, 1.02), k(0.62, 1, 'outBack'), k(1.8, 1)],
    'hearts.rate': [k(0, 0), k(0.15, 0), k(0.2, 6), k(1.0, 6), k(1.05, 0), k(1.8, 0)],
  },
};

clips.sleep = {
  duration: 2.6, loop: 'once', events: end(2.6),
  note: 'A yawn (stretch up, mouth wide, eyes squeezed), then the eyes stay closed and the head droops.',
  tracks: {
    'body.scaleY': [k(0, 1), k(0.25, 0.96, 'inQuad'), k(0.95, 1.07, 'outCubic'), k(1.4, 0.99), k(2.0, 0.98), k(2.6, 1)],
    'body.scaleX': [k(0, 1), k(0.25, 1.03, 'inQuad'), k(0.95, 0.95, 'outCubic'), k(1.4, 1.01), k(2.0, 1.02), k(2.6, 1)],
    'armLPivot.rotation': [k(0, 0), k(0.3, 4), k(0.95, -14, 'outCubic'), k(1.45, 0), k(2.6, 0)],
    'armRPivot.rotation': [k(0, 0), k(0.3, -4), k(0.95, 14, 'outCubic'), k(1.45, 0), k(2.6, 0)],
    ...both('eye#.scaleY', [k(0, 1), k(0.3, 1), k(0.4, 0.12, 'inQuad')]),
    ...both('eye#.opacity', [k(0, 1), k(0.4, 1), k(0.46, 0)]),
    ...both('sleepEye#.opacity', [k(0, 0), k(0.4, 0), k(0.46, 1)]),
    'smile.opacity': [k(0, 1), k(0.2, 0)],
    'mouthO.opacity': [k(0, 0), k(0.2, 1), k(2.6, 1)],
    'mouthO.rx': [k(0, 3.5), k(0.95, 7, 'outCubic'), k(1.35, 4, 'inOutSine'), k(2.6, 4)],
    'mouthO.ry': [k(0, 3), k(0.95, 12, 'outCubic'), k(1.35, 3.5, 'inOutSine'), k(2.6, 3.5)],
    'mouthO.cy': [k(0, 121), k(0.95, 126, 'outCubic'), k(1.35, 121), k(2.6, 121)],
    'face.y': [k(0, 0), k(0.95, -2), k(1.6, 3), k(2.6, 3)],
    'pal.rotation': [k(0, 0), k(1.3, 0), k(2.0, 3), k(2.6, 3)],
  },
};

clips.wake = {
  duration: 2.0, loop: 'once', events: end(2.0),
  note: 'A big stretch: crouch, reach up tall with a tremble, eyes pop open, a small yawn, a happy bounce.',
  tracks: {
    'pal.y': [k(0, 0), k(0.2, 2, 'inQuad'), k(0.7, -3, 'outCubic'), k(1.25, 0), k(1.42, -4, 'outQuad'), k(1.6, 0, 'inQuad'), k(2.0, 0)],
    'body.scaleY': [k(0, 1), k(0.2, 0.92, 'inQuad'), k(0.7, 1.11, 'outCubic'), k(1.1, 1.09), k(1.3, 0.97), k(1.5, 1.02, 'outBack'), k(2.0, 1)],
    'body.scaleX': [k(0, 1), k(0.2, 1.06, 'inQuad'), k(0.7, 0.92, 'outCubic'), k(1.1, 0.93), k(1.3, 1.03), k(1.5, 0.99, 'outBack'), k(2.0, 1)],
    'pal.rotation': [k(0, 0), k(0.72, 0), k(0.8, 1.2), k(0.88, -1.2), k(0.96, 1), k(1.04, -0.8), k(1.12, 0)],
    'armL.x': [k(0, 29), k(0.2, 30), k(0.62, 30, 'outBack'), k(1.12, 30), k(1.5, 29)],
    'armL.y': [k(0, 124), k(0.2, 126), k(0.62, 80, 'outBack'), k(1.12, 82), k(1.5, 124)],
    'armL.rotation': [k(0, 28), k(0.2, 32), k(0.62, -30, 'outBack'), k(1.12, -26), k(1.5, 28)],
    'armR.x': [k(0, 171), k(0.2, 170), k(0.62, 170, 'outBack'), k(1.12, 170), k(1.5, 171)],
    'armR.y': [k(0, 124), k(0.2, 126), k(0.62, 80, 'outBack'), k(1.12, 82), k(1.5, 124)],
    'armR.rotation': [k(0, -28), k(0.2, -32), k(0.62, 30, 'outBack'), k(1.12, 26), k(1.5, -28)],
    ...both('eye#.opacity', [k(0, 0), k(0.95, 0), k(1.0, 1)]),
    ...both('sleepEye#.opacity', [k(0, 1), k(0.95, 1), k(1.0, 0)]),
    ...both('eye#.scaleY', [k(0, 0.12), k(0.98, 0.12), k(1.15, 1.16, 'outBack'), k(1.45, 1, 'outSine')]),
    ...both('eye#.scaleX', [k(0, 1), k(1.0, 1), k(1.15, 1.08, 'outBack'), k(1.45, 1, 'outSine')]),
    ...mouth('mouthO', 0.2, 1.0, 2.0),
    'mouthO.rx': [k(0, 3.5), k(0.7, 5.5, 'outCubic'), k(1.0, 4)],
    'mouthO.ry': [k(0, 3), k(0.7, 7, 'outCubic'), k(1.0, 3.5)],
    'mouthO.cy': [k(0, 121), k(0.7, 123), k(1.0, 121)],
  },
};

clips.blink = {
  duration: 0.22, loop: 'once',
  note: 'Close 0.07 s inQuad, hold 0.04 s, open 0.11 s outSine (§3.2).',
  tracks: both('blink#.scaleY', [k(0, 1), k(0.07, 0.12, 'inQuad'), k(0.11, 0.12), k(0.22, 1, 'outSine')]),
};

clips.ambient = {
  duration: 6, loop: 'loop',
  note: 'Always on, additive: the curl sways 7° every 6 s (Pal.swift), whatever the pose.',
  osc: { 'curl.rotation': { wave: 'sine', amp: 7, freq: 1 / 6 } },
};

// ── machine ─────────────────────────────────────────────────────────────────────────────────────
const POSES = ['idle', 'wave', 'sleepy', 'happy', 'curious', 'celebrate', 'feeding'];
const REACTIONS = ['boop', 'yay', 'pee', 'poo', 'feed', 'sleep', 'wake'];
const notOther = POSES.filter((p) => p !== 'idle').map((p) => `pose != "${p}"`).join(' && ');

const machine = {
  inputs: {
    pose: { type: 'string', default: 'idle', maxLength: 16, note: 'idle | wave | sleepy | happy | curious | celebrate | feeding (anything else is idle)' },
    covered: { type: 'bool', default: false, note: 'Something covers Pal: the host may pause; Pal stops blinking.' },
    boop: { type: 'trigger', note: 'tap: squash, wobble, giggle (pressing Pal fires it too)' },
    yay: { type: 'trigger', note: 'big celebrate burst with sparkles' },
    pee: { type: 'trigger', note: 'startled blink and a droplet' },
    poo: { type: 'trigger', note: 'comic surprise, cheeks puff' },
    feed: { type: 'trigger', note: 'contented smile, hearts' },
    sleep: { type: 'trigger', note: 'yawn into closed eyes' },
    wake: { type: 'trigger', note: 'a big stretch, eyes pop open' },
  },
  layers: [
    {
      name: 'pose', initial: 'idle',
      states: Object.fromEntries(POSES.map((p) => [p, { clip: p }])),
      transitions: POSES.map((p) => ({
        from: '*', to: p, when: p === 'idle' ? notOther : `pose == "${p}"`, duration: 0.4,
      })),
    },
    {
      name: 'ambient', mode: 'add', initial: 'on',
      states: { on: { clip: 'ambient' } }, transitions: [],
    },
    {
      name: 'react', initial: 'none',
      states: { none: {}, ...Object.fromEntries(REACTIONS.map((r) => [r, { clip: r }])) },
      transitions: [
        ...REACTIONS.map((r) => ({ from: '*', to: r, when: r, duration: 0.08 })),
        ...REACTIONS.map((r) => ({ from: r, to: 'none', onDone: true, duration: r === 'sleep' ? 0.5 : 0.35 })),
      ],
    },
    {
      name: 'blink', initial: 'open',
      states: { open: {}, blink: { clip: 'blink' } },
      transitions: [
        { from: 'open', to: 'blink', after: [2.4, 5.2], when: '!is("pose", "sleepy") && !covered', duration: 0.05 },
        { from: 'blink', to: 'open', onDone: true, duration: 0.05 },
      ],
    },
  ],
  listeners: [{ on: 'pointerdown', target: 'pal', do: [{ fire: 'boop' }] }],
};

// ── bindings: gaze, follow-through, the reactive shadow ─────────────────────────────────────────
const awake = 'clamp(1 - mix("pose", "sleepy"), 0, 1)';
const bindings = [
  ...['L', 'R'].flatMap((s) => [
    { target: `pupil${s}.x`, expr: `lookX("pupil${s}", 3, 90)`, mode: 'add', spring: { smooth: 0.06 } },
    { target: `pupil${s}.y`, expr: `lookY("pupil${s}", 3, 90)`, mode: 'add', spring: { smooth: 0.06 } },
  ]),
  { target: 'face.x', expr: 'lookX("face", 4, 140)', mode: 'add', weight: awake, spring: { smooth: 0.16 } },
  { target: 'face.y', expr: 'lookY("face", 3, 140)', mode: 'add', weight: awake, spring: { smooth: 0.16 } },
  { target: 'body.rotation', expr: 'lookX("pal", 3, 260)', mode: 'add', weight: awake, spring: { smooth: 0.3 }, clamp: [-3, 3] },
  {
    target: 'curl.rotation',
    expr: 'prop("body.rotation") + prop("pal.rotation") + prop("pal.y") * 0.9 + (prop("body.scaleY") - 1) * 90',
    mode: 'add', spring: { stiffness: 90, damping: 6 }, output: 'lag', gain: 1.1, clamp: [-40, 40],
  },
  { target: 'armLPivot.rotation', expr: 'prop("pal.y")', mode: 'add', spring: { stiffness: 110, damping: 9 }, output: 'lag', gain: -0.8, clamp: [-30, 30] },
  { target: 'armRPivot.rotation', expr: 'prop("pal.y")', mode: 'add', spring: { stiffness: 110, damping: 9 }, output: 'lag', gain: 0.8, clamp: [-30, 30] },
  { target: 'shadow.scaleX', expr: 'clamp(1 + prop("pal.y") / 70, 0.55, 1.1)', mode: 'mul' },
  { target: 'shadow.scaleY', expr: 'clamp(1 + prop("pal.y") / 70, 0.55, 1.1)', mode: 'mul' },
  { target: 'shadow.opacity', expr: 'clamp(1 + prop("pal.y") / 50, 0.4, 1)', mode: 'mul' },
];

const doc = {
  wisp: '0.1',
  name: 'pal',
  description:
    'Pal, the PeePooPal mascot (the classic SwiftUI Pal redrawn in Wisp; transparent artboard, sits on app cards). ' +
    'Host contract: string input `pose` = idle | wave | sleepy | happy | curious | celebrate | feeding (default idle; any other value is idle). ' +
    'Triggers, each a one-shot over the pose that returns to it: `boop` (tap), `yay` (celebration burst), `pee`, `poo`, `feed`, `sleep` (yawn), `wake` (stretch). ' +
    'Bool `covered` (optional): stops the blink while something covers Pal. ' +
    'Forward touches: the eyes and face follow the pointer, and pressing Pal fires `boop`. ' +
    'Emits `reacted` (no data) when a one-shot reaction finishes. Blinks every 2.4–5.2 s except while sleepy. ' +
    'The first frame of idle is the rest pose, for Reduce Motion. The classic 200×200 box sits at (16, 26) in the 232×232 artboard.',
  artboard: { width: 232, height: 232 },
  palette,
  nodes,
  clips,
  machine,
  bindings,
};

fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + '\n');
console.log(`wrote ${path.relative(process.cwd(), OUT)}`);
