// Builder for examples/onboarding/onboarding.wisp.json + its sim scripts.
//
// Layout model — three parallax strips, each a top-level group translated by one binding:
//
//   bgStrip.x  = -214 * page   (0.55x of a page width; decorative blobs)
//   textStrip.x = -351 * page  (0.90x; kickers, headlines, body copy)
//   artStrip.x = -429 * page   (1.10x; mascots, ring, habit rows)
//
// A strip's per-screen child (text1, art2, …) is authored at `travel * n`, so with
// `page = n` it lands exactly on the artboard: every screen is pixel-correct at rest,
// and during a slide the three strips travel different distances = real parallax.
//
// Run: node examples/onboarding/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(here, '../..');
const W = 390;
const H = 844;
const BG = 214;
const TXT = 351;
const ART = 429;

const P = {
  bg: '#FBF6EE',
  bgDeep: '#F4EADC',
  ink: '#1F2B2C',
  inkSoft: '#5F6E6C',
  accent: '#2F9E7E',
  accentDeep: '#1F7A5F',
  btnPress: '#134F3B',
  accentSoft: '#CFE9DD',
  mint: '#C6E6D6',
  mintLine: '#9CCFB8',
  sun: '#F0A94C',
  coral: '#EE7358',
  cheek: '#F2A38C',
  card: '#FFFFFF',
  line: '#E7DCCB',
  dotIdle: '#D8CBB8',
};

// A soft-edged wash: a radial gradient that fades to transparent, so background
// shapes have no hard rim to cut across the type.
// (gradient coordinates are the node's own local space, so pass the ellipse centre/radius)
const softBlob = (cx, cy, r, color, strength = 1) => ({
  type: 'radial', cx, cy, r,
  stops: [{ offset: 0.32, color: hexAlpha(color, 0.85 * strength) }, { offset: 1, color: hexAlpha(color, 0) }],
});
const hexAlpha = (hex, a) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  return '#' + m[1] + Math.round(a * 255).toString(16).padStart(2, '0');
};

// ── node helpers ────────────────────────────────────────────────────────────────
const rect = (id, cx, cy, width, height, opts = {}) => ({
  id, type: 'rect', cx, cy, width, height, ...opts,
});
const ell = (id, cx, cy, rx, ry, opts = {}) => ({
  id, type: 'ellipse', cx, cy, rx, ry, ...opts,
});
const txt = (id, text, at, size, opts = {}) => ({
  id, type: 'text', text, font: 'ui', size, at, ...opts,
});
const grp = (id, origin, children, opts = {}) => ({
  id, type: 'group', origin, children, ...opts,
});

// ── the mascot ("Loop" sprout blob) ─────────────────────────────────────────────
// Body 172×188 centred on (195, 512); origin of the rig is at the ground (195, 606).
function mascot(p, { happyMouth = false } = {}) {
  const cx = 195;
  const bodyCy = 512;
  const eyeCy = 496;
  const mouthY = 548;
  const shoulderX = 84; // offset from centre
  return grp(`msc${p}`, [cx, 606], [
    ell(`shadow${p}`, cx, 610, 84, 11, { fill: '#1F2B2C12' }),
    grp(`wig${p}`, [cx, 606], [
      // arms first: the body covers the shoulder joint
      grp(`armL${p}`, [cx - shoulderX, 534], [
        ell(`armL${p}s`, cx - shoulderX, 572, 13.5, 40, { fill: P.mint, stroke: { color: P.mintLine, width: 2 } }),
        ell(`handL${p}`, cx - shoulderX, 614, 15, 15, { fill: P.mint, stroke: { color: P.mintLine, width: 2 } }),
      ]),
      grp(`armR${p}`, [cx + shoulderX, 534], [
        ell(`armR${p}s`, cx + shoulderX, 572, 13.5, 40, { fill: P.mint, stroke: { color: P.mintLine, width: 2 } }),
        ell(`handR${p}`, cx + shoulderX, 614, 15, 15, { fill: P.mint, stroke: { color: P.mintLine, width: 2 } }),
      ]),
      // sprout behind the head so the stem meets the body cleanly
      grp(`sprout${p}`, [cx, 432], [
        { id: `stem${p}`, type: 'path', d: `M194 434 C191 416 194 404 198 396`, fill: null,
          stroke: { color: P.accent, width: 5.5, cap: 'round' } },
        { id: `leafL${p}`, type: 'path', d: 'M198 398 C189 385 174 383 166 390 C173 400 188 403 198 398 Z', fill: P.accent },
        { id: `leafR${p}`, type: 'path', d: 'M199 396 C207 383 222 381 230 388 C223 398 208 401 199 396 Z', fill: P.accent },
      ]),
      ell(`body${p}`, cx, bodyCy, 86, 94, { fill: P.mint, stroke: { color: P.mintLine, width: 2.5 } }),
      grp(`face${p}`, [cx, bodyCy], [
        ell(`cheekL${p}`, cx - 43, 540, 13, 8, { fill: P.cheek, opacity: 0.5 }),
        ell(`cheekR${p}`, cx + 43, 540, 13, 8, { fill: P.cheek, opacity: 0.5 }),
        grp(`eyes${p}`, [cx, eyeCy], [
          ell(`eyeW${p}L`, cx - 27, eyeCy, 15, 17, { fill: '#FFFFFF' }),
          ell(`eyeW${p}R`, cx + 27, eyeCy, 15, 17, { fill: '#FFFFFF' }),
          grp(`pupil${p}L`, [cx - 27, eyeCy], [
            ell(`iris${p}L`, cx - 27, eyeCy, 7.5, 8.5, { fill: P.ink }),
            ell(`glint${p}L`, cx - 30, eyeCy - 3.5, 2.6, 2.6, { fill: '#FFFFFF', opacity: 0.9 }),
          ], { clip: `eyeW${p}L` }),
          grp(`pupil${p}R`, [cx + 27, eyeCy], [
            ell(`iris${p}R`, cx + 27, eyeCy, 7.5, 8.5, { fill: P.ink }),
            ell(`glint${p}R`, cx + 24, eyeCy - 3.5, 2.6, 2.6, { fill: '#FFFFFF', opacity: 0.9 }),
          ], { clip: `eyeW${p}R` }),
        ]),
        { id: `mouth${p}`, type: 'path', d: `M175 ${mouthY - 4} Q195 ${mouthY + 13} 215 ${mouthY - 4}`,
          fill: null, stroke: { color: P.ink, width: 4.5, cap: 'round' } },
        ...(happyMouth ? [{ id: `mouthUp${p}`, type: 'path', d: `M177 ${mouthY - 5} Q195 ${mouthY + 21} 213 ${mouthY - 5} Z`,
          fill: P.ink, opacity: 0 }] : []),
      ]),
    ]),
  ]);
}

// ── habit row ───────────────────────────────────────────────────────────────────
function habitRow(i, cy, label, y) {
  return grp(`row${i}`, [195, y], [
    rect(`row${i}bg`, 195, y, 326, 68, {
      radius: 22, fill: P.card, stroke: { color: P.line, width: 1.5 },
      shadow: { color: '#1F2B2C12', blur: 14, y: 6 },
    }),
    ell(`row${i}box`, 74, y, 19, 19, { fill: P.card, stroke: { color: '#DCCFBC', width: 2 } }),
    { id: `row${i}check`, type: 'path', d: `M65 ${y - 1} L71.5 ${y + 6} L84 ${y - 7}`,
      fill: null, stroke: { color: P.card, width: 4, cap: 'round', join: 'round', trimStart: 0, trimEnd: 0 } },
    txt(`row${i}label`, label, [110, y + 6.5], 18.5, { fill: P.ink }),
  ]);
}

// ── screen content ─────────────────────────────────────────────────────────────
const RING = { cx: 195, cy: 330, r: 56 };
const ringPath = `M ${RING.cx} ${RING.cy - RING.r} A ${RING.r} ${RING.r} 0 1 1 ${RING.cx - 0.01} ${RING.cy - RING.r} Z`;

const rows = [
  { cy: 468, label: 'Drink water' },
  { cy: 546, label: 'Walk the long way' },
  { cy: 624, label: 'Read 20 pages' },
];

// ── clips ──────────────────────────────────────────────────────────────────────
// Routing is instant (the `page` input is a plain 0..2 number), so an entrance clip
// starts the moment the click/set lands, while its screen is still off-artboard.
// Each clip therefore opens with a HOLD long enough for the strips' springs to
// carry that screen in; the reveal then plays as the screen arrives.
const ARRIVE = 0.16;

function breatheClip() {
  // One loop of idle life shared by both mascots (only one is ever on screen).
  const tracks = {};
  for (const p of ['A', 'C']) {
    tracks[`wig${p}.scaleY`] = [{ t: 0, v: 1 }, { t: 1.0, v: 1.035, ease: 'inOutSine' }, { t: 2.4, v: 1 }];
    tracks[`wig${p}.scaleX`] = [{ t: 0, v: 1 }, { t: 1.0, v: 0.982, ease: 'inOutSine' }, { t: 2.4, v: 1 }];
    tracks[`face${p}.y`] = [{ t: 0, v: 0 }, { t: 1.12, v: -3.5, ease: 'inOutSine' }, { t: 2.4, v: 0 }];
    tracks[`sprout${p}.rotation`] = [{ t: 0, v: 0 }, { t: 1.3, v: 3, ease: 'inOutSine' }, { t: 2.4, v: 0 }];
    tracks[`armL${p}.rotation`] = [{ t: 0, v: 0 }, { t: 1.2, v: 2.5, ease: 'inOutSine' }, { t: 2.4, v: 0 }];
    tracks[`armR${p}.rotation`] = [{ t: 0, v: 0 }, { t: 1.2, v: -2.5, ease: 'inOutSine' }, { t: 2.4, v: 0 }];
  }
  return { duration: 2.4, loop: 'loop', tracks, note: 'idle breathing shared by both mascots' };
}

function blinkClip() {
  const tracks = {};
  for (const p of ['A', 'C']) {
    tracks[`eyes${p}.scaleY`] = [
      { t: 0, v: 1 }, { t: 0.14, v: 0.1, ease: 'inQuad' }, { t: 0.19, v: 0.1 },
      { t: 0.32, v: 1, ease: 'outSine' },
    ];
  }
  return { duration: 0.32, loop: 'once', tracks };
}

// Entrance 0: welcome. Copy rises in, mascot hops and waves.
function enter0Clip() {
  return {
    duration: 1.6, loop: 'once',
    tracks: {
      'wigA.y': [{ t: 0, v: 0 }, { t: 0.1, v: 8, ease: 'inQuad' }, { t: 0.26, v: -22, ease: 'outQuad' },
        { t: 0.42, v: 0, ease: 'inQuad' }, { t: 0.52, v: 2, ease: 'outBack' }, { t: 0.66, v: 0 }],
      'wigA.scaleY': [{ t: 0, v: 1 }, { t: 0.1, v: 0.93, ease: 'inOutSine' }, { t: 0.26, v: 1.06, ease: 'outQuad' },
        { t: 0.44, v: 0.95, ease: 'outBack' }, { t: 0.7, v: 1 }],
      'wigA.scaleX': [{ t: 0, v: 1 }, { t: 0.1, v: 1.06, ease: 'inOutSine' }, { t: 0.26, v: 0.96, ease: 'outQuad' },
        { t: 0.44, v: 1.04, ease: 'outBack' }, { t: 0.7, v: 1 }],
      'armRA.rotation': [
        { t: 0, v: 0 }, { t: 0.36, v: -134, ease: 'inOutSine' }, { t: 0.52, v: -112 },
        { t: 0.66, v: -146 }, { t: 0.8, v: -112 }, { t: 0.94, v: -138 },
        { t: 1.08, v: -120 }, { t: 1.5, v: 0, ease: 'inOutSine' },
      ],
      'armLA.rotation': [{ t: 0, v: 0 }, { t: 0.4, v: 7, ease: 'inOutSine' }, { t: 1.2, v: 0 }],
      'kickA.opacity': [{ t: 0, v: 0 }, { t: 0.1, v: 0, ease: 'linear' }, { t: 0.42, v: 1, ease: 'outSine' }],
      'kickA.y': [{ t: 0, v: 14 }, { t: 0.42, v: 0, ease: 'outCubic' }],
      'headA.opacity': [{ t: 0, v: 0 }, { t: 0.16, v: 0, ease: 'linear' }, { t: 0.5, v: 1, ease: 'outSine' }],
      'headA.y': [{ t: 0, v: 22 }, { t: 0.5, v: 0, ease: 'outCubic' }],
      'headAb.opacity': [{ t: 0, v: 0 }, { t: 0.24, v: 0, ease: 'linear' }, { t: 0.58, v: 1, ease: 'outSine' }],
      'headAb.y': [{ t: 0, v: 22 }, { t: 0.58, v: 0, ease: 'outCubic' }],
      'subA.opacity': [{ t: 0, v: 0 }, { t: 0.34, v: 0, ease: 'linear' }, { t: 0.72, v: 1, ease: 'outSine' }],
      'subA.y': [{ t: 0, v: 16 }, { t: 0.72, v: 0, ease: 'outCubic' }],
    },
  };
}

// Entrance 1: habit tracking. Ring pops, rows rise in one after another.
function enter1Clip() {
  const H0 = ARRIVE;
  const tracks = {
    'ringG.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.02, v: 0, ease: 'linear' }, { t: H0 + 0.22, v: 1, ease: 'outSine' }],
    'ringG.scaleY': [{ t: 0, v: 0.84 }, { t: H0 + 0.02, v: 0.84, ease: 'linear' }, { t: H0 + 0.42, v: 1, ease: 'outBack' }],
    'ringG.scaleX': [{ t: 0, v: 0.84 }, { t: H0 + 0.02, v: 0.84, ease: 'linear' }, { t: H0 + 0.42, v: 1, ease: 'outBack' }],
    'kickB.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.02, v: 0, ease: 'linear' }, { t: H0 + 0.34, v: 1, ease: 'outSine' }],
    'kickB.y': [{ t: 0, v: 14 }, { t: H0 + 0.02, v: 14, ease: 'linear' }, { t: H0 + 0.34, v: 0, ease: 'outCubic' }],
    'headB.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.08, v: 0, ease: 'linear' }, { t: H0 + 0.44, v: 1, ease: 'outSine' }],
    'headB.y': [{ t: 0, v: 20 }, { t: H0 + 0.08, v: 20, ease: 'linear' }, { t: H0 + 0.44, v: 0, ease: 'outCubic' }],
    'noteB.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.3, v: 0, ease: 'linear' }, { t: H0 + 0.66, v: 1, ease: 'outSine' }],
    'noteB.y': [{ t: 0, v: 14 }, { t: H0 + 0.3, v: 14, ease: 'linear' }, { t: H0 + 0.66, v: 0, ease: 'outCubic' }],
  };
  rows.forEach((r, i) => {
    const at = H0 + 0.06 + 0.09 * i;
    tracks[`row${i}.opacity`] = [{ t: 0, v: 0 }, { t: at, v: 0, ease: 'linear' }, { t: at + 0.34, v: 1, ease: 'outSine' }];
    tracks[`row${i}.y`] = [{ t: 0, v: 26 }, { t: at, v: 26, ease: 'linear' }, { t: at + 0.34, v: 0, ease: 'outCubic' }];
  });
  return { duration: 1.15, loop: 'once', tracks };
}

// Entrance 2: you're set. Copy only — the celebration lives on its own layer.
function enter2Clip() {
  const H0 = ARRIVE;
  return {
    duration: 1.1, loop: 'once',
    tracks: {
      'kickC.opacity': [{ t: 0, v: 0 }, { t: H0, v: 0, ease: 'linear' }, { t: H0 + 0.34, v: 1, ease: 'outSine' }],
      'kickC.y': [{ t: 0, v: 14 }, { t: H0, v: 14, ease: 'linear' }, { t: H0 + 0.34, v: 0, ease: 'outCubic' }],
      'headC.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.06, v: 0, ease: 'linear' }, { t: H0 + 0.44, v: 1, ease: 'outSine' }],
      'headC.y': [{ t: 0, v: 22 }, { t: H0 + 0.06, v: 22, ease: 'linear' }, { t: H0 + 0.44, v: 0, ease: 'outCubic' }],
      'subC.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.18, v: 0, ease: 'linear' }, { t: H0 + 0.56, v: 1, ease: 'outSine' }],
      'subC.y': [{ t: 0, v: 16 }, { t: H0 + 0.18, v: 16, ease: 'linear' }, { t: H0 + 0.56, v: 0, ease: 'outCubic' }],
    },
  };
}

// The habit layer: three checks draw on in sequence and the ring fills to match.
function checkInClip() {
  const tracks = {};
  const H0 = 0.5;
  rows.forEach((r, i) => {
    const at = H0 + 0.36 * i;
    tracks[`row${i}check.stroke.trimEnd`] = [
      { t: 0, v: 0 }, { t: at, v: 0, ease: 'linear' }, { t: at + 0.22, v: 1, ease: 'outCubic' },
    ];
    tracks[`row${i}box.fill`] = [
      { t: 0, v: P.card }, { t: at, v: P.card, ease: 'linear' }, { t: at + 0.16, v: P.accent },
    ];
    tracks[`row${i}box.stroke.color`] = [
      { t: 0, v: '#DCCFBC' }, { t: at, v: '#DCCFBC', ease: 'linear' }, { t: at + 0.16, v: P.accent },
    ];
    tracks[`row${i}.y`] = [
      { t: 0, v: 0 }, { t: at, v: 0, ease: 'linear' }, { t: at + 0.07, v: -3, ease: 'outQuad' },
      { t: at + 0.22, v: 0, ease: 'outBack' },
    ];
    tracks[`ringArc.stroke.trimEnd`] = [
      { t: 0, v: 0 }, { t: at + 0.04, v: i / 3, ease: 'linear' },
      { t: at + 0.3, v: (i + 1) / 3, ease: 'outCubic' },
    ];
    tracks[`ringG.rotation`] = [
      { t: 0, v: 0 }, { t: at + 0.04, v: -2, ease: 'inOutSine' }, { t: at + 0.3, v: 0, ease: 'outBack' },
    ];
  });
  tracks['ringLeaf.scaleY'] = [{ t: 0, v: 0.8 }, { t: 0.7, v: 0.98, ease: 'inOutSine' }, { t: 1.62, v: 1.14, ease: 'outBack' }, { t: 1.94, v: 1 }];
  tracks['ringLeaf.scaleX'] = [{ t: 0, v: 0.8 }, { t: 0.7, v: 0.98, ease: 'inOutSine' }, { t: 1.62, v: 1.14, ease: 'outBack' }, { t: 1.94, v: 1 }];
  return { duration: 2.05, loop: 'once', tracks };
}

// Screen 3 celebration: confetti burst + happy hop, timed to the screen's arrival.
function celebrateClip() {
  const H0 = 0.42;
  return {
    duration: 2.3, loop: 'once',
    tracks: {
      'confetti.rate': [{ t: 0, v: 0 }, { t: H0, v: 0 }, { t: H0 + 0.12, v: 44, ease: 'outQuad' },
        { t: H0 + 0.66, v: 44, ease: 'linear' }, { t: H0 + 0.9, v: 0, ease: 'inQuad' }],
      'wigC.y': [{ t: 0, v: 0 }, { t: H0, v: 0 }, { t: H0 + 0.08, v: 6, ease: 'inQuad' }, { t: H0 + 0.26, v: -50, ease: 'outQuad' },
        { t: H0 + 0.46, v: 0, ease: 'inQuad' }, { t: H0 + 0.56, v: -10, ease: 'outQuad' }, { t: H0 + 0.7, v: 0, ease: 'inQuad' }],
      'wigC.scaleY': [{ t: 0, v: 1 }, { t: H0, v: 1 }, { t: H0 + 0.08, v: 0.94, ease: 'inOutSine' }, { t: H0 + 0.24, v: 1.07, ease: 'outQuad' },
        { t: H0 + 0.42, v: 0.9, ease: 'inQuad' }, { t: H0 + 0.56, v: 1.04, ease: 'outBack' }, { t: H0 + 0.8, v: 1 }],
      'wigC.scaleX': [{ t: 0, v: 1 }, { t: H0, v: 1 }, { t: H0 + 0.08, v: 1.05, ease: 'inOutSine' }, { t: H0 + 0.24, v: 0.96, ease: 'outQuad' },
        { t: H0 + 0.42, v: 1.06, ease: 'inQuad' }, { t: H0 + 0.56, v: 0.98, ease: 'outBack' }, { t: H0 + 0.8, v: 1 }],
      'wigC.rotation': [{ t: 0, v: 0 }, { t: H0, v: 0 }, { t: H0 + 0.2, v: -4, ease: 'inOutSine' }, { t: H0 + 0.42, v: 3, ease: 'inOutSine' }, { t: H0 + 0.7, v: 0 }],
      'armLC.rotation': [{ t: 0, v: 0 }, { t: H0, v: 0 }, { t: H0 + 0.36, v: 142, ease: 'inOutSine' },
        { t: H0 + 0.54, v: 132 }, { t: H0 + 0.72, v: 142 }],
      'armRC.rotation': [{ t: 0, v: 0 }, { t: H0, v: 0 }, { t: H0 + 0.38, v: -142, ease: 'inOutSine' },
        { t: H0 + 0.56, v: -132 }, { t: H0 + 0.74, v: -142 }],
      'mouthC.opacity': [{ t: 0, v: 1 }, { t: H0 + 0.1, v: 1, ease: 'linear' }, { t: H0 + 0.2, v: 0, ease: 'linear' }],
      'mouthUpC.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.14, v: 0, ease: 'linear' }, { t: H0 + 0.36, v: 1, ease: 'outBack' }],
      'haloC.scaleY': [{ t: 0, v: 0.72 }, { t: H0 + 0.04, v: 0.72, ease: 'linear' }, { t: H0 + 0.46, v: 1.06, ease: 'outCubic' }, { t: H0 + 1.1, v: 1.3, ease: 'outSine' }],
      'haloC.scaleX': [{ t: 0, v: 0.72 }, { t: H0 + 0.04, v: 0.72, ease: 'linear' }, { t: H0 + 0.46, v: 1.06, ease: 'outCubic' }, { t: H0 + 1.1, v: 1.3, ease: 'outSine' }],
      'haloC.opacity': [{ t: 0, v: 0 }, { t: H0 + 0.06, v: 0, ease: 'linear' }, { t: H0 + 0.22, v: 0.5, ease: 'outSine' }, { t: H0 + 1.0, v: 0, ease: 'inOutSine' }],
    },
  };
}

// ── document ────────────────────────────────────────────────────────────────────
const nodes = [
  // ---- fixed base wash: one gradient, so every screen sits on the same light
  {
    id: 'wash', type: 'rect', cx: W / 2, cy: H / 2, width: W, height: H,
    fill: { type: 'linear', x1: 0, y1: 0, x2: 0, y2: H, stops: [
      { offset: 0, color: '#FFFDF8' }, { offset: 0.5, color: '#FCF7EE' }, { offset: 1, color: '#F4EADC' },
    ] },
  },
  // ---- background strip: soft blobs, 0.55 px of travel per px of page.
  // Designed as one continuous 820 px texture: the window for page n is [214n, 214n + 390].
  grp('bgStrip', [0, 0], [
    ell('blobMintA', 30, 150, 210, 210, { fill: softBlob(30, 150, 210, P.accentSoft) }),
    ell('blobCreamA', 300, 810, 250, 250, { fill: softBlob(300, 810, 250, '#EFE1CB') }),
    ell('blobPeach', 520, 124, 165, 165, { fill: softBlob(520, 124, 165, '#F6DCC6') }),
    ell('blobSun', 766, 300, 180, 180, { fill: softBlob(766, 300, 180, P.sun, 0.3) }),
  ]),

  // ---- text strip: kickers, headlines, body copy
  grp('textStrip', [0, 0], [
    grp('text0', [0, 0], [
      txt('kickA', 'WELCOME TO LOOP', [32, 190], 12.5, { fill: P.inkSoft, letterSpacing: 2.4 }),
      txt('headA', 'Build habits', [32, 248], 44, { fill: P.ink, letterSpacing: -0.6 }),
      txt('headAb', 'that stick.', [32, 298], 44, { fill: P.ink, letterSpacing: -0.6 }),
      txt('subA', 'Small steps, every day.', [32, 344], 17, { fill: P.inkSoft }),
    ]),
    grp('text1', [0, 0], [
      txt('kickB', 'TODAY', [195, 168], 12.5, { fill: P.inkSoft, letterSpacing: 2.4, align: 'center' }),
      txt('headB', 'Three small wins', [195, 218], 38, { fill: P.ink, letterSpacing: -0.4, align: 'center' }),
      txt('noteB', 'Each check grows your streak.', [195, 706], 15, { fill: P.inkSoft, align: 'center' }),
    ], { x: TXT }),
    grp('text2', [0, 0], [
      txt('kickC', 'ALL SET', [195, 190], 12.5, { fill: P.inkSoft, letterSpacing: 2.4, align: 'center' }),
      txt('headC', "You're set.", [195, 250], 46, { fill: P.ink, letterSpacing: -0.8, align: 'center' }),
      txt('subC', 'Your first loop starts today.', [195, 300], 17, { fill: P.inkSoft, align: 'center' }),
    ], { x: TXT * 2 }),
  ]),

  // ---- art strip: mascots, ring, habit rows, confetti
  grp('artStrip', [0, 0], [
    grp('art0', [0, 0], [mascot('A')], { y: 22 }),
    grp('art1', [0, 0], [
      grp('ringG', [RING.cx, RING.cy], [
        ell('ringTrack', RING.cx, RING.cy, RING.r, RING.r, { fill: null, stroke: { color: '#EBDFCE', width: 13 } }),
        { id: 'ringArc', type: 'path', d: ringPath, fill: null,
          stroke: { color: P.accent, width: 13, cap: 'round', trimStart: 0, trimEnd: 0 } },
        grp('ringLeaf', [RING.cx, RING.cy], [
          { id: 'ringStem', type: 'path', d: 'M195 344 C193 332 195 322 198 312', fill: null,
            stroke: { color: P.accent, width: 5, cap: 'round' } },
          { id: 'ringLeafL', type: 'path', d: 'M197 320 C190 310 178 308 172 314 C178 321 190 324 197 320 Z', fill: P.accent },
          { id: 'ringLeafR', type: 'path', d: 'M198 318 C204 308 216 306 222 312 C216 319 205 322 198 318 Z', fill: P.accent },
        ]),
      ]),
      ...rows.map((r, i) => habitRow(i, r.cy, r.label, r.cy)),
    ], { x: ART }),
    grp('art2', [0, 0], [
      ell('haloC', 195, 512, 120, 120, { fill: null, stroke: { color: P.accent, width: 2.5 }, origin: [195, 512], opacity: 0 }),
      mascot('C', { happyMouth: true }),
      {
        id: 'confetti', type: 'emitter', x: 195, y: 360,
        particle: { type: 'rect', cx: 0, cy: 0, width: 8, height: 12, radius: 2.5, fill: P.accent },
        colors: [P.accent, P.sun, P.coral, '#5E8BD8', P.accentSoft],
        rate: 0, max: 96, life: [1.2, 1.8], speed: [220, 430], angle: [218, 322],
        spawnX: [-90, 90], gravity: [0, 720], spin: [-300, 300],
        scaleOverLife: [1, 0.7], opacityOverLife: [1, 0],
      },
    ], { x: ART * 2 }),
  ]),

  // ---- fixed chrome
  { id: 'dot0', type: 'rect', cx: 172, cy: 748, width: 20, height: 8, radius: 4, fill: P.accent },
  { id: 'dot1', type: 'rect', cx: 195, cy: 748, width: 8, height: 8, radius: 4, fill: P.dotIdle },
  { id: 'dot2', type: 'rect', cx: 218, cy: 748, width: 8, height: 8, radius: 4, fill: P.dotIdle },
  grp('btn', [195, 806], [
    rect('btnBg', 195, 806, 326, 56, {
      radius: 28, fill: P.accentDeep,
      shadow: { color: '#1F7A5F38', blur: 20, y: 8 },
    }),
    txt('labelNext', 'Next', [195, 812], 17.5, { fill: P.card, align: 'center' }),
    txt('labelStart', 'Get started', [195, 812], 17.5, { fill: P.card, align: 'center', opacity: 0 }),
  ]),
];

const doc = {
  wisp: '0.1',
  name: 'onboarding',
  description:
    'First-launch onboarding for "Loop", a habit tracker (390×844), three screens on one page strip. ' +
    'Host contract — inputs: page (number 0,1,2, default 0; 0 = welcome, 1 = track habits, 2 = you are ' +
    'set. Set it as a step: three parallax strips spring to it, so a host never has to animate the ' +
    'slide itself), pressing (bool, default false; the primary button is held down). Triggers ' +
    'in0/in1/in2 are fired internally when a screen becomes current. Events: "advance" (the button ' +
    'was used) and "started" (the button was used on page 2 — start the app here). Pointer: the eyes ' +
    'follow the cursor; the Next / Get started button and the three page dots are clickable and write ' +
    'page; holding the button sets pressing (a real pressed state). Each screen plays its entrance ' +
    'animation on arrival and keeps idle life (breathing, blinking) while it stays.',
  artboard: { width: W, height: H, background: P.bg },
  palette: {
    bg: P.bg, bgDeep: P.bgDeep, ink: P.ink, inkSoft: P.inkSoft,
    accent: P.accent, accentDeep: P.accentDeep, accentSoft: P.accentSoft,
    sun: P.sun, coral: P.coral, card: P.card, line: P.line, dotIdle: P.dotIdle,
  },
  nodes,
  poses: {
    next: { 'labelNext.opacity': 1, 'labelStart.opacity': 0 },
    start: { 'labelNext.opacity': 0, 'labelStart.opacity': 1 },
    dot0on: { 'dot0.width': 20, 'dot0.fill': P.accent, 'dot1.width': 8, 'dot1.fill': P.dotIdle, 'dot2.width': 8, 'dot2.fill': P.dotIdle },
    dot1on: { 'dot0.width': 8, 'dot0.fill': P.dotIdle, 'dot1.width': 20, 'dot1.fill': P.accent, 'dot2.width': 8, 'dot2.fill': P.dotIdle },
    dot2on: { 'dot0.width': 8, 'dot0.fill': P.dotIdle, 'dot1.width': 8, 'dot1.fill': P.dotIdle, 'dot2.width': 20, 'dot2.fill': P.accent },
    btnUp: { 'btn.scaleX': 1, 'btn.scaleY': 1, 'btnBg.fill': P.accentDeep, 'labelNext.y': 0, 'labelStart.y': 0 },
    btnDown: { 'btn.scaleX': 0.952, 'btn.scaleY': 0.952, 'btnBg.fill': P.btnPress, 'labelNext.y': 2, 'labelStart.y': 2 },
    done: {
      'row0check.stroke.trimEnd': 1, 'row0box.fill': P.accent, 'row0box.stroke.color': P.accent,
      'row1check.stroke.trimEnd': 1, 'row1box.fill': P.accent, 'row1box.stroke.color': P.accent,
      'row2check.stroke.trimEnd': 1, 'row2box.fill': P.accent, 'row2box.stroke.color': P.accent,
      'ringArc.stroke.trimEnd': 1,
    },
    happy: {
      'armLC.rotation': 142, 'armRC.rotation': -142,
      'mouthC.opacity': 0, 'mouthUpC.opacity': 1, 'haloC.opacity': 0,
    },
  },
  clips: {
    breathe: breatheClip(),
    blink: blinkClip(),
    enter0: enter0Clip(),
    enter1: enter1Clip(),
    enter2: enter2Clip(),
    checkIn: checkInClip(),
    celebrate: celebrateClip(),
  },
  machine: {
    inputs: {
      page: { type: 'number', default: 0, min: 0, max: 2, note: 'screen index 0..2; the strips spring to it, so this is a step, not a scroll position' },
      pressing: { type: 'bool', default: false, note: 'primary button held down' },
      in0: { type: 'trigger', note: 'screen 0 became current' },
      in1: { type: 'trigger', note: 'screen 1 became current' },
      in2: { type: 'trigger', note: 'screen 2 became current' },
    },
    layers: [
      // page routing: one rest state per screen, each fires its entrance trigger
      {
        name: 'route', initial: 'r0',
        states: {
          r0: { onEnter: [{ fire: 'in0' }] },
          r1: { onEnter: [{ fire: 'in1' }] },
          r2: { onEnter: [{ fire: 'in2' }] },
        },
        transitions: [
          { from: '*', to: 'r0', when: 'round(page) == 0', duration: 0 },
          { from: '*', to: 'r1', when: 'round(page) == 1', duration: 0 },
          { from: '*', to: 'r2', when: 'round(page) == 2', duration: 0 },
        ],
      },
      // always-on idle life
      { name: 'base', initial: 'alive', states: { alive: { clip: 'breathe' } } },
      // blinks
      {
        name: 'blink', initial: 'open',
        states: { open: {}, blink: { clip: 'blink' } },
        transitions: [
          { from: 'open', to: 'blink', after: [2.6, 5.4], duration: 0.07 },
          { from: 'blink', to: 'open', onDone: true, duration: 0.07 },
        ],
      },
      // screen entrances
      {
        name: 'stage', initial: 'in0',
        states: { wait: {}, in0: { clip: 'enter0' }, in1: { clip: 'enter1' }, in2: { clip: 'enter2' } },
        transitions: [
          { from: '*', to: 'in0', when: 'in0', duration: 0.12 },
          { from: '*', to: 'in1', when: 'in1', duration: 0.12 },
          { from: '*', to: 'in2', when: 'in2', duration: 0.12 },
          { from: ['in0', 'in1', 'in2'], to: 'wait', onDone: true, duration: 0.2 },
        ],
      },
      // the habit checks + progress ring
      {
        name: 'habits', initial: 'quiet',
        states: { quiet: {}, checking: { clip: 'checkIn' }, allDone: { pose: 'done' } },
        transitions: [
          { from: 'quiet', to: 'checking', when: 'in1', duration: 0.1 },
          { from: 'checking', to: 'allDone', onDone: true, duration: 0.16 },
          { from: ['checking', 'allDone'], to: 'quiet', when: 'round(page) != 1', duration: 0.4 },
        ],
      },
      // the celebration
      {
        name: 'party', initial: 'calm',
        states: { calm: {}, party: { clip: 'celebrate' }, happy: { pose: 'happy' } },
        transitions: [
          { from: 'calm', to: 'party', when: 'in2', duration: 0.1 },
          { from: 'party', to: 'happy', onDone: true, duration: 0.3 },
          { from: ['party', 'happy'], to: 'calm', when: 'round(page) != 2', duration: 0.45 },
        ],
      },
      // page dots
      {
        name: 'dots', initial: 'd0',
        states: { d0: { pose: 'dot0on' }, d1: { pose: 'dot1on' }, d2: { pose: 'dot2on' } },
        transitions: [
          { from: '*', to: 'd0', when: 'round(page) == 0', duration: 0.34, ease: 'outBack' },
          { from: '*', to: 'd1', when: 'round(page) == 1', duration: 0.34, ease: 'outBack' },
          { from: '*', to: 'd2', when: 'round(page) == 2', duration: 0.34, ease: 'outBack' },
        ],
      },
      // primary button label / press
      {
        name: 'label', initial: 'next',
        states: { next: { pose: 'next' }, start: { pose: 'start' } },
        transitions: [
          { from: '*', to: 'start', when: 'round(page) == 2', duration: 0.24 },
          { from: '*', to: 'next', when: 'round(page) != 2', duration: 0.24 },
        ],
      },
      {
        name: 'press', initial: 'up',
        states: { up: { pose: 'btnUp' }, down: { pose: 'btnDown' } },
        transitions: [
          { from: '*', to: 'down', when: 'pressing', duration: 0.08 },
          { from: '*', to: 'up', when: '!pressing', duration: 0.16 },
        ],
      },
    ],
    listeners: [
      { on: 'pointerdown', target: 'btn', do: [{ set: { pressing: true } }] },
      { on: 'pointerup', target: 'btn', do: [{ set: { pressing: false } }] },
      { on: 'pointerleave', target: 'btn', do: [{ set: { pressing: false } }] },
      { on: 'pointerup', do: [{ set: { pressing: false } }] },
      { on: 'click', target: 'btn', when: 'round(page) == 2', do: [{ emit: 'started' }], pass: true },
      { on: 'click', target: 'btn', do: [{ set: { page: 'min(round(page) + 1, 2)' } }, { emit: 'advance' }] },
      { on: 'click', target: 'dot0', do: [{ set: { page: 0 } }] },
      { on: 'click', target: 'dot1', do: [{ set: { page: 1 } }] },
      { on: 'click', target: 'dot2', do: [{ set: { page: 2 } }] },
    ],
  },
  bindings: [
    { target: 'bgStrip.x', expr: `-${BG} * page`, mode: 'set', spring: { smooth: 0.46 }, note: 'background: 0.55 screen widths per page, slowest' },
    { target: 'textStrip.x', expr: `-${TXT} * page`, mode: 'set', spring: { smooth: 0.36 }, note: 'copy: 0.90 screen widths per page' },
    { target: 'artStrip.x', expr: `-${ART} * page`, mode: 'set', spring: { smooth: 0.42 }, note: 'artwork: 1.10 screen widths per page, leads' },
    // gaze
    ...['A', 'C'].flatMap((p) => [
      { target: `pupil${p}L.x`, expr: `lookX("pupil${p}L", 5, 240)`, mode: 'add', spring: { smooth: 0.07 } },
      { target: `pupil${p}L.y`, expr: `lookY("pupil${p}L", 5, 240)`, mode: 'add', spring: { smooth: 0.07 } },
      { target: `pupil${p}R.x`, expr: `lookX("pupil${p}R", 5, 240)`, mode: 'add', spring: { smooth: 0.07 } },
      { target: `pupil${p}R.y`, expr: `lookY("pupil${p}R", 5, 240)`, mode: 'add', spring: { smooth: 0.07 } },
    ]),
  ],
  fonts: { ui: { data: '' } },
};

fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const docPath = path.join(here, 'onboarding.wisp.json');
fs.writeFileSync(docPath, JSON.stringify(doc, null, 2));

// Subset + embed the UI font (Lato-derived WispTestSans, SIL OFL 1.1 — the font the
// repo's own ui-kit examples embed). --from-doc collects the literals we actually use.
execFileSync(path.join(wispRoot, 'bin/wisp.mjs'), [
  'font', 'embed', docPath, '--name', 'ui',
  '--file', path.join(wispRoot, 'test/fixtures/fonts/WispTestSans-Regular.ttf'), '--from-doc',
], { cwd: wispRoot, stdio: 'inherit' });

console.log(`built ${path.relative(wispRoot, docPath)}`);

// ── sim scripts ─────────────────────────────────────────────────────────────────
const BTN = [195, 806];

const mainSim = {
  seed: 1,
  until: 9.7,
  steps: [
    { at: 0, pointer: [330, 420] },
    // screen 0 entrance runs, eyes take the pointer, then it settles into idle life
    { at: 0.7, expect: { states: { route: 'r0', stage: 'in0' }, values: { 'pupilAR.x': { gt: 1.8 } } } },
    {
      at: 2.0,
      expect: {
        states: { stage: 'wait', habits: 'quiet', party: 'calm', dots: 'd0', label: 'next' },
        drawn: ['bodyA', 'headA', 'subA', 'btnBg', 'labelNext'],
        values: { 'wigA.scaleY': { gt: 0.99 }, page: { near: 0, tol: 0.02 } },
      },
      snapshot: 'screen0.png',
    },
    // press Next: the button has a real pressed state
    { at: 2.2, down: BTN },
    { at: 2.26, expect: { states: { press: 'down' }, values: { 'btn.scaleX': { lt: 0.99 } } } },
    { at: 2.4, up: BTN },
    { at: 2.5, expect: { events: ['advance'] } },
    // slides: artwork travels further than the copy, copy further than the background
    { at: 2.93, expect: { values: { 'artStrip.x': { lt: -295 }, 'textStrip.x': { gt: -295, lt: -255 }, 'bgStrip.x': { gt: -170 } } } },
    { at: 3.3, expect: { states: { route: 'r1', habits: 'checking', dots: 'd1' }, values: { page: { near: 1, tol: 0.2 } } } },
    { at: 3.7, expect: { states: { habits: 'checking' }, values: { 'row0check.stroke.trimEnd': { near: 1, tol: 0.05 }, 'row1check.stroke.trimEnd': { gt: 0.2 }, 'row2check.stroke.trimEnd': { gt: 0.2, lt: 0.85 } } } },
    // the blink really closes in playback (the --states sheet would show it full regardless)
    { at: 5.06, expect: { values: { 'eyesA.scaleY': { lt: 0.3 } } } },
    {
      at: 5.3,
      expect: {
        states: { habits: 'allDone', stage: 'wait' },
        values: { 'ringArc.stroke.trimEnd': { near: 1, tol: 0.02 }, page: { near: 1, tol: 0.02 } },
        drawn: ['ringArc', 'row1check', 'row2label', 'noteB'],
      },
      snapshot: 'screen1.png',
    },
    // Next again -> you're set, the celebration fires
    { at: 5.6, click: BTN },
    { at: 6.0, expect: { states: { route: 'r2', party: 'party', label: 'start' } } },
    { at: 6.45, expect: { values: { 'confetti.rate': { gt: 0 } } }, snapshot: 'celebrate.png' },
    { at: 8.2, expect: { states: { party: 'happy' }, drawn: ['mouthUpC', 'handLC', 'handRC', 'labelStart'], notDrawn: ['mouthC'] }, snapshot: 'screen2.png' },
    { at: 8.6, click: [195, 748] },
    { at: 9.1, expect: { states: { route: 'r1', dots: 'd1', habits: 'checking' }, values: { page: { near: 1, tol: 0.01 } } } },
    { at: 9.5, pointer: null },
  ],
};

const navSim = {
  seed: 7,
  until: 11.5,
  steps: [
    // host-driven page changes, the dots as buttons, and the Get started event.
    // Every move here is one page: the strips' springs are tuned for a single
    // screen of travel (a two-screen jump trips L210 — see FINDINGS.md).
    { at: 0, pointer: [60, 700] },
    { at: 1.9, expect: { states: { stage: 'wait', dots: 'd0' } } },
    { at: 2.0, set: { page: 1 } },
    { at: 3.0, expect: { states: { route: 'r1', habits: 'checking', dots: 'd1' }, values: { page: { near: 1, tol: 0.01 } } } },
    { at: 3.4, expect: { drawn: ['ringTrack', 'row0label', 'row2label'], values: { 'artStrip.x': { near: -429, tol: 6 }, 'textStrip.x': { near: -351, tol: 6 }, 'bgStrip.x': { near: -214, tol: 6 } } } },
    { at: 4.8, expect: { states: { habits: 'allDone' }, values: { 'ringArc.stroke.trimEnd': { near: 1, tol: 0.02 } } } },
    // the third dot is a button
    { at: 5.0, click: [218, 748] },
    { at: 6.1, expect: { states: { route: 'r2', party: 'party', label: 'start', habits: 'quiet' }, values: { page: { near: 2, tol: 0.01 } } } },
    { at: 7.4, expect: { states: { party: 'happy' }, values: { 'artStrip.x': { near: -858, tol: 6 } } } },
    // Get started: emits "started" and leaves the page where it is
    { at: 7.6, click: BTN },
    { at: 7.7, expect: { events: ['started'], values: { page: { near: 2, tol: 0.01 } } } },
    // the middle dot back to the habits screen: the checks replay
    { at: 8.0, click: [195, 748] },
    { at: 8.9, expect: { states: { route: 'r1', dots: 'd1', habits: 'checking', label: 'next' } } },
    { at: 10.3, expect: { states: { habits: 'allDone' } } },
    { at: 10.6, click: [172, 748] },
    { at: 11.4, expect: { states: { route: 'r0', dots: 'd0', party: 'calm' }, values: { 'textStrip.x': { near: 0, tol: 25 } } } },
  ],
};

fs.writeFileSync(path.join(here, 'onboarding.sim.json'), JSON.stringify(mainSim, null, 2));
fs.writeFileSync(path.join(here, 'onboarding.nav.sim.json'), JSON.stringify(navSim, null, 2));
console.log('built onboarding.sim.json + onboarding.nav.sim.json');
