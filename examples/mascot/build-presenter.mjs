// Kibo, the presenter: a talking, gesturing Kibo that a video editor or an app drives like a puppet.
//
//   node examples/mascot/build-presenter.mjs
//
// writes mascot-presenter.wisp.json and its sim scripts. The artwork is Kibo's own node tree from
// mascot-component.mjs (same shapes, palette and proportions), placed at the document root on a
// transparent 480x480 artboard. Only the motion is new: talk, nine gestures, look and four moods.
// build.mjs and the three existing mascot documents are untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMascotComponent } from './mascot-component.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Artboard placement: Kibo's local floor is y = +104; scale 1.3 leaves room above for jumps,
// raised paws and the thought bubble, and to the sides for pointing.
const STAGE = { x: 240, y: 316, scale: 1.3 };

const k = (t, v, ease) => (ease ? { t, v, ease } : { t, v });

// Mouth forms. Every one is M + 4 cubics + Z with the same topology: upper lip left->right corner,
// right corner -> bottom centre, bottom centre -> left corner, a degenerate closing cubic. That keeps
// every blend and every viseme crossfade symmetric (no lopsided in-betweens).
const MOUTH = {
  // a thin closed smile, the same read as Kibo's resting mouth
  closed: 'M -13 10 C -7 17, 7 17, 13 10 C 12.4 12.6, 7 16.2, 0 16.2 C -7 16.2, -12.4 12.6, -13 10 C -13 10, -13 10, -13 10 Z',
  ah: 'M -16 9 C -8 11.5, 8 11.5, 16 9 C 16 20, 10 30, 0 30 C -10 30, -16 20, -16 9 C -16 9, -16 9, -16 9 Z',
  ee: 'M -19 9 C -10 12.5, 10 12.5, 19 9 C 17 15.5, 10 21, 0 21 C -10 21, -17 15.5, -19 9 C -19 9, -19 9, -19 9 Z',
  oh: 'M -10 8 C -6 4.5, 6 4.5, 10 8 C 13.5 15, 9 27, 0 27 C -9 27, -13.5 15, -10 8 C -10 8, -10 8, -10 8 Z',
  eh: 'M -14 10 C -7 12.5, 7 12.5, 14 10 C 14 17, 9 23.5, 0 23.5 C -9 23.5, -14 17, -14 10 C -14 10, -14 10, -14 10 Z',
  // gesture mouths (override talk for the length of the gesture)
  grin: 'M -19 7 C -9 10, 9 10, 19 7 C 20 20, 13 30, 0 30 C -13 30, -20 20, -19 7 C -19 7, -19 7, -19 7 Z',
  gasp: 'M -9 9 C -5 4, 5 4, 9 9 C 12 16, 9 26, 0 26 C -9 26, -12 16, -9 9 C -9 9, -9 9, -9 9 Z',
};
const TONGUE = { closed: 25, ah: 29, ee: 24, oh: 27, eh: 26.5, grin: 28, gasp: 26 };

// ── artwork ──────────────────────────────────────────────────────────────────────────────────
function pointRays(side) {
  const s = side === 'L' ? -1 : 1;
  const [ox, oy] = [62 * s, 22]; // shoulder pivot
  const base = side === 'L' ? 119 : 61; // direction shoulder -> paw at rest, degrees (y down)
  const ray = (i, off, r1, r2, color, width) => {
    const a = ((base + off) * Math.PI) / 180;
    const p = (r) => `${(ox + r * Math.cos(a)).toFixed(1)} ${(oy + r * Math.sin(a)).toFixed(1)}`;
    return { id: `pointRay${side}${i}`, type: 'path', d: `M ${p(r1)} L ${p(r2)}`, stroke: { color, width, cap: 'round' } };
  };
  const tip = [ox + 60 * Math.cos((base * Math.PI) / 180), oy + 60 * Math.sin((base * Math.PI) / 180)];
  return {
    id: `pointRays${side}`,
    type: 'group',
    origin: [+tip[0].toFixed(1), +tip[1].toFixed(1)],
    opacity: 0,
    children: [
      ray(1, -30, 58, 68, '#FF7650', 4.5),
      ray(2, 0, 62, 76, '#FFD166', 5.5),
      ray(3, 30, 58, 68, '#FF7650', 4.5),
    ],
  };
}

function presenterNodes() {
  const comp = buildMascotComponent();
  // Props the presenter never uses (the sulk cloud, sleep Zs and the click star burst) are left out.
  const drop = new Set(['sulkCloud', 'zzz', 'pokeStars']);
  const nodes = comp.nodes.filter((n) => !drop.has(n.id));
  const walk = (list, fn) => list.forEach((n) => { fn(n); if (n.children) walk(n.children, fn); });
  walk(nodes, (n) => {
    if (n.id === 'mouthPath') n.d = MOUTH.closed;
    // Pointing cue: three short rays just past each paw, children of the arm so they aim with it.
    // Invisible at rest; the point gestures pop them in on the jab so a point reads at 160 px.
    if (n.id === 'armL' || n.id === 'armR') n.children.push(pointRays(n.id === 'armL' ? 'L' : 'R'));
    // Confetti stays inside the artboard: a presenter sits in a corner, where an edge would cut it.
    // It also spawns above the ears, so it never bursts out of Kibo's forehead.
    if (n.id === 'confetti') Object.assign(n, { y: -156, speed: [60, 125], angle: [210, 330], spawnX: [-90, 90], gravity: [0, 260], max: 60 });
  });
  return [
    {
      id: 'presenter',
      type: 'group',
      x: STAGE.x,
      y: STAGE.y,
      scaleX: STAGE.scale,
      scaleY: STAGE.scale,
      children: nodes,
    },
  ];
}

// ── clips ────────────────────────────────────────────────────────────────────────────────────
function clips() {
  const c = {};

  // Living hold: two uneven breaths, a weight shift, tail wag (Kibo's own ambient, slightly faster).
  c.breathe = {
    duration: 4.2,
    loop: 'loop',
    tracks: {
      'bodyGroup.scaleY': [k(0, 1), k(0.88, 1.04, 'inOutSine'), k(2.1, 1, 'inOutSine'), k(2.98, 1.036, 'inOutSine'), k(4.2, 1, 'inOutSine')],
      'bodyGroup.scaleX': [k(0, 1), k(0.88, 0.98, 'inOutSine'), k(2.1, 1, 'inOutSine'), k(2.98, 0.982, 'inOutSine'), k(4.2, 1, 'inOutSine')],
      'faceGroup.y': [k(0, 0), k(0.98, -2.2, 'inOutSine'), k(2.1, 0, 'inOutSine'), k(3.08, -2, 'inOutSine'), k(4.2, 0, 'inOutSine')],
      'bodyGroup.rotation': [k(0, 0), k(1.05, 1.8, 'inOutSine'), k(2.1, 0, 'inOutSine'), k(3.15, -1.8, 'inOutSine'), k(4.2, 0, 'inOutSine')],
      'armL.rotation': [k(0, 0), k(0.98, -4, 'inOutSine'), k(2.1, 0, 'inOutSine'), k(3.08, -4, 'inOutSine'), k(4.2, 0, 'inOutSine')],
      'armR.rotation': [k(0, 0), k(0.98, 4, 'inOutSine'), k(2.1, 0, 'inOutSine'), k(3.08, 4, 'inOutSine'), k(4.2, 0, 'inOutSine')],
    },
    osc: { 'tailGroup.rotation': { wave: 'sine', amp: 7, freq: 0.55, phase: 0.1 } },
  };

  // ── moods (override, looping; neutral drives nothing) ──
  c.moodDelighted = {
    duration: 2.4,
    loop: 'loop',
    tracks: {
      'kiboRig.scaleY': 1.03,
      'kiboRig.scaleX': 0.985,
      'earL.rotation': [k(0, 10), k(1.2, 14, 'inOutSine'), k(2.4, 10, 'inOutSine')],
      'earR.rotation': [k(0, -10), k(1.2, -14, 'inOutSine'), k(2.4, -10, 'inOutSine')],
      'browL.y': -6,
      'browR.y': -6,
      'browL.rotation': -6,
      'browR.rotation': 6,
      'blushL.opacity': 1,
      'blushR.opacity': 1,
      'blushL.scale': 1.18,
      'blushR.scale': 1.18,
      // smiling eyes: the cheeks push the lower lids up
      'lidLowerL.y': 18,
      'lidLowerR.y': 18,
      'eyeL.scaleY': 0.95,
      'eyeR.scaleY': 0.95,
      'mouthGroup.scaleX': 1.28,
      'mouthGroup.scaleY': 1.2,
      'haloGlow.opacity': 0.22,
    },
    osc: {
      // a happy little bounce and sway, on top of the breath
      'kiboRig.y': { wave: 'sine', amp: 1.8, freq: 1.6, phase: 0.25 },
      'kiboRig.rotation': { wave: 'sine', amp: 2.2, freq: 0.8 },
      'tailGroup.rotation': { wave: 'sine', amp: 9, freq: 1.6 },
    },
  };
  c.moodCurious = {
    duration: 2.6,
    loop: 'loop',
    tracks: {
      'kiboRig.rotation': [k(0, 6.5), k(1.3, 8, 'inOutSine'), k(2.6, 6.5, 'inOutSine')],
      'kiboRig.scaleY': 0.99,
      'earL.rotation': [k(0, -20), k(1.3, -16, 'inOutSine'), k(2.6, -20, 'inOutSine')],
      'earR.rotation': -4,
      'eyeL.scaleX': 1.06,
      'eyeL.scaleY': 1.08,
      'eyeR.scaleX': 1.06,
      'eyeR.scaleY': 1.08,
      'pupilL.scale': 1.14,
      'pupilR.scale': 1.14,
      'browL.y': -1,
      'browL.rotation': 5,
      'browR.y': -9,
      'browR.rotation': -9,
      'mouthGroup.scaleX': 0.72,
      'mouthGroup.scaleY': 1.08,
    },
  };
  c.moodSheepish = {
    duration: 2.4,
    loop: 'loop',
    tracks: {
      'kiboRig.scaleY': 0.955,
      'kiboRig.scaleX': 1.04,
      'kiboRig.y': 2,
      'earL.rotation': [k(0, -34), k(1.2, -38, 'inOutSine'), k(2.4, -34, 'inOutSine')],
      'earR.rotation': [k(0, 34), k(1.2, 38, 'inOutSine'), k(2.4, 34, 'inOutSine')],
      'armL.rotation': -14,
      'armR.rotation': 14,
      'tailGroup.rotation': 18,
      'browL.y': 1,
      'browL.rotation': -15,
      'browR.y': 1,
      'browR.rotation': 15,
      'blushL.opacity': 1,
      'blushR.opacity': 1,
      'blushL.scale': 1.15,
      'blushR.scale': 1.15,
      'lidUpperL.y': -35,
      'lidUpperR.y': -35,
      'irisL.y': 2.5,
      'irisR.y': 2.5,
      'mouthGroup.scaleX': 0.82,
      'mouthGroup.rotation': -7,
    },
    osc: {
      // a bashful sway from side to side
      'kiboRig.rotation': { wave: 'sine', amp: 2.6, freq: 0.45 },
    },
  };

  // ── mouth forms for the viseme blends (constant clips) ──
  for (const name of ['closed', ...VISEMES]) {
    c[`mouth_${name}`] = {
      duration: 1,
      loop: 'loop',
      tracks: { 'mouthPath.d': MOUTH[name], 'mouthTongue.cy': TONGUE[name] },
    };
  }

  // ── gestures (add layer: every value is an offset from the talking pose) ──
  // the pointing rays pop in on the fling, pulse with the jab, and shrink away before the arm comes home
  const rayPop = (side, t0, t1) => ({
    [`pointRays${side}.opacity`]: [k(0, 0), k(t0, 0), k(t0 + 0.08, 1, 'outQuad'), k(t1, 1), k(t1 + 0.14, 0, 'inQuad')],
    [`pointRays${side}.scale`]: [k(0, 0), k(t0, -0.6), k(t0 + 0.12, 0.18, 'outBack'), k(t0 + 0.22, -0.12, 'inOutSine'), k(t0 + 0.3, 0.12, 'outBack'), k(t0 + 0.42, 0, 'inOutSine'), k(t1, 0), k(t1 + 0.14, -0.5, 'inQuad')],
  });
  const pointSide = (side) => {
    const s = side === 'L' ? 1 : -1; // L = screen left (Kibo's armL), rotations mirror
    const arm = side === 'L' ? 'armL' : 'armR';
    const other = side === 'L' ? 'armR' : 'armL';
    return {
      duration: 1.5,
      loop: 'once',
      tracks: {
        // wind up across the body, fling out past the target, jab twice, hold, come home
        [`${arm}.rotation`]: [k(0, 0), k(0.1, -14 * s, 'inOutSine'), k(0.28, 80 * s, 'outBack'), k(0.4, 64 * s, 'inOutSine'), k(0.52, 74 * s, 'inOutSine'), k(0.64, 66 * s, 'inOutSine'), k(1.12, 68 * s, 'inOutSine'), k(1.5, 0, 'inOutSine')],
        // reach is budgeted so the fling stays 4+ px inside the frame in every mood (sheepish is wider,
        // curious leans): the gestures sim pins it with bounds checks
        [`${arm}.scale`]: [k(0, 0), k(0.1, -0.04), k(0.28, 0.17, 'outBack'), k(0.4, 0.1, 'inOutSine'), k(0.52, 0.15, 'inOutSine'), k(0.64, 0.12), k(1.12, 0.12), k(1.5, 0, 'inOutSine')],
        [`${arm}.x`]: [k(0, 0), k(0.28, -6 * s, 'outBack'), k(1.12, -5 * s), k(1.5, 0, 'inOutSine')],
        ...rayPop(side, 0.24, 1.1),
        [`${other}.rotation`]: [k(0, 0), k(0.28, 8 * s, 'outQuad'), k(1.12, 8 * s), k(1.5, 0, 'inOutSine')],
        'pokeRig.rotation': [k(0, 0), k(0.1, 3 * s, 'inOutSine'), k(0.28, -8 * s, 'outBack'), k(0.6, -6 * s, 'inOutSine'), k(1.12, -6 * s), k(1.5, 0, 'inOutSine')],
        'pokeRig.x': [k(0, 0), k(0.1, 3 * s), k(0.28, -3 * s, 'outBack'), k(1.12, -2 * s, 'inOutSine'), k(1.5, 0, 'inOutSine')],
        'pokeRig.scaleY': [k(0, 0), k(0.1, -0.06, 'inQuad'), k(0.28, 0.05, 'outBack'), k(0.44, 0, 'inOutSine'), k(1.5, 0)],
        'pokeRig.scaleX': [k(0, 0), k(0.1, 0.06, 'inQuad'), k(0.28, -0.04, 'outBack'), k(0.44, 0, 'inOutSine'), k(1.5, 0)],
        'irisL.x': [k(0, 0), k(0.16, -6.5 * s, 'outQuad'), k(1.15, -6.5 * s), k(1.45, 0, 'inOutSine')],
        'irisR.x': [k(0, 0), k(0.16, -6.5 * s, 'outQuad'), k(1.15, -6.5 * s), k(1.45, 0, 'inOutSine')],
        'irisL.y': [k(0, 0), k(0.16, -1.5, 'outQuad'), k(1.15, -1.5), k(1.45, 0, 'inOutSine')],
        'irisR.y': [k(0, 0), k(0.16, -1.5, 'outQuad'), k(1.15, -1.5), k(1.45, 0, 'inOutSine')],
        'faceGroup.x': [k(0, 0), k(0.22, -6 * s, 'outBack'), k(1.15, -5 * s), k(1.5, 0, 'inOutSine')],
        [`brow${side}.y`]: [k(0, 0), k(0.22, -5, 'outBack'), k(1.15, -5), k(1.5, 0, 'inOutSine')],
        [`brow${side === 'L' ? 'R' : 'L'}.y`]: [k(0, 0), k(0.22, -2), k(1.15, -2), k(1.5, 0, 'inOutSine')],
        [`ear${side}.rotation`]: [k(0, 0), k(0.3, -10 * s, 'outBack'), k(1.15, -8 * s), k(1.5, 0, 'inOutSine')],
      },
    };
  };
  c.gPointLeft = pointSide('L');
  c.gPointRight = pointSide('R');

  c.gPointUp = {
    duration: 1.5,
    loop: 'once',
    tracks: {
      // the arm sits behind the body, so "up" is up-and-out with the shoulder pushed clear of the head
      'armR.rotation': [k(0, 0), k(0.1, 14, 'inOutSine'), k(0.3, -124, 'outBack'), k(0.44, -106, 'inOutSine'), k(0.56, -118, 'inOutSine'), k(0.68, -112, 'inOutSine'), k(1.12, -112), k(1.5, 0, 'inOutSine')],
      'armR.scale': [k(0, 0), k(0.3, 0.24, 'outBack'), k(0.44, 0.16, 'inOutSine'), k(0.56, 0.22), k(0.68, 0.18), k(1.12, 0.18), k(1.5, 0, 'inOutSine')],
      'armR.x': [k(0, 0), k(0.3, 12, 'outBack'), k(1.12, 10), k(1.5, 0, 'inOutSine')],
      'armR.y': [k(0, 0), k(0.3, -8, 'outBack'), k(1.12, -7), k(1.5, 0, 'inOutSine')],
      ...rayPop('R', 0.26, 1.1),
      'armL.rotation': [k(0, 0), k(0.3, -8, 'outQuad'), k(1.12, -8), k(1.5, 0, 'inOutSine')],
      'pokeRig.y': [k(0, 0), k(0.1, 3, 'inQuad'), k(0.3, -10, 'outQuad'), k(0.46, 0, 'inQuad'), k(0.56, -2, 'outSine'), k(0.68, 0, 'inOutSine'), k(1.5, 0)],
      'pokeRig.scaleY': [k(0, 0), k(0.1, -0.08, 'inQuad'), k(0.3, 0.09, 'outBack'), k(0.46, -0.03, 'inOutSine'), k(0.62, 0.03), k(1.12, 0.03), k(1.5, 0, 'inOutSine')],
      'pokeRig.scaleX': [k(0, 0), k(0.1, 0.08, 'inQuad'), k(0.3, -0.07, 'outBack'), k(0.46, 0.02, 'inOutSine'), k(0.62, -0.02), k(1.12, -0.02), k(1.5, 0, 'inOutSine')],
      'pokeRig.rotation': [k(0, 0), k(0.3, -4, 'outBack'), k(1.12, -3), k(1.5, 0, 'inOutSine')],
      'irisL.y': [k(0, 0), k(0.16, -6.5, 'outQuad'), k(1.15, -6.5), k(1.45, 0, 'inOutSine')],
      'irisR.y': [k(0, 0), k(0.16, -6.5, 'outQuad'), k(1.15, -6.5), k(1.45, 0, 'inOutSine')],
      'irisL.x': [k(0, 0), k(0.16, 2.5), k(1.15, 2.5), k(1.45, 0, 'inOutSine')],
      'irisR.x': [k(0, 0), k(0.16, 2.5), k(1.15, 2.5), k(1.45, 0, 'inOutSine')],
      'faceGroup.y': [k(0, 0), k(0.24, -4, 'outBack'), k(1.15, -3), k(1.5, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.24, -6, 'outBack'), k(1.15, -5), k(1.5, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.24, -6, 'outBack'), k(1.15, -5), k(1.5, 0, 'inOutSine')],
      'earL.rotation': [k(0, 0), k(0.3, 10, 'outBack'), k(1.15, 8), k(1.5, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.3, -10, 'outBack'), k(1.15, -8), k(1.5, 0, 'inOutSine')],
    },
  };

  c.gWave = {
    duration: 1.7,
    loop: 'once',
    tracks: {
      'armR.rotation': [k(0, 0), k(0.1, 10, 'inOutSine'), k(0.32, -112, 'outBack'), k(0.52, -78, 'inOutSine'), k(0.72, -114, 'inOutSine'), k(0.92, -80, 'inOutSine'), k(1.12, -112, 'inOutSine'), k(1.32, -92, 'inOutSine'), k(1.7, 0, 'inOutSine')],
      'armR.scale': [k(0, 0), k(0.32, 0.12, 'outBack'), k(1.32, 0.12), k(1.7, 0, 'inOutSine')],
      'armR.x': [k(0, 0), k(0.32, 10, 'outBack'), k(1.32, 9), k(1.7, 0, 'inOutSine')],
      'armR.y': [k(0, 0), k(0.32, -5, 'outBack'), k(1.32, -4), k(1.7, 0, 'inOutSine')],
      'armL.rotation': [k(0, 0), k(0.32, 12, 'outQuad'), k(1.32, 12), k(1.7, 0, 'inOutSine')],
      'pokeRig.y': [k(0, 0), k(0.1, 3, 'inQuad'), k(0.26, -12, 'outQuad'), k(0.42, 0, 'inQuad'), k(0.5, -2.5, 'outSine'), k(0.6, 0, 'inOutSine'), k(1.7, 0)],
      'pokeRig.scaleY': [k(0, 0), k(0.1, -0.08, 'inQuad'), k(0.24, 0.07, 'outQuad'), k(0.42, -0.05, 'inQuad'), k(0.56, 0.02, 'outBack'), k(0.7, 0, 'inOutSine'), k(1.7, 0)],
      'pokeRig.scaleX': [k(0, 0), k(0.1, 0.08, 'inQuad'), k(0.24, -0.06, 'outQuad'), k(0.42, 0.05, 'inQuad'), k(0.56, -0.02, 'outBack'), k(0.7, 0, 'inOutSine'), k(1.7, 0)],
      'pokeRig.rotation': [k(0, 0), k(0.3, -6, 'outBack'), k(0.72, -4, 'inOutSine'), k(1.12, -6, 'inOutSine'), k(1.32, -5), k(1.7, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.3, -4, 'outBack'), k(1.32, -4), k(1.7, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.3, -5, 'outBack'), k(1.32, -5), k(1.7, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.32, -12, 'outBack'), k(0.72, -7, 'inOutSine'), k(1.12, -12, 'inOutSine'), k(1.7, 0, 'inOutSine')],
      'earL.rotation': [k(0, 0), k(0.32, 6, 'outBack'), k(1.32, 6), k(1.7, 0, 'inOutSine')],
      'blushL.opacity': [k(0, 0), k(0.3, 0.3), k(1.32, 0.3), k(1.7, 0)],
      'blushR.opacity': [k(0, 0), k(0.3, 0.3), k(1.32, 0.3), k(1.7, 0)],
      'waveSparkle.opacity': [k(0, 0), k(0.24, 0), k(0.36, 1, 'outQuad'), k(1.3, 1), k(1.5, 0, 'inQuad'), k(1.7, 0)],
      'waveSparkle.scale': [k(0, 0), k(0.24, -0.5), k(0.4, 0.2, 'outBack'), k(0.72, -0.12, 'inOutSine'), k(1.04, 0.16, 'inOutSine'), k(1.3, 0), k(1.5, -0.4), k(1.7, 0)],
      'waveSparkle.rotation': [k(0, 0), k(0.36, -10), k(1.04, 16, 'inOutSine'), k(1.7, 0, 'inOutSine')],
    },
  };

  c.gNod = {
    duration: 1.0,
    loop: 'once',
    tracks: {
      'faceGroup.y': [k(0, 0), k(0.1, -2.5, 'outQuad'), k(0.26, 7, 'inOutSine'), k(0.42, -1.5, 'inOutSine'), k(0.58, 5, 'inOutSine'), k(0.76, -0.5, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'bodyGroup.scaleY': [k(0, 0), k(0.1, 0.015), k(0.26, -0.04, 'inOutSine'), k(0.42, 0.012, 'inOutSine'), k(0.58, -0.03, 'inOutSine'), k(0.76, 0.005, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'bodyGroup.scaleX': [k(0, 0), k(0.26, 0.02, 'inOutSine'), k(0.42, -0.006, 'inOutSine'), k(0.58, 0.015, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'pokeRig.y': [k(0, 0), k(0.26, 2.5, 'inOutSine'), k(0.42, 0, 'inOutSine'), k(0.58, 2, 'inOutSine'), k(0.76, 0, 'inOutSine'), k(1.0, 0)],
      'lidUpperL.y': [k(0, 0), k(0.26, 14, 'inOutSine'), k(0.42, 4, 'inOutSine'), k(0.58, 12, 'inOutSine'), k(0.86, 0, 'inOutSine'), k(1.0, 0)],
      'lidUpperR.y': [k(0, 0), k(0.26, 14, 'inOutSine'), k(0.42, 4, 'inOutSine'), k(0.58, 12, 'inOutSine'), k(0.86, 0, 'inOutSine'), k(1.0, 0)],
      'irisL.y': [k(0, 0), k(0.26, 2.5, 'inOutSine'), k(0.42, 0, 'inOutSine'), k(0.58, 2, 'inOutSine'), k(0.86, 0, 'inOutSine'), k(1.0, 0)],
      'irisR.y': [k(0, 0), k(0.26, 2.5, 'inOutSine'), k(0.42, 0, 'inOutSine'), k(0.58, 2, 'inOutSine'), k(0.86, 0, 'inOutSine'), k(1.0, 0)],
      'earL.rotation': [k(0, 0), k(0.3, 8, 'inOutSine'), k(0.46, -3, 'inOutSine'), k(0.62, 6, 'inOutSine'), k(0.82, -1, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.3, -8, 'inOutSine'), k(0.46, 3, 'inOutSine'), k(0.62, -6, 'inOutSine'), k(0.82, 1, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.1, -2), k(0.26, 2, 'inOutSine'), k(0.58, 1.5), k(1.0, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.1, -2), k(0.26, 2, 'inOutSine'), k(0.58, 1.5), k(1.0, 0, 'inOutSine')],
    },
  };

  c.gShrug = {
    duration: 1.2,
    loop: 'once',
    tracks: {
      // paws up past the shoulders, palms to the sky
      'armL.rotation': [k(0, 0), k(0.12, -8, 'inOutSine'), k(0.32, 80, 'outBack'), k(0.5, 66, 'inOutSine'), k(0.68, 74, 'inOutSine'), k(0.86, 70), k(1.2, 0, 'inOutSine')],
      'armR.rotation': [k(0, 0), k(0.12, 8, 'inOutSine'), k(0.32, -80, 'outBack'), k(0.5, -66, 'inOutSine'), k(0.68, -74, 'inOutSine'), k(0.86, -70), k(1.2, 0, 'inOutSine')],
      'armL.x': [k(0, 0), k(0.32, -6, 'outBack'), k(0.86, -5), k(1.2, 0, 'inOutSine')],
      'armR.x': [k(0, 0), k(0.32, 6, 'outBack'), k(0.86, 5), k(1.2, 0, 'inOutSine')],
      'pokeRig.y': [k(0, 0), k(0.12, 3, 'inQuad'), k(0.32, -5, 'outBack'), k(0.5, -2, 'inOutSine'), k(0.86, -2), k(1.2, 0, 'inOutSine')],
      'pokeRig.scaleY': [k(0, 0), k(0.12, -0.05, 'inQuad'), k(0.32, -0.07, 'outBack'), k(0.5, -0.04, 'inOutSine'), k(0.86, -0.04), k(1.06, 0.015, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'pokeRig.scaleX': [k(0, 0), k(0.12, 0.05, 'inQuad'), k(0.32, 0.07, 'outBack'), k(0.5, 0.04, 'inOutSine'), k(0.86, 0.04), k(1.06, -0.01, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'pokeRig.rotation': [k(0, 0), k(0.32, 6, 'outBack'), k(0.86, 5), k(1.2, 0, 'inOutSine')],
      'faceGroup.y': [k(0, 0), k(0.32, 3, 'outBack'), k(0.86, 2.5), k(1.2, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.3, -7, 'outBack'), k(0.86, -6), k(1.2, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.3, -7, 'outBack'), k(0.86, -6), k(1.2, 0, 'inOutSine')],
      'browL.rotation': [k(0, 0), k(0.3, -9, 'outBack'), k(0.86, -8), k(1.2, 0, 'inOutSine')],
      'browR.rotation': [k(0, 0), k(0.3, 9, 'outBack'), k(0.86, 8), k(1.2, 0, 'inOutSine')],
      'earL.rotation': [k(0, 0), k(0.34, -16, 'outBack'), k(0.86, -13), k(1.2, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.34, 16, 'outBack'), k(0.86, 13), k(1.2, 0, 'inOutSine')],
      'irisL.x': [k(0, 0), k(0.2, 3), k(0.9, 3), k(1.2, 0, 'inOutSine')],
      'irisR.x': [k(0, 0), k(0.2, 3), k(0.9, 3), k(1.2, 0, 'inOutSine')],
      'irisL.y': [k(0, 0), k(0.2, -3), k(0.9, -3), k(1.2, 0, 'inOutSine')],
      'irisR.y': [k(0, 0), k(0.2, -3), k(0.9, -3), k(1.2, 0, 'inOutSine')],
      'mouthGroup.rotation': [k(0, 0), k(0.3, 8, 'outBack'), k(0.86, 7), k(1.2, 0, 'inOutSine')],
    },
  };

  c.gCheer = {
    duration: 1.45,
    loop: 'once',
    tracks: {
      'pokeRig.y': [k(0, 0), k(0.14, 4, 'inQuad'), k(0.44, -46, 'outQuad'), k(0.76, 0, 'inQuad'), k(0.92, -11, 'outQuad'), k(1.08, 0, 'inQuad'), k(1.45, 0)],
      'pokeRig.scaleY': [k(0, 0), k(0.14, -0.17, 'inQuad'), k(0.28, 0.15, 'outQuad'), k(0.5, 0.03, 'inOutSine'), k(0.76, -0.16, 'inQuad'), k(0.86, 0.06, 'outQuad'), k(1.08, -0.06, 'inQuad'), k(1.24, 0.02, 'outBack'), k(1.45, 0, 'inOutSine')],
      'pokeRig.scaleX': [k(0, 0), k(0.14, 0.18, 'inQuad'), k(0.28, -0.12, 'outQuad'), k(0.5, -0.03, 'inOutSine'), k(0.76, 0.17, 'inQuad'), k(0.86, -0.05, 'outQuad'), k(1.08, 0.06, 'inQuad'), k(1.24, -0.02, 'outBack'), k(1.45, 0, 'inOutSine')],
      'groundShadow.scaleX': [k(0, 0), k(0.14, 0.12, 'inQuad'), k(0.44, -0.42, 'outQuad'), k(0.76, 0.14, 'inQuad'), k(0.92, -0.12), k(1.08, 0.04), k(1.45, 0, 'inOutSine')],
      'groundShadow.opacity': [k(0, 0), k(0.44, -0.55, 'outQuad'), k(0.76, 0, 'inQuad'), k(0.92, -0.15), k(1.08, 0), k(1.45, 0)],
      // arms in a V, shoulders pushed out so the paws clear the head
      'armL.rotation': [k(0, 0), k(0.14, -10, 'inOutSine'), k(0.42, 116, 'outBack'), k(0.76, 92, 'inOutSine'), k(0.98, 110, 'outSine'), k(1.18, 100, 'inOutSine'), k(1.45, 0, 'inOutSine')],
      'armR.rotation': [k(0, 0), k(0.14, 10, 'inOutSine'), k(0.42, -116, 'outBack'), k(0.76, -92, 'inOutSine'), k(0.98, -110, 'outSine'), k(1.18, -100, 'inOutSine'), k(1.45, 0, 'inOutSine')],
      'armL.x': [k(0, 0), k(0.42, -12, 'outBack'), k(1.18, -10), k(1.45, 0, 'inOutSine')],
      'armR.x': [k(0, 0), k(0.42, 12, 'outBack'), k(1.18, 10), k(1.45, 0, 'inOutSine')],
      'armL.y': [k(0, 0), k(0.42, -6, 'outBack'), k(1.18, -5), k(1.45, 0, 'inOutSine')],
      'armR.y': [k(0, 0), k(0.42, -6, 'outBack'), k(1.18, -5), k(1.45, 0, 'inOutSine')],
      'armL.scale': [k(0, 0), k(0.42, 0.1, 'outBack'), k(1.18, 0.08), k(1.45, 0, 'inOutSine')],
      'armR.scale': [k(0, 0), k(0.42, 0.1, 'outBack'), k(1.18, 0.08), k(1.45, 0, 'inOutSine')],
      'footL.rotation': [k(0, 0), k(0.44, -16, 'outQuad'), k(0.76, 0, 'inQuad'), k(1.45, 0)],
      'footR.rotation': [k(0, 0), k(0.44, 16, 'outQuad'), k(0.76, 0, 'inQuad'), k(1.45, 0)],
      'earL.rotation': [k(0, 0), k(0.14, -6), k(0.44, 18, 'outQuad'), k(0.8, 4, 'inOutSine'), k(1.45, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.14, 6), k(0.44, -18, 'outQuad'), k(0.8, -4, 'inOutSine'), k(1.45, 0, 'inOutSine')],
      // the open eyes squeeze shut into the ^ ^ crescents (a squash, not a ghosting crossfade)
      'eyeL.scaleY': [k(0, 0), k(0.12, 0), k(0.22, -0.85, 'inQuad'), k(1.18, -0.85), k(1.3, 0, 'outQuad'), k(1.45, 0)],
      'eyeR.scaleY': [k(0, 0), k(0.12, 0), k(0.22, -0.85, 'inQuad'), k(1.18, -0.85), k(1.3, 0, 'outQuad'), k(1.45, 0)],
      'browL.y': [k(0, 0), k(0.3, -7, 'outBack'), k(1.16, -6), k(1.45, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.3, -7, 'outBack'), k(1.16, -6), k(1.45, 0, 'inOutSine')],
      'blushL.opacity': [k(0, 0), k(0.3, 0.35), k(1.16, 0.35), k(1.45, 0)],
      'blushR.opacity': [k(0, 0), k(0.3, 0.35), k(1.16, 0.35), k(1.45, 0)],
      'haloGlow.opacity': [k(0, 0), k(0.44, 0.8, 'outSine'), k(1.45, 0, 'inOutSine')],
      'confetti.rate': [k(0, 0), k(0.3, 0), k(0.36, 46, 'outQuad'), k(0.6, 14, 'inOutSine'), k(0.84, 0, 'inOutSine'), k(1.45, 0)],
    },
    osc: { 'tailGroup.rotation': { wave: 'sine', amp: 16, freq: 2.6 } },
    oscEnvelope: { in: 0.15, out: 0.35 },
  };

  c.gThink = {
    duration: 2.0,
    loop: 'once',
    tracks: {
      'armR.rotation': [k(0, 0), k(0.12, 8, 'inOutSine'), k(0.36, -74, 'outBack'), k(0.6, -62, 'inOutSine'), k(0.84, -74, 'inOutSine'), k(1.08, -62, 'inOutSine'), k(1.32, -74, 'inOutSine'), k(1.56, -66, 'inOutSine'), k(2.0, 0, 'inOutSine')],
      'pokeRig.rotation': [k(0, 0), k(0.12, -2, 'inOutSine'), k(0.4, 7, 'outBack'), k(1.0, 8.5, 'inOutSine'), k(1.56, 7, 'inOutSine'), k(2.0, 0, 'inOutSine')],
      'pokeRig.scaleY': [k(0, 0), k(0.12, -0.04, 'inQuad'), k(0.36, 0.03, 'outBack'), k(0.56, -0.02, 'inOutSine'), k(1.56, -0.02), k(2.0, 0, 'inOutSine')],
      'pokeRig.scaleX': [k(0, 0), k(0.12, 0.04, 'inQuad'), k(0.36, -0.02, 'outBack'), k(0.56, 0.02, 'inOutSine'), k(1.56, 0.02), k(2.0, 0, 'inOutSine')],
      'irisL.x': [k(0, 0), k(0.2, 6.5, 'outQuad'), k(1.6, 6.5), k(1.9, 0, 'inOutSine')],
      'irisR.x': [k(0, 0), k(0.2, 6.5, 'outQuad'), k(1.6, 6.5), k(1.9, 0, 'inOutSine')],
      'irisL.y': [k(0, 0), k(0.2, -6, 'outQuad'), k(1.6, -6), k(1.9, 0, 'inOutSine')],
      'irisR.y': [k(0, 0), k(0.2, -6, 'outQuad'), k(1.6, -6), k(1.9, 0, 'inOutSine')],
      'lidUpperL.y': [k(0, 0), k(0.3, 14, 'inOutSine'), k(1.6, 14), k(1.9, 0, 'inOutSine')],
      'lidUpperR.y': [k(0, 0), k(0.3, 11, 'inOutSine'), k(1.6, 11), k(1.9, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.3, 2, 'outBack'), k(1.6, 2), k(2.0, 0, 'inOutSine')],
      'browL.rotation': [k(0, 0), k(0.3, 9, 'outBack'), k(1.6, 9), k(2.0, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.3, -6, 'outBack'), k(1.6, -6), k(2.0, 0, 'inOutSine')],
      'browR.rotation': [k(0, 0), k(0.3, -9, 'outBack'), k(1.6, -9), k(2.0, 0, 'inOutSine')],
      'earL.rotation': [k(0, 0), k(0.36, -22, 'outBack'), k(1.0, -18, 'inOutSine'), k(1.6, -22, 'inOutSine'), k(2.0, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.36, -6, 'outBack'), k(1.6, -8), k(2.0, 0, 'inOutSine')],
      'mouthGroup.scaleX': [k(0, 0), k(0.3, -0.25, 'outBack'), k(1.6, -0.25), k(2.0, 0, 'inOutSine')],
      'mouthGroup.x': [k(0, 0), k(0.3, 4, 'outBack'), k(1.6, 4), k(2.0, 0, 'inOutSine')],
      'thinkGroup.opacity': [k(0, 0), k(0.3, 0), k(0.42, 1, 'outQuad'), k(1.6, 1), k(1.8, 0, 'inQuad'), k(2.0, 0)],
      'thinkGroup.scale': [k(0, 0), k(0.3, -0.6), k(0.52, 0.08, 'outBack'), k(0.7, 0, 'inOutSine'), k(1.6, 0), k(1.8, -0.4, 'inQuad'), k(2.0, 0)],
      'thinkGroup.y': [k(0, 0), k(0.5, 0), k(1.1, -5, 'inOutSine'), k(1.6, 0, 'inOutSine'), k(2.0, 0)],
      'thinkDot1.scale': [k(0, 0), k(0.5, 0), k(0.75, 0.3, 'inOutSine'), k(1.0, 0, 'inOutSine'), k(1.25, 0.3, 'inOutSine'), k(1.5, 0, 'inOutSine'), k(2.0, 0)],
      'thinkDot2.scale': [k(0, 0), k(0.62, 0), k(0.87, 0.25, 'inOutSine'), k(1.12, 0, 'inOutSine'), k(1.37, 0.25, 'inOutSine'), k(1.62, 0, 'inOutSine'), k(2.0, 0)],
      'thinkSpinner.stroke.trimOffset': [k(0, 0), k(0.3, 0), k(1.8, 1.5, 'linear'), k(2.0, 1.5)],
    },
  };

  c.gSurprise = {
    duration: 1.2,
    loop: 'once',
    tracks: {
      'pokeRig.y': [k(0, 0), k(0.06, 2, 'inQuad'), k(0.2, -18, 'outBack'), k(0.6, -14, 'inOutSine'), k(0.86, 0, 'inQuad'), k(0.98, -2, 'outQuad'), k(1.1, 0, 'inQuad'), k(1.2, 0)],
      'pokeRig.scaleY': [k(0, 0), k(0.06, -0.06, 'inQuad'), k(0.2, 0.17, 'outBack'), k(0.6, 0.1, 'inOutSine'), k(0.86, -0.1, 'inQuad'), k(1.0, 0.03, 'outBack'), k(1.2, 0, 'inOutSine')],
      'pokeRig.scaleX': [k(0, 0), k(0.06, 0.06, 'inQuad'), k(0.2, -0.12, 'outBack'), k(0.6, -0.08, 'inOutSine'), k(0.86, 0.1, 'inQuad'), k(1.0, -0.02, 'outBack'), k(1.2, 0, 'inOutSine')],
      'groundShadow.scaleX': [k(0, 0), k(0.2, -0.24, 'outBack'), k(0.6, -0.2), k(0.86, 0.06, 'inQuad'), k(1.2, 0, 'inOutSine')],
      'armL.rotation': [k(0, 0), k(0.2, 64, 'outBack'), k(0.6, 54, 'inOutSine'), k(0.9, 20, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'armR.rotation': [k(0, 0), k(0.2, -64, 'outBack'), k(0.6, -54, 'inOutSine'), k(0.9, -20, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'earL.rotation': [k(0, 0), k(0.2, 20, 'outBack'), k(0.6, 15, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'earR.rotation': [k(0, 0), k(0.2, -20, 'outBack'), k(0.6, -15, 'inOutSine'), k(1.2, 0, 'inOutSine')],
      'eyeL.scale': [k(0, 0), k(0.16, 0.16, 'outBack'), k(0.7, 0.13), k(1.1, 0, 'inOutSine')],
      'eyeR.scale': [k(0, 0), k(0.16, 0.16, 'outBack'), k(0.7, 0.13), k(1.1, 0, 'inOutSine')],
      'pupilL.scale': [k(0, 0), k(0.12, -0.4, 'outQuad'), k(0.7, -0.36), k(1.1, 0, 'inOutSine')],
      'pupilR.scale': [k(0, 0), k(0.12, -0.4, 'outQuad'), k(0.7, -0.36), k(1.1, 0, 'inOutSine')],
      'irisBaseL.scale': [k(0, 0), k(0.12, -0.2, 'outQuad'), k(0.7, -0.18), k(1.1, 0, 'inOutSine')],
      'irisBaseR.scale': [k(0, 0), k(0.12, -0.2, 'outQuad'), k(0.7, -0.18), k(1.1, 0, 'inOutSine')],
      'browL.y': [k(0, 0), k(0.16, -11, 'outBack'), k(0.7, -9), k(1.1, 0, 'inOutSine')],
      'browR.y': [k(0, 0), k(0.16, -11, 'outBack'), k(0.7, -9), k(1.1, 0, 'inOutSine')],
      'haloGlow.opacity': [k(0, 0), k(0.2, 0.42, 'outQuad'), k(0.7, 0.3), k(1.2, 0, 'inOutSine')],
      'surpriseMarks.opacity': [k(0, 0), k(0.1, 1, 'outQuad'), k(0.7, 1), k(0.96, 0, 'inQuad'), k(1.2, 0)],
      'surpriseMarks.scale': [k(0, 0), k(0.1, -0.3), k(0.24, 0.15, 'outBack'), k(0.44, -0.04, 'inOutSine'), k(0.7, 0), k(0.96, -0.3, 'inQuad'), k(1.2, 0)],
    },
  };

  // Gesture mouths: the gasp layer swaps the talking mouth for an O (surprise) or a grin (cheer).
  c.gaspO = {
    duration: 1.0,
    loop: 'once',
    tracks: { 'mouthPath.d': MOUTH.gasp, 'mouthTongue.cy': TONGUE.gasp },
  };
  // The cheer's ^ ^ eyes live here too, not in the additive gesture layer: an interrupting gesture
  // then swaps the eyes back in 4 frames (this layer's short exit) instead of dissolving two eye
  // drawings over the gesture layer's 0.12 s blend.
  c.gaspGrin = {
    duration: 1.3,
    loop: 'once',
    tracks: {
      'mouthPath.d': MOUTH.grin,
      'mouthTongue.cy': TONGUE.grin,
      'eyesOpen.opacity': [k(0, 1), k(0.16, 1), k(0.22, 0, 'inQuad'), k(1.18, 0), k(1.24, 1, 'outQuad'), k(1.3, 1)],
      'eyesHappy.opacity': [k(0, 0), k(0.16, 0), k(0.24, 1, 'outQuad'), k(1.16, 1), k(1.24, 0, 'inQuad'), k(1.3, 0)],
    },
  };

  // Accent: a small hop on a stressed syllable (add layer on kiboRig, over the mood's posture).
  c.accentHop = {
    duration: 0.4,
    loop: 'once',
    tracks: {
      'kiboRig.y': [k(0, 0), k(0.05, 1.5, 'inQuad'), k(0.16, -7, 'outQuad'), k(0.28, 0, 'inQuad'), k(0.34, -1, 'outSine'), k(0.4, 0, 'inOutSine')],
      'kiboRig.scaleY': [k(0, 0), k(0.05, -0.04, 'inQuad'), k(0.14, 0.04, 'outQuad'), k(0.28, -0.035, 'inQuad'), k(0.4, 0, 'outBack')],
      'kiboRig.scaleX': [k(0, 0), k(0.05, 0.04, 'inQuad'), k(0.14, -0.03, 'outQuad'), k(0.28, 0.035, 'inQuad'), k(0.4, 0, 'outBack')],
    },
  };

  // Blinks: a single and an occasional double, both through real transitions.
  const lidUp = (t0) => [k(t0, -48), k(t0 + 0.085, -2, 'inOutSine'), k(t0 + 0.125, -2), k(t0 + 0.24, -48, 'outSine')];
  const lidLow = (t0) => [k(t0, 30), k(t0 + 0.105, 20, 'inOutSine'), k(t0 + 0.24, 30, 'outSine')];
  c.blink = {
    duration: 0.24,
    loop: 'once',
    tracks: { 'lidUpperL.y': lidUp(0), 'lidUpperR.y': lidUp(0), 'lidLowerL.y': lidLow(0), 'lidLowerR.y': lidLow(0) },
  };
  c.blinkDouble = {
    duration: 0.52,
    loop: 'once',
    tracks: {
      'lidUpperL.y': [...lidUp(0), ...lidUp(0.28).slice(1)],
      'lidUpperR.y': [...lidUp(0), ...lidUp(0.28).slice(1)],
      'lidLowerL.y': [...lidLow(0), ...lidLow(0.28).slice(1)],
      'lidLowerR.y': [...lidLow(0), ...lidLow(0.28).slice(1)],
    },
  };
  return c;
}

const GESTURES = ['wave', 'pointLeft', 'pointRight', 'pointUp', 'nod', 'shrug', 'cheer', 'think', 'surprise'];
const clipOf = (g) => `g${g[0].toUpperCase()}${g.slice(1)}`;
const VISEMES = ['ah', 'ee', 'oh', 'eh'];

// ── machine ──────────────────────────────────────────────────────────────────────────────────
function machine() {
  const inputs = {
    talk: {
      type: 'number', default: 0, min: 0, max: 1, smooth: 0.045,
      note: 'Voice loudness 0..1, set every frame (e.g. 30-60 Hz RMS of the narration). 0 = mouth closed in a small smile.',
    },
    mood: {
      type: 'number', default: 0, min: 0, max: 3,
      note: '0 neutral, 1 delighted, 2 curious, 3 sheepish (rounded; changes blend over ~0.45 s)',
    },
    lookX: { type: 'number', default: 0, min: -1, max: 1, note: 'Gaze -1 (screen left) .. 1 (screen right) when no pointer is present' },
    lookY: { type: 'number', default: 0, min: -1, max: 1, note: 'Gaze -1 (up) .. 1 (down) when no pointer is present' },
    followPointer: { type: 'bool', default: true, note: 'When true and a pointer is present, eyes and head follow it instead of lookX/lookY' },
  };
  for (const g of GESTURES) inputs[g] = { type: 'trigger', note: `Play the ${g} gesture; interrupts any gesture in progress` };

  const anyOther = (g) => GESTURES.filter((x) => x !== g).join(' || ');

  // Visemes cycle on short random timers; each is a blend from the same closed smile (talk 0) to its own
  // open form (talk 1). Loudness sets how open, the current viseme sets the shape.
  const visemeStates = {};
  const visemeTransitions = [];
  VISEMES.forEach((v, i) => {
    visemeStates[v] = { blend: { input: 'talk', clips: [{ clip: 'mouth_closed', at: 0 }, { clip: `mouth_${v}`, at: 1 }] } };
    const a = VISEMES[(i + 1) % VISEMES.length];
    const b = VISEMES[(i + 2) % VISEMES.length];
    // two exits with their own random timers: whichever draws shorter wins, so the order is not a loop
    visemeTransitions.push({ from: v, to: a, after: [0.09, 0.22], duration: 0.09, ease: 'inOutSine' });
    visemeTransitions.push({ from: v, to: b, after: [0.09, 0.24], duration: 0.1, ease: 'inOutSine' });
  });

  const gestureStates = { none: {} };
  const gestureTransitions = [];
  for (const g of GESTURES) {
    gestureStates[g] = { clip: clipOf(g), onEnter: [{ emit: 'gesture', data: g }] };
    gestureTransitions.push({ from: '*', to: g, when: g, duration: 0.12, ease: 'inOutSine' });
    gestureTransitions.push({ from: g, to: 'none', onDone: true, duration: 0.22, ease: 'inOutSine' });
  }

  return {
    inputs,
    layers: [
      { name: 'ambient', initial: 'alive', states: { alive: { clip: 'breathe' } }, transitions: [] },
      {
        name: 'mood',
        initial: 'neutral',
        states: {
          neutral: {},
          delighted: { clip: 'moodDelighted' },
          curious: { clip: 'moodCurious' },
          sheepish: { clip: 'moodSheepish' },
        },
        transitions: [
          { from: '*', to: 'neutral', when: 'round(mood) == 0', duration: 0.45, ease: 'inOutSine' },
          { from: '*', to: 'delighted', when: 'round(mood) == 1', duration: 0.4, ease: 'inOutSine' },
          { from: '*', to: 'curious', when: 'round(mood) == 2', duration: 0.45, ease: 'inOutSine' },
          { from: '*', to: 'sheepish', when: 'round(mood) == 3', duration: 0.5, ease: 'inOutSine' },
        ],
      },
      { name: 'viseme', initial: 'ah', states: visemeStates, transitions: visemeTransitions },
      { name: 'gesture', mode: 'add', initial: 'none', states: gestureStates, transitions: gestureTransitions },
      {
        name: 'accent',
        mode: 'add',
        initial: 'rest',
        states: { rest: {}, hop: { clip: 'accentHop' } },
        transitions: [
          // a stressed syllable, at most every 0.8 s, and not while a gesture owns the body
          { from: 'rest', to: 'hop', when: 'talk > 0.72 && is("gesture", "none")', after: 0.8, duration: 0.05 },
          { from: 'hop', to: 'rest', onDone: true, duration: 0.08 },
        ],
      },
      {
        name: 'gasp',
        initial: 'none',
        states: { none: {}, o: { clip: 'gaspO' }, grin: { clip: 'gaspGrin' } },
        transitions: [
          { from: '*', to: 'o', when: 'surprise', duration: 0.08 },
          { from: '*', to: 'grin', when: 'cheer', duration: 0.12 },
          { from: ['o', 'grin'], to: 'none', onDone: true, duration: 0.18 },
          { from: 'o', to: 'none', when: anyOther('surprise'), duration: 0.14 },
          { from: 'grin', to: 'none', when: anyOther('cheer'), duration: 0.066 },
        ],
      },
      {
        name: 'blink',
        initial: 'open',
        states: { open: {}, blink: { clip: 'blink' }, double: { clip: 'blinkDouble' } },
        transitions: [
          // eyes are crescents during a cheer: no blink there
          { from: 'open', to: 'blink', after: [1.6, 4.4], when: '!is("gesture", "cheer")', duration: 0.055 },
          { from: 'open', to: 'double', after: [5.5, 11], when: '!is("gesture", "cheer")', duration: 0.055 },
          { from: ['blink', 'double'], to: 'open', onDone: true, duration: 0.055 },
        ],
      },
    ],
    listeners: [],
  };
}

// ── bindings ─────────────────────────────────────────────────────────────────────────────────
function bindings() {
  // Gaze yields to the gestures that aim the eyes themselves.
  const gazeW = 'clamp(1 - mix("gesture", "pointLeft") - mix("gesture", "pointRight") - mix("gesture", "pointUp") - mix("gesture", "think") - 0.5 * mix("gesture", "shrug"), 0, 1)';
  const look = (fn, node, max, fall, inp) => `followPointer && pointer.present ? ${fn}("${node}", ${max}, ${fall}) : clamp(${inp}, -1, 1) * ${max}`;
  return [
    // eyes lead
    { target: 'irisL.x', expr: look('lookX', 'eyeL', 7.5, 280, 'lookX'), weight: gazeW, spring: { smooth: 0.06 } },
    { target: 'irisL.y', expr: look('lookY', 'eyeL', 6.5, 280, 'lookY'), weight: gazeW, spring: { smooth: 0.06 } },
    { target: 'irisR.x', expr: look('lookX', 'eyeR', 7.5, 280, 'lookX'), weight: gazeW, spring: { smooth: 0.06 } },
    { target: 'irisR.y', expr: look('lookY', 'eyeR', 6.5, 280, 'lookY'), weight: gazeW, spring: { smooth: 0.06 } },
    // the head turns after them (2.5D face shift)
    { target: 'faceGroup.x', expr: look('lookX', 'faceGroup', 8, 320, 'lookX'), weight: gazeW, spring: { smooth: 0.15 } },
    { target: 'faceGroup.y', expr: look('lookY', 'faceGroup', 5, 320, 'lookY'), weight: gazeW, spring: { smooth: 0.15 } },
    // and the body leans last
    { target: 'bodyGroup.rotation', expr: `(${look('lookX', 'bodyGroup', 9, 340, 'lookX')}) * 0.6`, weight: gazeW, spring: { smooth: 0.26 }, clamp: [-7, 7] },

    // talking: the face dips and the body swells a little with each syllable; the head waggles while speaking
    { target: 'faceGroup.y', expr: '2.6 * talk', spring: { smooth: 0.06 } },
    { target: 'bodyGroup.scaleY', expr: '0.03 * talk', spring: { smooth: 0.07 } },
    { target: 'bodyGroup.scaleX', expr: '-0.014 * talk', spring: { smooth: 0.07 } },
    { target: 'bodyGroup.rotation', expr: 'talk * 3.2 * noise(time * 1.1)', spring: { smooth: 0.18 }, clamp: [-3.2, 3.2] },
    { target: 'browL.y', expr: '-2.2 * talk', spring: { smooth: 0.08 } },
    { target: 'browR.y', expr: '-2.2 * talk', spring: { smooth: 0.08 } },

    // follow-through: ears, tuft and tail trail the body, the bob and the hops
    { target: 'earL.rotation', expr: 'prop("bodyGroup.rotation")', spring: { stiffness: 105, damping: 8 }, output: 'lag', gain: 1.15 },
    { target: 'earR.rotation', expr: 'prop("bodyGroup.rotation")', spring: { stiffness: 100, damping: 7.8 }, output: 'lag', gain: 1.15 },
    { target: 'earL.rotation', expr: '-prop("faceGroup.y") * 2.2', spring: { stiffness: 120, damping: 7 }, output: 'lag', gain: 1 },
    { target: 'earR.rotation', expr: 'prop("faceGroup.y") * 2.2', spring: { stiffness: 112, damping: 7 }, output: 'lag', gain: 1 },
    { target: 'earL.rotation', expr: 'prop("pokeRig.y") * 0.45', spring: { stiffness: 90, damping: 7 }, output: 'lag', gain: 1, clamp: [-30, 30] },
    { target: 'earR.rotation', expr: '-prop("pokeRig.y") * 0.45', spring: { stiffness: 86, damping: 7 }, output: 'lag', gain: 1, clamp: [-30, 30] },
    { target: 'headTuft.rotation', expr: 'prop("bodyGroup.rotation") + prop("pokeRig.rotation") + prop("faceGroup.y") * 1.5', spring: { stiffness: 82, damping: 6.8 }, output: 'lag', gain: 1.6 },
    { target: 'tailGroup.rotation', expr: 'prop("bodyGroup.rotation") + prop("pokeRig.y") * 0.4', spring: { stiffness: 76, damping: 7 }, output: 'lag', gain: 1.2 },
  ].map((b) => ({ mode: 'add', ...b }));
}

function buildDoc() {
  return {
    wisp: '0.1',
    name: 'mascot-presenter',
    description:
      'Kibo the presenter: the Kibo mascot as a puppet a video editor or app drives while a narrator speaks. Transparent 480x480 artboard, Kibo standing on the bottom edge. ' +
      'Inputs: `talk` (number 0..1, the voice loudness, set every frame; smoothed internally; 0 = closed smile) opens the mouth through four cycling mouth shapes, bobs the body and flicks the ears; ' +
      '`mood` (number 0..3: 0 neutral, 1 delighted, 2 curious, 3 sheepish) blends brows, eyes, mouth width and posture; ' +
      '`lookX`/`lookY` (-1..1) aim the eyes and head when no pointer is present; `followPointer` (bool, default true) lets a present pointer win. ' +
      'Triggers (each a short bouncy one-shot that returns to the talking pose and is interrupted by the next): wave, pointLeft, pointRight (screen left/right), pointUp, nod, shrug, cheer, think, surprise. ' +
      'Emits `gesture` (data = gesture name) when one starts. Breathes and blinks on its own.',
    artboard: { width: 480, height: 480, background: null },
    nodes: presenterNodes(),
    clips: clips(),
    machine: machine(),
    bindings: bindings(),
  };
}

// ── sim scripts ─────────────────────────────────────────────────────────────────────────────
// A made-up voice envelope: syllables at ~4-6 Hz with uneven loudness, grouped into words and
// phrases with pauses, sampled at 30 Hz like an editor reading RMS from the narration track.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function envelope(seed, t0, t1) {
  const rnd = mulberry32(seed);
  const sylls = []; // {start, dur, peak}
  let t = t0;
  while (t < t1) {
    const words = 2 + Math.floor(rnd() * 4); // a phrase
    for (let w = 0; w < words && t < t1; w++) {
      const n = 1 + Math.floor(rnd() * 3);
      for (let s = 0; s < n && t < t1; s++) {
        const dur = 0.13 + rnd() * 0.12;
        sylls.push({ start: t, dur, peak: 0.35 + rnd() * 0.65 });
        t += dur + 0.015;
      }
      t += 0.04 + rnd() * 0.09; // between words
    }
    t += 0.28 + rnd() * 0.35; // breath between phrases
  }
  const value = (x) => {
    let v = 0;
    for (const s of sylls) {
      if (x < s.start || x > s.start + s.dur) continue;
      const u = (x - s.start) / s.dur;
      v = Math.max(v, s.peak * Math.sin(Math.PI * Math.min(1, u * 1.25)) ** 0.8);
    }
    // a little breath noise on top, as a real RMS meter shows
    return Math.min(1, v + (v > 0 ? rnd() * 0.08 : 0));
  };
  const steps = [];
  for (let i = 0; ; i++) {
    const x = t0 + i / 30;
    if (x > t1) break;
    steps.push({ at: +x.toFixed(3), set: { talk: +value(x).toFixed(2) } });
  }
  steps.push({ at: +(t1 + 1 / 30).toFixed(3), set: { talk: 0 } });
  return steps;
}

// mouth checks (artboard pixels): the closed mouth is ~34 x 8 px around (240, 329); open it is 20-30 px tall.
const mouthClosed = { bounds: { mouthPath: { within: [212, 320, 56, 18] } } };
const mouthOpen = (h) => ({ bounds: { mouthPath: { minHeight: h } } });

const sortSteps = (steps) => steps.sort((a, b) => a.at - b.at);

function simBasics() {
  // talk, look, pointer, mood; pointer absent unless stated
  const steps = [
    { at: 0.5, expect: { ...mouthClosed, drawn: ['mouthPath', 'torso', 'eyeWhiteL', 'eyeWhiteR'], states: { mood: 'neutral', gesture: 'none' } } },
    { at: 0.6, set: { talk: 1 } },
    { at: 0.9, expect: mouthOpen(15) }, // the shallowest open form (ee) is ~16 px tall at talk 1
    { at: 1.0, set: { talk: 0.4 } },
    { at: 1.3, expect: { bounds: { mouthPath: { minHeight: 11 } } } },
    { at: 1.4, set: { talk: 0 } },
    { at: 1.8, expect: mouthClosed },
    // look via inputs
    { at: 1.9, set: { lookX: 1 } },
    { at: 2.4, expect: { values: { 'irisL.x': { gt: 6 }, 'irisR.x': { gt: 6 }, 'faceGroup.x': { gt: 6 } } } },
    { at: 2.5, set: { lookX: -1, lookY: -1 } },
    { at: 3.0, expect: { values: { 'irisL.x': { lt: -6 }, 'irisL.y': { lt: -5 }, 'faceGroup.x': { lt: -6 } } } },
    // a present pointer wins over the inputs
    { at: 3.1, pointer: [470, 300] },
    { at: 3.7, expect: { values: { 'irisR.x': { gt: 5 }, 'faceGroup.x': { gt: 4 } } } },
    { at: 3.8, set: { followPointer: false } },
    { at: 4.3, expect: { values: { 'irisR.x': { lt: -5 } } } },
    { at: 4.4, set: { followPointer: true, lookX: 0, lookY: 0 }, pointer: null },
    { at: 4.9, expect: { values: { 'irisL.x': { near: 0, tol: 1 }, 'irisL.y': { near: 0, tol: 1 } } } },
    // moods
    { at: 5.0, set: { mood: 1 } },
    { at: 5.6, expect: { states: { mood: 'delighted' }, values: { 'blushL.opacity': { gt: 0.95 }, 'browL.y': { lt: -4 }, 'mouthGroup.scaleX': { gt: 1.15 } } } },
    { at: 5.7, set: { mood: 2 } },
    { at: 6.4, expect: { states: { mood: 'curious' }, values: { 'kiboRig.rotation': { gt: 5 }, 'browR.y': { lt: -7 }, 'mouthGroup.scaleX': { lt: 0.76 } } } },
    { at: 6.5, set: { mood: 3 } },
    { at: 7.2, expect: { states: { mood: 'sheepish' }, values: { 'earL.rotation': { lt: -25 }, 'earR.rotation': { gt: 25 }, 'lidUpperL.y': { gt: -38 }, 'browL.rotation': { lt: -12 } } } },
    // mood blends: halfway through the crossfade, between the two poses
    { at: 7.3, set: { mood: 0 } },
    { at: 7.52, expect: { values: { 'earL.rotation': { gt: -30, lt: -2 } } } },
    { at: 8.1, expect: { states: { mood: 'neutral' }, values: { 'earL.rotation': { near: 0, tol: 2.5 }, 'mouthGroup.scaleX': { near: 1, tol: 0.01 } } } },
    // talking in a mood keeps the mood's brows and posture
    { at: 8.2, set: { mood: 3, talk: 0.8 } },
    { at: 8.9, expect: { states: { mood: 'sheepish' }, values: { 'earR.rotation': { gt: 20 } }, ...mouthOpen(14) } },
    { at: 9.0, set: { mood: 0, talk: 0 } },
    { at: 9.6, expect: mouthClosed },
  ];
  return { seed: 3, until: 9.7, steps: sortSteps(steps) };
}

function simTalk() {
  // 7 s of made-up narration at 30 Hz, then silence
  const steps = envelope(11, 0.3, 7.3);
  const talk = steps.filter((s) => s.set).map((s) => [s.at, s.set.talk]);
  // loud syllables open the mouth: two samples in a row at >= 0.7, checked 3 frames after the second
  let opens = 0;
  for (let i = 1; i < talk.length && opens < 5; i++) {
    if (talk[i][1] >= 0.7 && talk[i - 1][1] >= 0.7 && talk[i][0] > 0.5 + opens * 1.3) {
      steps.push({ at: +(talk[i][0] + 0.05).toFixed(3), expect: mouthOpen(13) });
      opens++;
    }
  }
  // pauses close it: 0.3 s or more of silence, checked at the end of the pause
  let closes = 0;
  for (let i = 0, run = 0; i < talk.length && closes < 4; i++) {
    run = talk[i][1] === 0 ? run + 1 : 0;
    if (run === 9) { steps.push({ at: +(talk[i][0] + 0.02).toFixed(3), expect: mouthClosed }); closes++; }
  }
  // from the seeded trace: a blink mid-sentence, a stress hop, and the mouth shape changing between visemes
  steps.push({ at: 2.03, expect: { states: { blink: 'blink' }, values: { 'lidUpperL.y': { gt: -14 } } } });
  steps.push({ at: 1.25, expect: { states: { accent: 'hop' } } });
  for (const [at, v] of [[3.18, 'eh'], [3.28, 'ah'], [3.7, 'ee'], [3.8, 'oh']]) steps.push({ at, expect: { states: { viseme: v } } });
  steps.push({ at: 8.3, expect: { ...mouthClosed, states: { gesture: 'none', blink: 'open' } } });
  return { seed: 5, until: 8.4, steps: sortSteps(steps) };
}

function simGestures() {
  const steps = [];
  let t = 0.3;
  // each gesture alone: starts, reaches its extreme, returns to the talking pose
  const peaks = {
    wave: [0.32, { 'armR.rotation': { lt: -90 }, 'waveSparkle.opacity': { gt: 0.5 } }],
    pointLeft: [0.5, { 'armL.rotation': { gt: 55 }, 'irisL.x': { lt: -4 }, 'pointRaysL.opacity': { gt: 0.9 }, 'pointRaysR.opacity': { lt: 0.01 } }],
    pointRight: [0.5, { 'armR.rotation': { lt: -55 }, 'irisR.x': { gt: 4 }, 'pointRaysR.opacity': { gt: 0.9 }, 'pointRaysL.opacity': { lt: 0.01 } }],
    pointUp: [0.5, { 'armR.rotation': { lt: -95 }, 'irisL.y': { lt: -4 }, 'pointRaysR.opacity': { gt: 0.9 } }],
    nod: [0.27, { 'faceGroup.y': { gt: 5 } }],
    shrug: [0.5, { 'armL.rotation': { gt: 40 }, 'armR.rotation': { lt: -40 }, 'browL.y': { lt: -5 } }],
    cheer: [0.44, { 'pokeRig.y': { lt: -35 }, 'eyesHappy.opacity': { gt: 0.9 }, 'armL.rotation': { gt: 100 } }],
    think: [0.9, { 'thinkGroup.opacity': { gt: 0.9 }, 'irisR.y': { lt: -4 } }],
    surprise: [0.3, { 'pokeRig.scaleY': { gt: 1.08 }, 'surpriseMarks.opacity': { gt: 0.9 }, 'eyeL.scaleY': { gt: 1.1 } }],
  };
  const lengths = { wave: 1.7, pointLeft: 1.5, pointRight: 1.5, pointUp: 1.5, nod: 1.0, shrug: 1.2, cheer: 1.45, think: 2.0, surprise: 1.2 };
  for (const g of GESTURES) {
    steps.push({ at: +t.toFixed(3), fire: g });
    const [pk, vals] = peaks[g];
    const extra = g === 'surprise' ? { states: { gesture: g, gasp: 'o' } } : g === 'cheer' ? { states: { gesture: g, gasp: 'grin' } } : { states: { gesture: g } };
    steps.push({ at: +(t + 0.05).toFixed(3), expect: { ...extra, events: ['gesture'] } });
    steps.push({ at: +(t + pk).toFixed(3), expect: { values: vals } });
    t += lengths[g] + 0.35;
    steps.push({ at: +t.toFixed(3), expect: { states: { gesture: 'none', gasp: 'none' }, values: { 'pokeRig.y': { near: 0, tol: 0.5 }, 'pokeRig.rotation': { near: 0, tol: 0.5 }, 'armL.rotation': { gt: -8, lt: 8 }, 'armR.rotation': { gt: -8, lt: 8 } } } });
    t += 0.2;
  }
  // interruptions: each next gesture cuts in mid-way and the last one still comes home
  const chain = [['wave', 0.5], ['pointRight', 0.45], ['surprise', 0.35], ['pointLeft', 0.4], ['cheer', 0.5], ['nod', 0.3], ['shrug', 0.4], ['think', 0.6], ['pointUp', 0.7], ['cheer', 0.4], ['pointUp']];
  for (const [g, dt] of chain) {
    steps.push({ at: +t.toFixed(3), fire: g });
    const exp = { states: { gesture: g } };
    if (g === 'pointLeft') exp.states.gasp = 'none'; // the O mouth of surprise gives way too
    steps.push({ at: +(t + 0.05).toFixed(3), expect: exp });
    if (dt) t += dt;
  }
  // cheer cut short: the open eyes are back within ~4 frames, no double exposure
  steps.push({ at: +(t + 0.1).toFixed(3), expect: { states: { gasp: 'none' }, values: { 'eyesOpen.opacity': { gt: 0.95 }, 'eyesHappy.opacity': { lt: 0.05 } } } });
  steps.push({ at: +(t + 0.5).toFixed(3), expect: { values: { 'armR.rotation': { lt: -95 } } } });
  t += 1.9;
  steps.push({ at: +t.toFixed(3), expect: { states: { gesture: 'none' }, values: { 'armR.rotation': { gt: -8, lt: 8 } } } });
  // gestures while talking and in a mood: the mouth keeps talking through a point
  steps.push({ at: +(t + 0.1).toFixed(3), set: { mood: 1, talk: 0.9 } });
  steps.push({ at: +(t + 0.6).toFixed(3), fire: 'pointLeft' });
  steps.push({ at: +(t + 1.1).toFixed(3), expect: { states: { gesture: 'pointLeft', mood: 'delighted', gasp: 'none' }, values: { 'armL.rotation': { gt: 55 }, 'browL.y': { lt: -6 } }, ...mouthOpen(18) } });
  steps.push({ at: +(t + 1.3).toFixed(3), set: { talk: 0 } });
  t += 2.6;
  steps.push({ at: +t.toFixed(3), expect: { states: { gesture: 'none', mood: 'delighted' } } });
  // nothing leaves the transparent frame (a hard edge on an overlay), in every mood, at the widest
  // and tallest moments: the fling, the jab, the cheer apex, the think bubble, the surprise rays
  const inFrame = (ids) => ({ bounds: Object.fromEntries(ids.map((id) => [id, { within: [4, 4, 472, 472] }])) });
  const reach = [
    ['pointLeft', [0.28, 0.5], ['pointRaysL', 'armL', 'earL']],
    ['pointRight', [0.28, 0.5], ['pointRaysR', 'armR', 'earR', 'tailGroup']],
    ['pointUp', [0.3, 0.56], ['pointRaysR', 'armR', 'earR']],
    ['cheer', [0.42, 0.44], ['earL', 'earR', 'armL', 'armR']],
    ['think', [0.52, 1.0], ['thinkGroup', 'earR']],
    ['surprise', [0.2, 0.24], ['surpriseMarks', 'earL', 'earR']],
    ['wave', [0.32, 0.4], ['waveSparkle', 'armR']],
  ];
  for (const mood of [0, 1, 2, 3]) {
    t += 0.2;
    steps.push({ at: +t.toFixed(3), set: { mood, talk: 0 } });
    t += 0.6;
    for (const [g, times, ids] of reach) {
      steps.push({ at: +t.toFixed(3), fire: g });
      for (const dt of times) steps.push({ at: +(t + dt + 1 / 60).toFixed(3), expect: inFrame(ids) });
      t += lengths[g] + 0.3;
    }
  }
  return { seed: 9, until: +(t + 0.1).toFixed(3), steps: sortSteps(steps) };
}

function simDemo() {
  // ~12 s: talks through a made-up envelope while waving, pointing right, nodding and cheering
  const steps = envelope(21, 0.4, 11.0);
  steps.push({ at: 0.6, fire: 'wave' });
  steps.push({ at: 1.0, expect: { states: { gesture: 'wave' } } });
  steps.push({ at: 3.3, set: { lookX: 0.8 } });
  steps.push({ at: 3.5, fire: 'pointRight' });
  steps.push({ at: 4.0, expect: { states: { gesture: 'pointRight' }, values: { 'armR.rotation': { lt: -55 } } } });
  steps.push({ at: 5.2, set: { lookX: 0 } });
  steps.push({ at: 6.4, fire: 'nod' });
  steps.push({ at: 6.6, expect: { states: { gesture: 'nod' } } });
  steps.push({ at: 8.2, set: { mood: 1 } });
  steps.push({ at: 9.4, fire: 'cheer' });
  steps.push({ at: 9.84, expect: { states: { gesture: 'cheer', mood: 'delighted' }, values: { 'pokeRig.y': { lt: -35 } } } });
  steps.push({ at: 11.9, expect: { states: { gesture: 'none' } } });
  return { seed: 4, until: 12.0, steps: sortSteps(steps) };
}

const write = (name, obj, compact = false) => {
  const p = path.join(__dirname, name);
  const text = compact
    ? `{\n  "seed": ${obj.seed},\n  "until": ${obj.until},\n  "steps": [\n${obj.steps.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]\n}\n`
    : `${JSON.stringify(obj, null, 2)}\n`;
  fs.writeFileSync(p, text);
  console.log(`wrote ${p} (${fs.statSync(p).size} bytes)`);
};

write('mascot-presenter.wisp.json', buildDoc());
write('mascot-presenter.sim.json', simBasics(), true);
write('mascot-presenter-talk.sim.json', simTalk(), true);
write('mascot-presenter-gestures.sim.json', simGestures(), true);
write('mascot-presenter-demo.sim.json', simDemo(), true);
