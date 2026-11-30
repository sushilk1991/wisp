import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(fs.readFileSync(path.join(__dirname, 'baby-base.wisp.json'), 'utf8'));

function findNode(nodes, id) {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const hit = findNode(n.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

// 1. Wire Wisp runtime clips: iris, lid, heartEye -> eyeWhite shape; tongue -> mouthShape
for (const [id, clipTarget] of [
  ['irisL', 'eyeWhiteL_ellipse76'],
  ['lidL', 'eyeWhiteL_ellipse76'],
  ['heartEyeL', 'eyeWhiteL_ellipse76'],
  ['irisR', 'eyeWhiteR_ellipse86'],
  ['lidR', 'eyeWhiteR_ellipse86'],
  ['heartEyeR', 'eyeWhiteR_ellipse86'],
  ['mouthInner', 'mouthShape'],
]) {
  const node = findNode(base.nodes, id);
  if (!node) throw new Error(`Missing node ${id}`);
  node.clip = clipTarget;
}

// Strip spurious child visible:false from import-svg so group-level visible toggles work cleanly
function clearChildVisible(node) {
  if (!node.children) return;
  for (const ch of node.children) {
    delete ch.visible;
    clearChildVisible(ch);
  }
}
for (const id of ['eyesHappy', 'eyesSqueeze', 'heartEyeL', 'heartEyeR', 'blushStrong', 'tear', 'heart', 'sweat', 'zzz']) {
  const node = findNode(base.nodes, id);
  if (node) {
    node.visible = false;
    clearChildVisible(node);
  }
}

// Generous subtle hit cushion inside `nose` so clicking the button nose stays reliable during breathing/sway
const nose = findNode(base.nodes, 'nose');
if (nose && nose.children) {
  nose.children.unshift({
    id: 'noseHit',
    type: 'ellipse',
    cx: 300,
    cy: 256,
    rx: 16,
    ry: 13,
    fill: '#F2AC7E',
    opacity: 0.01,
    note: 'Soft hit-test cushion for clicking the baby nose',
  });
}

// Remove static single `tear` and `heart` placeholder groups (replaced by real deterministic emitters)
const face = findNode(base.nodes, 'face');
const baby = findNode(base.nodes, 'baby');
face.children = face.children.filter((ch) => ch.id !== 'tear' && ch.id !== 'heart');

// Streaming tears: larger drops, longer life, slight outward arc falling down cheeks and fading near chin
face.children.push(
  {
    id: 'tearsL',
    type: 'emitter',
    x: 224,
    y: 246,
    opacity: 0,
    particle: {
      type: 'path',
      d: 'M0 -15 C-9 2 -11 12 -7 20 C-2.5 26 2.5 26 7 20 C11 12 9 2 0 -15 Z',
      fill: '#5EC0FF',
      stroke: { color: '#DBF3FF', width: 1.8, cap: 'round' },
    },
    rate: 0,
    max: 28,
    life: [0.95, 1.35],
    speed: [34, 62],
    angle: [106, 134],
    spawnX: [-5, 4],
    spawnY: [-2, 4],
    gravity: [0, 150],
    drag: 0.35,
    spin: [-16, 16],
    scaleOverLife: [1.1, 0.78],
    opacityOverLife: [0.98, 0],
    note: 'Left eye streaming tear emitter',
  },
  {
    id: 'tearsR',
    type: 'emitter',
    x: 376,
    y: 246,
    opacity: 0,
    particle: {
      type: 'path',
      d: 'M0 -15 C-9 2 -11 12 -7 20 C-2.5 26 2.5 26 7 20 C11 12 9 2 0 -15 Z',
      fill: '#5EC0FF',
      stroke: { color: '#DBF3FF', width: 1.8, cap: 'round' },
    },
    rate: 0,
    max: 28,
    life: [0.95, 1.35],
    speed: [34, 62],
    angle: [46, 74],
    spawnX: [-4, 5],
    spawnY: [-2, 4],
    gravity: [0, 150],
    drag: 0.35,
    spin: [-16, 16],
    scaleOverLife: [1.1, 0.78],
    opacityOverLife: [0.98, 0],
    note: 'Right eye streaming tear emitter',
  }
);

// Two heart emitters mounted on `baby` (not `head`) so hearts rise straight up symmetrically in a wide halo even when head tilts
baby.children.push(
  {
    id: 'hearts',
    type: 'emitter',
    x: 300,
    y: 124,
    particle: {
      type: 'path',
      d: 'M0 16 C-17 3 -26 -8 -21 -19 C-17 -29 -4 -28 0 -16 C4 -28 17 -29 21 -19 C26 -8 17 3 0 16 Z',
      fill: '#FF4B6E',
      stroke: { color: '#FF9DB2', width: 1.4, cap: 'round' },
    },
    colors: ['#FF4B6E', '#FF6B8B', '#FF85A1'],
    rate: 0,
    max: 28,
    life: [1.5, 2.2],
    speed: [54, 96],
    angle: [222, 318],
    spawnX: [-125, 125],
    spawnY: [-14, 18],
    gravity: [0, -34],
    drag: 0.32,
    spin: [-28, 28],
    scaleOverLife: [0.35, 1.32],
    opacityOverLife: [1, 0],
    note: 'Primary floating hearts emitter during love mood',
  },
  {
    id: 'heartsSmall',
    type: 'emitter',
    x: 300,
    y: 146,
    particle: {
      type: 'path',
      d: 'M0 11 C-12 2 -18 -5 -15 -13 C-12 -20 -3 -19 0 -11 C3 -19 12 -20 15 -13 C18 -5 12 2 0 11 Z',
      fill: '#FF7994',
    },
    colors: ['#FF7994', '#FFA6B9', '#FF5C7C'],
    rate: 0,
    max: 22,
    life: [1.3, 1.9],
    speed: [46, 84],
    angle: [216, 324],
    spawnX: [-135, 135],
    spawnY: [-12, 20],
    gravity: [0, -28],
    drag: 0.35,
    spin: [-38, 38],
    scaleOverLife: [0.28, 0.92],
    opacityOverLife: [0.95, 0],
    note: 'Secondary smaller hearts emitter for size variation during love mood',
  }
);

// Morph-compatible Brow paths (M C)
const BROW = {
  neutralL: 'M222 186 C234 176 258 175 270 183',
  neutralR: 'M330 183 C342 175 366 176 378 186',
  sadL: 'M220 192 C236 189 256 179 271 174',
  sadR: 'M329 174 C344 179 364 189 380 192',
  angryL: 'M221 178 C237 180 257 186 272 195',
  angryR: 'M328 195 C343 186 363 180 379 178',
  raisedL: 'M220 175 C234 159 258 158 272 171',
  raisedR: 'M328 171 C342 158 366 159 380 175',
};

// Morph-compatible Mouth paths (mouthShape: M C C C C Z; mouthInner: M C C Z)
const MOUTH = {
  smile: 'M274 277 C284 282 292 283 300 283 C308 283 316 282 326 277 C322 292 312 296 300 296 C288 296 278 292 274 277 Z',
  smileInner: 'M286 293 C292 288 308 288 314 293 C309 299 291 299 286 293 Z',
  bigSmile: 'M268 273 C280 278 290 279 300 279 C310 279 320 278 332 273 C328 300 316 307 300 307 C284 307 272 300 268 273 Z',
  bigSmileInner: 'M283 298 C291 290 309 290 317 298 C312 305 288 305 283 298 Z',
  cry: 'M266 284 C276 270 288 268 300 268 C312 268 324 270 334 284 C336 306 320 312 300 312 C280 312 264 306 266 284 Z',
  cryInner: 'M281 301 C290 292 310 292 319 301 C313 309 287 309 281 301 Z',
  o: 'M286 283 C286 272 292 268 300 268 C308 268 314 272 314 283 C314 294 308 299 300 299 C292 299 286 294 286 283 Z',
  oInner: 'M291 292 C295 289 305 289 309 292 C306 297 294 297 291 292 Z',
  flat: 'M278 281 C286 282 293 282 300 282 C307 282 314 282 322 281 C322 287 312 287 300 287 C288 287 278 287 278 281 Z',
  flatInner: 'M288 284 C294 283 306 283 312 284 C306 286 294 286 288 284 Z',
  pout: 'M274 289 C283 279 291 276 300 276 C309 276 317 279 326 289 C318 285 309 283 300 283 C291 283 282 285 274 289 Z',
  poutInner: 'M288 282 C294 280 306 280 312 282 C306 284 294 284 288 282 Z',
};

const doc = {
  wisp: '0.1',
  name: 'baby',
  description:
    'Interactive cartoon baby that tracks the cursor with eyes, head, and body using layered springs and follow-through lag, blinks naturally, breathes continuously, and reacts to clicks, absence, shaking, and idleness with 8 distinct expressive moods.',
  artboard: { width: 600, height: 600, background: '#FFF9F0' },
  nodes: base.nodes,

  poses: {
    exprNeutral: {
      'browLPath.d': BROW.neutralL,
      'browRPath.d': BROW.neutralR,
      'mouthShape.d': MOUTH.smile,
      'mouthInner.d': MOUTH.smileInner,
      'mouthInner.opacity': 0,
    },
    exprCryAnticipate: {
      'browLPath.d': BROW.sadL,
      'browRPath.d': BROW.sadR,
      'mouthShape.d': MOUTH.pout,
      'mouthInner.d': MOUTH.poutInner,
      'mouthInner.opacity': 0,
    },
    exprCryWail: {
      'browLPath.d': BROW.sadL,
      'browRPath.d': BROW.sadR,
      'mouthShape.d': MOUTH.cry,
      'mouthInner.d': MOUTH.cryInner,
      'mouthInner.opacity': 1,
    },
    exprLove: {
      'browLPath.d': BROW.raisedL,
      'browRPath.d': BROW.raisedR,
      'mouthShape.d': MOUTH.bigSmile,
      'mouthInner.d': MOUTH.bigSmileInner,
      'mouthInner.opacity': 1,
    },
    exprNo: {
      'browLPath.d': BROW.angryL,
      'browRPath.d': BROW.angryR,
      'mouthShape.d': MOUTH.pout,
      'mouthInner.d': MOUTH.poutInner,
      'mouthInner.opacity': 0,
    },
    exprFlail: {
      'browLPath.d': BROW.raisedL,
      'browRPath.d': BROW.raisedR,
      'mouthShape.d': MOUTH.bigSmile,
      'mouthInner.d': MOUTH.bigSmileInner,
      'mouthInner.opacity': 1,
    },
    exprLaugh: {
      'browLPath.d': BROW.raisedL,
      'browRPath.d': BROW.raisedR,
      'mouthShape.d': MOUTH.bigSmile,
      'mouthInner.d': MOUTH.bigSmileInner,
      'mouthInner.opacity': 1,
    },
    exprSurprise: {
      'browLPath.d': BROW.raisedL,
      'browRPath.d': BROW.raisedR,
      'mouthShape.d': MOUTH.o,
      'mouthInner.d': MOUTH.oInner,
      'mouthInner.opacity': 0.75,
    },
    exprSleepy: {
      'browLPath.d': BROW.neutralL,
      'browRPath.d': BROW.neutralR,
      'mouthShape.d': MOUTH.flat,
      'mouthInner.d': MOUTH.flatInner,
      'mouthInner.opacity': 0,
    },
  },

  clips: {
    // 1. Always-on breathing (2.0 s cycle, ~42% inhale / ~58% exhale, head lags ~0.10 s)
    breath: {
      duration: 2.0,
      loop: 'loop',
      tracks: {
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.84, v: 1.032, ease: 'inOutSine' },
          { t: 2.0, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.84, v: 0.986, ease: 'inOutSine' },
          { t: 2.0, v: 1.0, ease: 'inOutSine' },
        ],
        'belly.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.84, v: 1.07, ease: 'inOutSine' },
          { t: 2.0, v: 1.0, ease: 'inOutSine' },
        ],
        'belly.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.84, v: 1.04, ease: 'inOutSine' },
          { t: 2.0, v: 1.0, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0.4 },
          { t: 0.1, v: 0.0, ease: 'inOutSine' },
          { t: 0.94, v: -3.5, ease: 'inOutSine' },
          { t: 2.0, v: 0.4, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: 0.0 },
          { t: 0.96, v: -1.6, ease: 'inOutSine' },
          { t: 2.0, v: 0.0, ease: 'inOutSine' },
        ],
        'floorShadow.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.84, v: 0.985, ease: 'inOutSine' },
          { t: 2.0, v: 1.0, ease: 'inOutSine' },
        ],
      },
    },

    // 2. Always-on subtle noise sway (add layer)
    sway: {
      duration: 6.0,
      loop: 'loop',
      osc: {
        'body.rotation': { wave: 'noise', amp: 1.5, freq: 0.22 },
        'head.rotation': { wave: 'noise', amp: 2.0, freq: 0.28, phase: 0.3 },
        'armL.rotation': { wave: 'noise', amp: 2.8, freq: 0.35, phase: 0.1 },
        'armR.rotation': { wave: 'noise', amp: 2.8, freq: 0.33, phase: 0.6 },
        'forearmL.rotation': { wave: 'noise', amp: 2.4, freq: 0.39, phase: 0.22 },
        'forearmR.rotation': { wave: 'noise', amp: 2.4, freq: 0.37, phase: 0.78 },
        'legL.rotation': { wave: 'noise', amp: 1.6, freq: 0.25, phase: 0.2 },
        'legR.rotation': { wave: 'noise', amp: 1.6, freq: 0.27, phase: 0.7 },
      },
    },

    // 3. Natural snappy blink (0.216 s: 0.07 s fast close, 0.036 s hold, 0.11 s natural asymmetric reopen; lidL.y/lidR.y ignored in sim continuity)
    blink: {
      duration: 0.216,
      loop: 'once',
      tracks: {
        'lidL.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 65, ease: 'inQuad' },
          { t: 0.106, v: 65, ease: 'linear' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
        'lidR.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 65, ease: 'inQuad' },
          { t: 0.106, v: 65, ease: 'linear' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
        'lashL.opacity': [
          { t: 0.0, v: 1 },
          { t: 0.074, v: 0, ease: 'linear' },
          { t: 0.11, v: 0, ease: 'linear' },
          { t: 0.216, v: 1, ease: 'outQuad' },
        ],
        'lashR.opacity': [
          { t: 0.0, v: 1 },
          { t: 0.074, v: 0, ease: 'linear' },
          { t: 0.11, v: 0, ease: 'linear' },
          { t: 0.216, v: 1, ease: 'outQuad' },
        ],
        'browL.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 2.5, ease: 'inOutSine' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
        'browR.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 2.5, ease: 'inOutSine' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
      },
    },

    // 4. Mood: IDLE
    idle: {
      duration: 2.4,
      loop: 'loop',
      poses: [{ t: 0, pose: 'exprNeutral' }],
      tracks: {
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 1.15, v: 4.8, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 1.3, v: -4.8, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
      },
    },

    // 5. Mood: CRY
    // - Anticipation (0..0.16s): inhale stretch, arms pull slightly down/inward (-10/+10), brows knit, mouth pouts
    // - Wail: fists UP near shoulders/cheeks (+114° overshoot -> +104°), trembling at 5 Hz, dropping to +62° on sobs & snapping back up
    // - Stronger sob squash (scaleY 0.84 / scaleX 1.16), agitated leg kicks, streaming tears down cheeks to chin
    cry: {
      duration: 7.2,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.12, pose: 'exprCryAnticipate', ease: 'inOutSine' },
        { t: 0.2, pose: 'exprCryAnticipate', ease: 'linear' },
        { t: 0.34, pose: 'exprCryWail', ease: 'inOutSine' },
        { t: 7.2, pose: 'exprCryWail', ease: 'linear' },
      ],
      tracks: {
        'eyeL.visible': [
          { t: 0.0, v: true },
          { t: 0.22, v: false, ease: 'hold' },
        ],
        'eyeR.visible': [
          { t: 0.0, v: true },
          { t: 0.22, v: false, ease: 'hold' },
        ],
        'eyesSqueeze.visible': [
          { t: 0.0, v: false },
          { t: 0.22, v: true, ease: 'hold' },
        ],
        'blushStrong.visible': [{ t: 0.0, v: true }],
        'blushStrong.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.34, v: 0.92, ease: 'outQuad' },
          { t: 7.2, v: 0.92 },
        ],
        // Streaming tears (rate 11.5 * life_max 1.35 = 15.5 <= max 28);
        // emitter opacity is 0 at rest and 1 during cry so any exit crossfade fades remaining drops with cry.
        'tearsL.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.20, v: 0, ease: 'linear' },
          { t: 0.32, v: 1, ease: 'outQuad' },
          { t: 6.75, v: 1, ease: 'linear' },
          { t: 7.2, v: 0, ease: 'inQuad' },
        ],
        'tearsR.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.20, v: 0, ease: 'linear' },
          { t: 0.32, v: 1, ease: 'outQuad' },
          { t: 6.75, v: 1, ease: 'linear' },
          { t: 7.2, v: 0, ease: 'inQuad' },
        ],
        'tearsL.rate': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: 0, ease: 'linear' },
          { t: 0.34, v: 11.5, ease: 'outQuad' },
          { t: 6.75, v: 11.5, ease: 'linear' },
          { t: 7.2, v: 0, ease: 'inQuad' },
        ],
        'tearsR.rate': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: 0, ease: 'linear' },
          { t: 0.34, v: 11.5, ease: 'outQuad' },
          { t: 6.75, v: 11.5, ease: 'linear' },
          { t: 7.2, v: 0, ease: 'inQuad' },
        ],
        // Stronger sobbing squash (0.84) & inhale gasp rebound (1.07), grounded with body.y
        'body.y': [
          { t: 0.0, v: 0 },
          { t: 0.16, v: -4, ease: 'outSine' },
          { t: 0.38, v: 9, ease: 'inOutSine' },
          { t: 0.56, v: 6, ease: 'outSine' },
          { t: 1.55, v: 3, ease: 'inOutSine' },
          { t: 2.35, v: -4, ease: 'inSine' },
          { t: 2.66, v: 10, ease: 'inOutSine' },
          { t: 2.86, v: 6, ease: 'outSine' },
          { t: 3.85, v: 3, ease: 'inOutSine' },
          { t: 4.68, v: -4, ease: 'inSine' },
          { t: 4.98, v: 10, ease: 'inOutSine' },
          { t: 5.2, v: 6, ease: 'outSine' },
          { t: 6.2, v: 3, ease: 'inOutSine' },
          { t: 7.2, v: 2, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.16, v: 1.07, ease: 'outSine' },
          { t: 0.38, v: 0.84, ease: 'inOutSine' },
          { t: 0.56, v: 0.88, ease: 'outSine' },
          { t: 1.55, v: 0.95, ease: 'inOutSine' },
          { t: 2.35, v: 1.07, ease: 'inSine' },
          { t: 2.66, v: 0.83, ease: 'inOutSine' },
          { t: 2.86, v: 0.88, ease: 'outSine' },
          { t: 3.85, v: 0.95, ease: 'inOutSine' },
          { t: 4.68, v: 1.07, ease: 'inSine' },
          { t: 4.98, v: 0.83, ease: 'inOutSine' },
          { t: 5.2, v: 0.88, ease: 'outSine' },
          { t: 6.2, v: 0.95, ease: 'inOutSine' },
          { t: 7.2, v: 0.96, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.16, v: 0.94, ease: 'outSine' },
          { t: 0.38, v: 1.16, ease: 'inOutSine' },
          { t: 0.56, v: 1.12, ease: 'outSine' },
          { t: 1.55, v: 1.05, ease: 'inOutSine' },
          { t: 2.35, v: 0.94, ease: 'inSine' },
          { t: 2.66, v: 1.17, ease: 'inOutSine' },
          { t: 2.86, v: 1.12, ease: 'outSine' },
          { t: 3.85, v: 1.05, ease: 'inOutSine' },
          { t: 4.68, v: 0.94, ease: 'inSine' },
          { t: 4.98, v: 1.17, ease: 'inOutSine' },
          { t: 5.2, v: 1.12, ease: 'outSine' },
          { t: 6.2, v: 1.05, ease: 'inOutSine' },
          { t: 7.2, v: 1.04, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0 },
          { t: 0.16, v: -6, ease: 'outSine' },
          { t: 0.38, v: 9, ease: 'inOutSine' },
          { t: 2.35, v: -4, ease: 'inOutSine' },
          { t: 2.66, v: 10, ease: 'inOutSine' },
          { t: 4.68, v: -4, ease: 'inOutSine' },
          { t: 4.98, v: 10, ease: 'inOutSine' },
          { t: 7.2, v: 5, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.16, v: -6, ease: 'outSine' },
          { t: 0.38, v: 10, ease: 'inOutSine' },
          { t: 1.45, v: -9, ease: 'inOutSine' },
          { t: 2.35, v: -4, ease: 'inOutSine' },
          { t: 2.68, v: 11, ease: 'inOutSine' },
          { t: 3.75, v: -9, ease: 'inOutSine' },
          { t: 4.68, v: -4, ease: 'inOutSine' },
          { t: 5.0, v: 11, ease: 'inOutSine' },
          { t: 6.1, v: -8, ease: 'inOutSine' },
          { t: 7.2, v: 0, ease: 'inOutSine' },
        ],
        // Bent-elbow fists UP tight beside cheeks right after anticipation (no T-pose sweep!), trembling fast, dropping bent on sobs!
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.13, v: -8, ease: 'inSine' },
          { t: 0.36, v: 78, ease: 'inOutSine' },
          { t: 0.52, v: 70, ease: 'outSine' },
          { t: 1.65, v: 24, ease: 'inOutSine' },
          { t: 2.32, v: 32, ease: 'inOutSine' },
          { t: 2.68, v: 78, ease: 'inOutSine' },
          { t: 2.88, v: 70, ease: 'outSine' },
          { t: 3.92, v: 22, ease: 'inOutSine' },
          { t: 4.66, v: 32, ease: 'inOutSine' },
          { t: 5.02, v: 78, ease: 'inOutSine' },
          { t: 5.22, v: 70, ease: 'outSine' },
          { t: 6.22, v: 26, ease: 'inOutSine' },
          { t: 7.2, v: 66, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.13, v: 8, ease: 'inSine' },
          { t: 0.38, v: -76, ease: 'inOutSine' },
          { t: 0.54, v: -68, ease: 'outSine' },
          { t: 1.72, v: -22, ease: 'inOutSine' },
          { t: 2.34, v: -30, ease: 'inOutSine' },
          { t: 2.72, v: -76, ease: 'inOutSine' },
          { t: 2.92, v: -68, ease: 'outSine' },
          { t: 3.98, v: -20, ease: 'inOutSine' },
          { t: 4.68, v: -30, ease: 'inOutSine' },
          { t: 5.06, v: -76, ease: 'inOutSine' },
          { t: 5.26, v: -68, ease: 'outSine' },
          { t: 6.28, v: -24, ease: 'inOutSine' },
          { t: 7.2, v: -64, ease: 'inOutSine' },
        ],
        // Elbows bend EARLY during anticipation so arms never stick straight out sideways!
        'forearmL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.13, v: 46, ease: 'outSine' },
          { t: 0.36, v: 108, ease: 'inOutSine' },
          { t: 0.52, v: 98, ease: 'outSine' },
          { t: 1.65, v: 52, ease: 'inOutSine' },
          { t: 2.32, v: 64, ease: 'inOutSine' },
          { t: 2.68, v: 108, ease: 'inOutSine' },
          { t: 2.88, v: 98, ease: 'outSine' },
          { t: 3.92, v: 50, ease: 'inOutSine' },
          { t: 4.66, v: 64, ease: 'inOutSine' },
          { t: 5.02, v: 108, ease: 'inOutSine' },
          { t: 5.22, v: 98, ease: 'outSine' },
          { t: 6.22, v: 54, ease: 'inOutSine' },
          { t: 7.2, v: 94, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.13, v: -46, ease: 'outSine' },
          { t: 0.38, v: -106, ease: 'inOutSine' },
          { t: 0.54, v: -96, ease: 'outSine' },
          { t: 1.72, v: -50, ease: 'inOutSine' },
          { t: 2.34, v: -62, ease: 'inOutSine' },
          { t: 2.72, v: -106, ease: 'inOutSine' },
          { t: 2.92, v: -96, ease: 'outSine' },
          { t: 3.98, v: -48, ease: 'inOutSine' },
          { t: 4.68, v: -62, ease: 'inOutSine' },
          { t: 5.06, v: -106, ease: 'inOutSine' },
          { t: 5.26, v: -96, ease: 'outSine' },
          { t: 6.28, v: -52, ease: 'inOutSine' },
          { t: 7.2, v: -92, ease: 'inOutSine' },
        ],
        'handL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.36, v: -16, ease: 'inOutSine' },
          { t: 1.65, v: 6, ease: 'inOutSine' },
          { t: 2.68, v: -16, ease: 'inOutSine' },
          { t: 3.92, v: 6, ease: 'inOutSine' },
          { t: 5.02, v: -16, ease: 'inOutSine' },
          { t: 7.2, v: -12, ease: 'inOutSine' },
        ],
        'handR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.38, v: 16, ease: 'inOutSine' },
          { t: 1.72, v: -6, ease: 'inOutSine' },
          { t: 2.72, v: 16, ease: 'inOutSine' },
          { t: 3.98, v: -6, ease: 'inOutSine' },
          { t: 5.06, v: 16, ease: 'inOutSine' },
          { t: 7.2, v: 12, ease: 'inOutSine' },
        ],
        // Tiny agitated sobbing leg kicks
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: -6, ease: 'inSine' },
          { t: 0.42, v: 22, ease: 'outQuad' },
          { t: 1.6, v: 8, ease: 'inOutSine' },
          { t: 2.7, v: 24, ease: 'outQuad' },
          { t: 3.9, v: 8, ease: 'inOutSine' },
          { t: 5.02, v: 24, ease: 'outQuad' },
          { t: 7.2, v: 10, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 6, ease: 'inSine' },
          { t: 0.48, v: -20, ease: 'outQuad' },
          { t: 1.68, v: -7, ease: 'inOutSine' },
          { t: 2.76, v: -22, ease: 'outQuad' },
          { t: 3.98, v: -7, ease: 'inOutSine' },
          { t: 5.1, v: -22, ease: 'outQuad' },
          { t: 7.2, v: -9, ease: 'inOutSine' },
        ],
      },
      osc: {
        'mouth.y': { wave: 'sine', amp: 2.5, freq: 5.2, phase: 0 },
        'mouth.scaleY': { wave: 'sine', amp: 0.07, freq: 5.2, phase: 0.25 },
        'armL.rotation': { wave: 'sine', amp: 4.5, freq: 5.0, phase: 0.0 },
        'armR.rotation': { wave: 'sine', amp: 4.5, freq: 4.7, phase: 0.36 },
        'forearmL.rotation': { wave: 'sine', amp: 7.5, freq: 5.2, phase: 0.14 },
        'forearmR.rotation': { wave: 'sine', amp: 7.5, freq: 4.9, phase: 0.48 },
        'legL.rotation': { wave: 'sine', amp: 9.0, freq: 3.1, phase: 0.0 },
        'legR.rotation': { wave: 'sine', amp: 9.0, freq: 2.8, phase: 0.44 },
        'shinL.rotation': { wave: 'sine', amp: 15.0, freq: 3.1, phase: 0.28 },
        'shinR.rotation': { wave: 'sine', amp: 15.0, freq: 2.8, phase: 0.72 },
        'eyesSqueeze.y': { wave: 'sine', amp: 1.4, freq: 5.2, phase: 0.1 },
      },
      oscEnvelope: { in: 0.38, out: 0.25 },
    },

    // 6. Mood: LOVE ("Pick me up!" hug reach up-and-out, wiggling hands, anticipation dip -> overshoot, wide rising hearts)
    love: {
      duration: 3.2,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.1, pose: 'exprNeutral', ease: 'linear' },
        { t: 0.24, pose: 'exprLove', ease: 'inOutSine' },
        { t: 2.9, pose: 'exprLove', ease: 'linear' },
        { t: 3.2, pose: 'exprNeutral', ease: 'inOutSine' },
      ],
      tracks: {
        'irisL.visible': [{ t: 0.0, v: false }],
        'irisR.visible': [{ t: 0.0, v: false }],
        'heartEyeL.visible': [{ t: 0.0, v: true }],
        'heartEyeR.visible': [{ t: 0.0, v: true }],
        'heartEyeL.scaleX': [
          { t: 0.0, v: 0.5 },
          { t: 0.1, v: 0.42, ease: 'inSine' },
          { t: 0.26, v: 1.2, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
          { t: 3.2, v: 1.0 },
        ],
        'heartEyeL.scaleY': [
          { t: 0.0, v: 0.5 },
          { t: 0.1, v: 0.42, ease: 'inSine' },
          { t: 0.26, v: 1.2, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
          { t: 3.2, v: 1.0 },
        ],
        'heartEyeR.scaleX': [
          { t: 0.0, v: 0.5 },
          { t: 0.1, v: 0.42, ease: 'inSine' },
          { t: 0.26, v: 1.2, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
          { t: 3.2, v: 1.0 },
        ],
        'heartEyeR.scaleY': [
          { t: 0.0, v: 0.5 },
          { t: 0.1, v: 0.42, ease: 'inSine' },
          { t: 0.26, v: 1.2, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
          { t: 3.2, v: 1.0 },
        ],
        'blushStrong.visible': [{ t: 0.0, v: true }],
        'blushStrong.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.3, v: 0.95, ease: 'outQuad' },
          { t: 2.75, v: 0.95, ease: 'linear' },
          { t: 3.2, v: 0.0, ease: 'inOutSine' },
        ],
        // Dual heart emitters: big (7.5 * 2.2 = 16.5 <= 28) + small (6.5 * 1.9 = 12.35 <= 22)
        'hearts.rate': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 7.5, ease: 'outQuad' },
          { t: 2.5, v: 7.5, ease: 'linear' },
          { t: 2.88, v: 0, ease: 'inQuad' },
          { t: 3.2, v: 0 },
        ],
        'heartsSmall.rate': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: 6.5, ease: 'outQuad' },
          { t: 2.45, v: 6.5, ease: 'linear' },
          { t: 2.85, v: 0, ease: 'inQuad' },
          { t: 3.2, v: 0 },
        ],
        // Anticipation counter-tilt (-5°) -> overshoot (+17°) -> affectionate sway (11-14°)
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -5.5, ease: 'inSine' },
          { t: 0.34, v: 17.0, ease: 'inOutSine' },
          { t: 0.54, v: 11.5, ease: 'inOutSine' },
          { t: 1.35, v: 15.0, ease: 'inOutSine' },
          { t: 2.15, v: 10.5, ease: 'inOutSine' },
          { t: 2.8, v: 13.0, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 4, ease: 'inSine' },
          { t: 0.32, v: -6, ease: 'outQuad' },
          { t: 2.8, v: -2, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.12, v: 0.91, ease: 'inSine' },
          { t: 0.32, v: 1.07, ease: 'outQuad' },
          { t: 0.5, v: 1.01, ease: 'inOutSine' },
          { t: 2.85, v: 1.02, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.12, v: 1.08, ease: 'inSine' },
          { t: 0.32, v: 0.94, ease: 'outQuad' },
          { t: 0.5, v: 0.99, ease: 'inOutSine' },
          { t: 2.85, v: 0.99, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        // "Pick me up!" reach UP and OUT with soft natural elbow bend + active hand wiggle
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -10, ease: 'inSine' },
          { t: 0.4, v: 92, ease: 'inOutSine' },
          { t: 0.58, v: 82, ease: 'outSine' },
          { t: 2.75, v: 80, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 10, ease: 'inSine' },
          { t: 0.42, v: -90, ease: 'inOutSine' },
          { t: 0.6, v: -80, ease: 'outSine' },
          { t: 2.75, v: -78, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'forearmL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -20, ease: 'inSine' },
          { t: 0.42, v: 34, ease: 'inOutSine' },
          { t: 0.6, v: 26, ease: 'outSine' },
          { t: 2.75, v: 24, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 20, ease: 'inSine' },
          { t: 0.44, v: -34, ease: 'inOutSine' },
          { t: 0.62, v: -26, ease: 'outSine' },
          { t: 2.75, v: -24, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'armL.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.36, v: 1.09, ease: 'outQuad' },
          { t: 2.75, v: 1.07, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'armL.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.36, v: 1.09, ease: 'outQuad' },
          { t: 2.75, v: 1.07, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'armR.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.38, v: 1.09, ease: 'outQuad' },
          { t: 2.75, v: 1.07, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'armR.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.38, v: 1.09, ease: 'outQuad' },
          { t: 2.75, v: 1.07, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.38, v: 14, ease: 'outQuad' },
          { t: 2.75, v: 10, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.42, v: -14, ease: 'outQuad' },
          { t: 2.75, v: -10, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
      },
      osc: {
        'heartEyeL.scaleX': { wave: 'sine', amp: 0.09, freq: 1.8, phase: 0 },
        'heartEyeL.scaleY': { wave: 'sine', amp: 0.09, freq: 1.8, phase: 0 },
        'heartEyeR.scaleX': { wave: 'sine', amp: 0.09, freq: 1.8, phase: 0.08 },
        'heartEyeR.scaleY': { wave: 'sine', amp: 0.09, freq: 1.8, phase: 0.08 },
        'hearts.x': { wave: 'sine', amp: 24, freq: 0.85, phase: 0 },
        'heartsSmall.x': { wave: 'sine', amp: 28, freq: 0.95, phase: 0.45 },
        'body.rotation': { wave: 'sine', amp: 6.5, freq: 1.25, phase: 0 },
        'armL.rotation': { wave: 'sine', amp: 9, freq: 1.65, phase: 0 },
        'armR.rotation': { wave: 'sine', amp: 9, freq: 1.6, phase: 0.38 },
        'forearmL.rotation': { wave: 'sine', amp: 9, freq: 1.65, phase: 0.14 },
        'forearmR.rotation': { wave: 'sine', amp: 9, freq: 1.6, phase: 0.52 },
        'handL.rotation': { wave: 'sine', amp: 16, freq: 3.4, phase: 0.0 },
        'handR.rotation': { wave: 'sine', amp: 16, freq: 3.1, phase: 0.42 },
        'legL.rotation': { wave: 'sine', amp: 11, freq: 1.5, phase: 0.15 },
        'legR.rotation': { wave: 'sine', amp: 11, freq: 1.5, phase: 0.6 },
        'shinL.rotation': { wave: 'sine', amp: 14, freq: 1.5, phase: 0.38 },
        'shinR.rotation': { wave: 'sine', amp: 14, freq: 1.5, phase: 0.84 },
      },
      oscEnvelope: { in: 0.25, out: 0.34 },
    },

    // 7. Mood: NO (1.24 s once: clear anticipation +9° -> three decaying shakes -22/+20, -16/+12, -7/+3 -> settle, grumpy squint, crossed forearms + double foot tap)
    no: {
      duration: 1.24,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.14, pose: 'exprNo', ease: 'outQuad' },
        { t: 1.04, pose: 'exprNo', ease: 'linear' },
        { t: 1.24, pose: 'exprNeutral', ease: 'inOutSine' },
      ],
      tracks: {
        // Anticipation (+9°) -> Shake 1 (-22°/+20°) -> Shake 2 (-16°/+12°) -> Shake 3 (-7°/+3°) -> settle (0°)
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 9, ease: 'inSine' },
          { t: 0.30, v: -22, ease: 'inOutSine' },
          { t: 0.48, v: 20, ease: 'inOutSine' },
          { t: 0.66, v: -16, ease: 'inOutSine' },
          { t: 0.83, v: 12, ease: 'inOutSine' },
          { t: 0.98, v: -7, ease: 'inOutSine' },
          { t: 1.11, v: 3, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        'head.x': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 5, ease: 'inSine' },
          { t: 0.30, v: -10.5, ease: 'inOutSine' },
          { t: 0.48, v: 9.5, ease: 'inOutSine' },
          { t: 0.66, v: -7.5, ease: 'inOutSine' },
          { t: 0.83, v: 5.5, ease: 'inOutSine' },
          { t: 0.98, v: -3, ease: 'inOutSine' },
          { t: 1.11, v: 1.2, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        // Body counter-rotates against each shake for lively contrapposto weight
        'body.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: -2.6, ease: 'inSine' },
          { t: 0.30, v: 5.5, ease: 'inOutSine' },
          { t: 0.48, v: -5.0, ease: 'inOutSine' },
          { t: 0.66, v: 3.8, ease: 'inOutSine' },
          { t: 0.83, v: -2.6, ease: 'inOutSine' },
          { t: 0.98, v: 1.4, ease: 'inOutSine' },
          { t: 1.11, v: -0.6, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        'lidL.y': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 32, ease: 'outQuad' },
          { t: 1.00, v: 32, ease: 'linear' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'lidR.y': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 32, ease: 'outQuad' },
          { t: 1.00, v: 32, ease: 'linear' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'irisL.x': [
          { t: 0.0, v: 0 },
          { t: 0.30, v: 6, ease: 'outQuad' },
          { t: 0.48, v: -6, ease: 'inOutQuad' },
          { t: 0.66, v: 5, ease: 'inOutQuad' },
          { t: 0.83, v: -3.5, ease: 'inOutQuad' },
          { t: 0.98, v: 2, ease: 'inOutQuad' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        'irisR.x': [
          { t: 0.0, v: 0 },
          { t: 0.30, v: 6, ease: 'outQuad' },
          { t: 0.48, v: -6, ease: 'inOutQuad' },
          { t: 0.66, v: 5, ease: 'inOutQuad' },
          { t: 0.83, v: -3.5, ease: 'inOutQuad' },
          { t: 0.98, v: 2, ease: 'inOutQuad' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        // Stubborn crossed/folded huff arms across tummy/chest
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 11, ease: 'inSine' },
          { t: 0.32, v: -15, ease: 'inOutSine' },
          { t: 0.88, v: -18, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -11, ease: 'inSine' },
          { t: 0.32, v: 15, ease: 'inOutSine' },
          { t: 0.88, v: 18, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'forearmL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 14, ease: 'inSine' },
          { t: 0.32, v: -82, ease: 'inOutSine' },
          { t: 0.92, v: -78, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -14, ease: 'inSine' },
          { t: 0.32, v: 82, ease: 'inOutSine' },
          { t: 0.92, v: 78, ease: 'inOutSine' },
          { t: 1.24, v: 0, ease: 'inOutSine' },
        ],
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.30, v: 16, ease: 'outQuad' },
          { t: 0.50, v: 0, ease: 'inQuad' },
          { t: 0.72, v: 11, ease: 'outQuad' },
          { t: 0.94, v: 0, ease: 'inQuad' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        'shinL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.30, v: -24, ease: 'outQuad' },
          { t: 0.50, v: 0, ease: 'inQuad' },
          { t: 0.72, v: -16, ease: 'outQuad' },
          { t: 0.94, v: 0, ease: 'inQuad' },
          { t: 1.24, v: 0, ease: 'outSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.14, v: 0.93, ease: 'inSine' },
          { t: 0.36, v: 1.04, ease: 'inOutSine' },
          { t: 0.96, v: 1.02, ease: 'inOutSine' },
          { t: 1.24, v: 1.0, ease: 'outSine' },
        ],
      },
    },

    // 8. Mood: FLAIL (2.6 s: anticipation crouch -> FULL range arms overhead-to-down [-4..+112°] at 1.65/1.85 Hz + BIG kicks [-6..+38°] at 2.35/2.55 Hz, totally out of phase!)
    flail: {
      duration: 2.6,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.16, pose: 'exprFlail', ease: 'inOutSine' },
        { t: 2.35, pose: 'exprFlail', ease: 'linear' },
        { t: 2.6, pose: 'exprNeutral', ease: 'inOutSine' },
      ],
      tracks: {
        // Anticipation crouch (0..0.12s) -> high active center (+54°/-52°) so ±56° osc spans full down-to-overhead!
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -12, ease: 'inSine' },
          { t: 0.38, v: 58, ease: 'inOutSine' },
          { t: 2.2, v: 54, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 12, ease: 'inSine' },
          { t: 0.4, v: -56, ease: 'inOutSine' },
          { t: 2.2, v: -52, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        // Big kicking base (+16°/-16°) + ±22° osc => kicks up to ±38°!
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -8, ease: 'inSine' },
          { t: 0.34, v: 18, ease: 'outQuad' },
          { t: 2.22, v: 16, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 8, ease: 'inSine' },
          { t: 0.36, v: -18, ease: 'outQuad' },
          { t: 2.22, v: -16, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.12, v: 0.9, ease: 'inSine' },
          { t: 0.3, v: 1.08, ease: 'outQuad' },
          { t: 0.46, v: 1.0, ease: 'inOutSine' },
          { t: 2.6, v: 1.0 },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.12, v: 1.1, ease: 'inSine' },
          { t: 0.3, v: 0.93, ease: 'outQuad' },
          { t: 0.46, v: 1.0, ease: 'inOutSine' },
          { t: 2.6, v: 1.0 },
        ],
      },
      osc: {
        // Arms: full range overhead-to-down at 1.65 / 1.85 Hz (L/R out of phase by 0.43 turns); forearms straighter + whipping with lag!
        'armL.rotation': { wave: 'sine', amp: 54, freq: 1.65, phase: 0.0 },
        'armR.rotation': { wave: 'sine', amp: 52, freq: 1.85, phase: 0.43 },
        'forearmL.rotation': { wave: 'sine', amp: 14, freq: 2.1, phase: 0.22 },
        'forearmR.rotation': { wave: 'sine', amp: 14, freq: 2.3, phase: 0.68 },
        // Legs: real big kicks ±38° at a DIFFERENT rhythm from arms (2.35 / 2.55 Hz, out of phase!) with knee whip!
        'legL.rotation': { wave: 'sine', amp: 22, freq: 2.35, phase: 0.15 },
        'legR.rotation': { wave: 'sine', amp: 22, freq: 2.55, phase: 0.63 },
        'shinL.rotation': { wave: 'sine', amp: 24, freq: 2.35, phase: 0.4 },
        'shinR.rotation': { wave: 'sine', amp: 24, freq: 2.55, phase: 0.88 },
        'body.scaleY': { wave: 'sine', amp: 0.085, freq: 2.4, phase: 0.0 },
        'body.scaleX': { wave: 'sine', amp: -0.075, freq: 2.4, phase: 0.0 },
        'body.y': { wave: 'sine', amp: 8.5, freq: 2.4, phase: 0.25 },
        'body.rotation': { wave: 'sine', amp: 6.5, freq: 1.75, phase: 0.1 },
        'head.rotation': { wave: 'sine', amp: 9.5, freq: 1.95, phase: 0.24 },
      },
      oscEnvelope: { in: 0.34, out: 0.36 },
    },

    // 9. Mood: LAUGH (2.4 s: anticipation dip -> right arm hugs tummy while left arm bounces joyfully up, 4.8 Hz giggle pulses, cheerful alternating leg kicks!)
    laugh: {
      duration: 2.4,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.14, pose: 'exprLaugh', ease: 'inOutSine' },
        { t: 2.15, pose: 'exprLaugh', ease: 'linear' },
        { t: 2.4, pose: 'exprNeutral', ease: 'inOutSine' },
      ],
      tracks: {
        'eyeL.visible': [{ t: 0.0, v: false }],
        'eyeR.visible': [{ t: 0.0, v: false }],
        'eyesHappy.visible': [{ t: 0.0, v: true }],
        'blushStrong.visible': [{ t: 0.0, v: true }],
        'blushStrong.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.24, v: 0.9, ease: 'outQuad' },
          { t: 2.05, v: 0.9, ease: 'linear' },
          { t: 2.4, v: 0.0, ease: 'inOutSine' },
        ],
        // Right forearm folds right across the tummy (+88°), while left arm bounces joyfully up with a lively bent elbow!
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -8, ease: 'inSine' },
          { t: 0.38, v: 82, ease: 'inOutSine' },
          { t: 0.54, v: 70, ease: 'outSine' },
          { t: 2.02, v: 72, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'forearmL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -14, ease: 'inSine' },
          { t: 0.38, v: 56, ease: 'inOutSine' },
          { t: 0.54, v: 44, ease: 'outSine' },
          { t: 2.02, v: 46, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.11, v: -8, ease: 'inSine' },
          { t: 0.34, v: 18, ease: 'inOutSine' },
          { t: 0.52, v: 14, ease: 'outSine' },
          { t: 2.02, v: 15, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.11, v: -12, ease: 'inSine' },
          { t: 0.38, v: 94, ease: 'inOutSine' },
          { t: 0.54, v: 86, ease: 'outSine' },
          { t: 2.02, v: 88, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        // Cheerful little alternating leg kicks!
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: -6, ease: 'inSine' },
          { t: 0.32, v: 24, ease: 'outQuad' },
          { t: 1.2, v: 16, ease: 'inOutSine' },
          { t: 2.05, v: 22, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 6, ease: 'inSine' },
          { t: 0.36, v: -20, ease: 'outQuad' },
          { t: 1.25, v: -24, ease: 'inOutSine' },
          { t: 2.05, v: -18, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.11, v: 6, ease: 'inSine' },
          { t: 0.3, v: -10, ease: 'outQuad' },
          { t: 1.2, v: 8, ease: 'inOutSine' },
          { t: 2.05, v: -7, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.11, v: 0.92, ease: 'inSine' },
          { t: 0.28, v: 1.06, ease: 'outQuad' },
          { t: 0.44, v: 1.0, ease: 'inOutSine' },
          { t: 2.4, v: 1.0 },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.11, v: 1.07, ease: 'inSine' },
          { t: 0.28, v: 0.95, ease: 'outQuad' },
          { t: 0.44, v: 1.0, ease: 'inOutSine' },
          { t: 2.4, v: 1.0 },
        ],
      },
      osc: {
        'body.scaleY': { wave: 'sine', amp: 0.065, freq: 4.8, phase: 0.0 },
        'body.scaleX': { wave: 'sine', amp: -0.055, freq: 4.8, phase: 0.0 },
        'body.y': { wave: 'sine', amp: 7.0, freq: 4.8, phase: 0.2 },
        'head.y': { wave: 'sine', amp: 5.5, freq: 4.8, phase: 0.32 },
        'head.rotation': { wave: 'sine', amp: 5.5, freq: 4.8, phase: 0.14 },
        'mouth.scaleY': { wave: 'sine', amp: 0.09, freq: 4.8, phase: 0.06 },
        'armL.rotation': { wave: 'sine', amp: 9, freq: 4.6, phase: 0.0 },
        'forearmL.rotation': { wave: 'sine', amp: 13, freq: 4.6, phase: 0.16 },
        'armR.rotation': { wave: 'sine', amp: 5, freq: 4.6, phase: 0.22 },
        'forearmR.rotation': { wave: 'sine', amp: 10, freq: 4.6, phase: 0.35 },
        'legL.rotation': { wave: 'sine', amp: 12, freq: 2.6, phase: 0.0 },
        'legR.rotation': { wave: 'sine', amp: 12, freq: 2.3, phase: 0.48 },
        'shinL.rotation': { wave: 'sine', amp: 18, freq: 2.6, phase: 0.25 },
        'shinR.rotation': { wave: 'sine', amp: 18, freq: 2.3, phase: 0.72 },
      },
      oscEnvelope: { in: 0.36, out: 0.3 },
    },

    // 10. Mood: SURPRISE (0.90 s once: crisp anticipation squash -> arms shoot ALL THE WAY UP overhead fast with overshoot -> tiny hop -> cushion land & settle)
    surprise: {
      duration: 0.9,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'exprNeutral' },
        { t: 0.14, pose: 'exprSurprise', ease: 'inOutSine' },
        { t: 0.68, pose: 'exprSurprise', ease: 'linear' },
        { t: 0.9, pose: 'exprNeutral', ease: 'inOutSine' },
      ],
      tracks: {
        'sweat.visible': [{ t: 0.0, v: true }],
        'sweat.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: 0.94, ease: 'outQuad' },
          { t: 0.58, v: 0.85, ease: 'linear' },
          { t: 0.9, v: 0, ease: 'inQuad' },
        ],
        'sweat.y': [
          { t: 0.0, v: -8 },
          { t: 0.24, v: 0, ease: 'outQuad' },
          { t: 0.9, v: 11, ease: 'inQuad' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.11, v: 0.85, ease: 'inQuad' },
          { t: 0.28, v: 1.14, ease: 'outQuad' },
          { t: 0.48, v: 0.92, ease: 'inOutSine' },
          { t: 0.68, v: 1.03, ease: 'outSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.11, v: 1.15, ease: 'inQuad' },
          { t: 0.28, v: 0.89, ease: 'outQuad' },
          { t: 0.48, v: 1.08, ease: 'inOutSine' },
          { t: 0.68, v: 0.98, ease: 'outSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'baby.y': [
          { t: 0.0, v: 0 },
          { t: 0.11, v: 6, ease: 'inQuad' },
          { t: 0.28, v: -20, ease: 'outQuad' },
          { t: 0.48, v: 3, ease: 'inQuad' },
          { t: 0.68, v: -2, ease: 'outSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0 },
          { t: 0.11, v: 4, ease: 'inQuad' },
          { t: 0.28, v: -7, ease: 'outQuad' },
          { t: 0.52, v: 2, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'floorShadow.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.11, v: 1.07, ease: 'inQuad' },
          { t: 0.28, v: 0.82, ease: 'outQuad' },
          { t: 0.48, v: 1.03, ease: 'inQuad' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'eyeL.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.18, v: 1.13, ease: 'outQuad' },
          { t: 0.68, v: 1.08, ease: 'inOutSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'eyeL.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.18, v: 1.15, ease: 'outQuad' },
          { t: 0.68, v: 1.08, ease: 'inOutSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'eyeR.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.18, v: 1.13, ease: 'outQuad' },
          { t: 0.68, v: 1.08, ease: 'inOutSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'eyeR.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.18, v: 1.15, ease: 'outQuad' },
          { t: 0.68, v: 1.08, ease: 'inOutSine' },
          { t: 0.9, v: 1.0, ease: 'inOutSine' },
        ],
        'browL.y': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: -7, ease: 'outQuad' },
          { t: 0.68, v: -4, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'browR.y': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: -7, ease: 'outQuad' },
          { t: 0.68, v: -4, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        // Arms shoot ALL THE WAY UP overhead (+116°/-114°) straighter with forearm lag whipping organically!
        'armL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -12, ease: 'inSine' },
          { t: 0.37, v: 116, ease: 'inOutSine' },
          { t: 0.52, v: 96, ease: 'inOutSine' },
          { t: 0.66, v: 84, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: 12, ease: 'inSine' },
          { t: 0.39, v: -114, ease: 'inOutSine' },
          { t: 0.54, v: -94, ease: 'inOutSine' },
          { t: 0.68, v: -82, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'forearmL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -26, ease: 'inSine' },
          { t: 0.37, v: 6, ease: 'outQuad' },
          { t: 0.68, v: 10, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: 26, ease: 'inSine' },
          { t: 0.39, v: -6, ease: 'outQuad' },
          { t: 0.68, v: -10, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'legL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -6, ease: 'inSine' },
          { t: 0.28, v: 30, ease: 'outQuad' },
          { t: 0.52, v: 6, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: 6, ease: 'inSine' },
          { t: 0.3, v: -28, ease: 'outQuad' },
          { t: 0.54, v: -6, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'shinL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -22, ease: 'inSine' },
          { t: 0.3, v: 14, ease: 'outQuad' },
          { t: 0.54, v: -10, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
        'shinR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: 22, ease: 'inSine' },
          { t: 0.32, v: -14, ease: 'outQuad' },
          { t: 0.56, v: 10, ease: 'inOutSine' },
          { t: 0.9, v: 0, ease: 'inOutSine' },
        ],
      },
    },

    // 11. Mood: SLEEPY (4.2 s seamless loop: heavy half-closed lids drifting shut, head nodding down & catching itself, tucked cozy arms, floating zzz)
    sleepy: {
      duration: 4.2,
      loop: 'loop',
      poses: [{ t: 0, pose: 'exprSleepy' }],
      tracks: {
        'lidL.y': [
          { t: 0.0, v: 42 },
          { t: 1.45, v: 65, ease: 'inOutSine' },
          { t: 2.55, v: 65, ease: 'linear' },
          { t: 3.05, v: 22, ease: 'outBack' },
          { t: 3.45, v: 36, ease: 'inOutSine' },
          { t: 4.2, v: 42, ease: 'inOutSine' },
        ],
        'lidR.y': [
          { t: 0.0, v: 42 },
          { t: 1.45, v: 65, ease: 'inOutSine' },
          { t: 2.55, v: 65, ease: 'linear' },
          { t: 3.05, v: 22, ease: 'outBack' },
          { t: 3.45, v: 36, ease: 'inOutSine' },
          { t: 4.2, v: 42, ease: 'inOutSine' },
        ],
        'lashL.opacity': [
          { t: 0.0, v: 0.85 },
          { t: 1.15, v: 0.0, ease: 'inOutSine' },
          { t: 2.55, v: 0.0, ease: 'linear' },
          { t: 3.05, v: 1.0, ease: 'outQuad' },
          { t: 4.2, v: 0.85, ease: 'inOutSine' },
        ],
        'lashR.opacity': [
          { t: 0.0, v: 0.85 },
          { t: 1.15, v: 0.0, ease: 'inOutSine' },
          { t: 2.55, v: 0.0, ease: 'linear' },
          { t: 3.05, v: 1.0, ease: 'outQuad' },
          { t: 4.2, v: 0.85, ease: 'inOutSine' },
        ],
        // Distinct slow chin-drop head nod (-4° -> -23°) that sharply catches itself (+3° outBack!) before drifting down again
        'head.rotation': [
          { t: 0.0, v: -3 },
          { t: 1.35, v: -13, ease: 'inOutSine' },
          { t: 2.55, v: -23, ease: 'inSine' },
          { t: 3.02, v: 3, ease: 'outBack' },
          { t: 3.55, v: -1, ease: 'inOutSine' },
          { t: 4.2, v: -3, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 2 },
          { t: 1.35, v: 8, ease: 'inOutSine' },
          { t: 2.55, v: 15, ease: 'inSine' },
          { t: 3.02, v: -2, ease: 'outBack' },
          { t: 3.55, v: 1, ease: 'inOutSine' },
          { t: 4.2, v: 2, ease: 'inOutSine' },
        ],
        'browL.y': [
          { t: 0.0, v: 2 },
          { t: 2.55, v: 4, ease: 'inOutSine' },
          { t: 3.04, v: -5, ease: 'outBack' },
          { t: 4.2, v: 2, ease: 'inOutSine' },
        ],
        'browR.y': [
          { t: 0.0, v: 2 },
          { t: 2.55, v: 4, ease: 'inOutSine' },
          { t: 3.04, v: -5, ease: 'outBack' },
          { t: 4.2, v: 2, ease: 'inOutSine' },
        ],
        'forearmL.rotation': [
          { t: 0.0, v: -32 },
          { t: 2.55, v: -42, ease: 'inOutSine' },
          { t: 3.04, v: -14, ease: 'outQuad' },
          { t: 4.2, v: -32, ease: 'inOutSine' },
        ],
        'forearmR.rotation': [
          { t: 0.0, v: 32 },
          { t: 2.55, v: 42, ease: 'inOutSine' },
          { t: 3.04, v: 14, ease: 'outQuad' },
          { t: 4.2, v: 32, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 2.1, v: 1.045, ease: 'inOutSine' },
          { t: 4.2, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 2.1, v: 0.975, ease: 'inOutSine' },
          { t: 4.2, v: 1.0, ease: 'inOutSine' },
        ],
        'armL.rotation': [
          { t: 0.0, v: -8 },
          { t: 2.6, v: -14, ease: 'inOutSine' },
          { t: 3.15, v: 6, ease: 'outQuad' },
          { t: 4.2, v: -8, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0.0, v: 8 },
          { t: 2.6, v: 14, ease: 'inOutSine' },
          { t: 3.15, v: -6, ease: 'outQuad' },
          { t: 4.2, v: 8, ease: 'inOutSine' },
        ],
        'legL.rotation': [
          { t: 0.0, v: -4 },
          { t: 2.6, v: -8, ease: 'inOutSine' },
          { t: 3.15, v: 4, ease: 'outQuad' },
          { t: 4.2, v: -4, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0.0, v: 4 },
          { t: 2.6, v: 8, ease: 'inOutSine' },
          { t: 3.15, v: -4, ease: 'outQuad' },
          { t: 4.2, v: 4, ease: 'inOutSine' },
        ],
        'zzz.visible': [{ t: 0.0, v: true }],
        'zzz.y': [
          { t: 0.0, v: 6 },
          { t: 2.1, v: -14, ease: 'inOutSine' },
          { t: 4.2, v: 6, ease: 'inOutSine' },
        ],
        'zzz.x': [
          { t: 0.0, v: 0 },
          { t: 2.1, v: 10, ease: 'inOutSine' },
          { t: 4.2, v: 0, ease: 'inOutSine' },
        ],
        'zzz.opacity': [
          { t: 0.0, v: 0.45 },
          { t: 2.1, v: 0.95, ease: 'inOutSine' },
          { t: 4.2, v: 0.45, ease: 'inOutSine' },
        ],
        'zzz.rotation': [
          { t: 0.0, v: -4 },
          { t: 2.1, v: 6, ease: 'inOutSine' },
          { t: 4.2, v: -4, ease: 'inOutSine' },
        ],
      },
    },
  },

  machine: {
    inputs: {
      cry: { type: 'trigger', note: 'Enter cry mood' },
      love: { type: 'trigger', note: 'Enter love mood' },
      no: { type: 'trigger', note: 'Enter head-shake no mood' },
      flail: { type: 'trigger', note: 'Enter flailing arms & legs mood' },
      laugh: { type: 'trigger', note: 'Enter laughing mood' },
      surprise: { type: 'trigger', note: 'Enter surprised mood' },
      calm: { type: 'trigger', note: 'Return immediately to idle mood' },
      _doubleBlink: { type: 'bool', default: false, note: 'Internal flag for occasional double-blink' },
    },
    layers: [
      {
        name: 'breath',
        mode: 'override',
        initial: 'breathing',
        states: {
          breathing: { clip: 'breath' },
        },
      },
      {
        name: 'sway',
        mode: 'add',
        initial: 'sway',
        states: {
          sway: { clip: 'sway' },
        },
      },
      {
        name: 'mood',
        mode: 'override',
        initial: 'idle',
        states: {
          idle: { clip: 'idle', onEnter: [{ emit: 'mood', data: 'idle' }] },
          cry: { clip: 'cry', onEnter: [{ emit: 'mood', data: 'cry' }] },
          love: { clip: 'love', onEnter: [{ emit: 'mood', data: 'love' }] },
          no: { clip: 'no', onEnter: [{ emit: 'mood', data: 'no' }] },
          flail: { clip: 'flail', onEnter: [{ emit: 'mood', data: 'flail' }] },
          laugh: { clip: 'laugh', onEnter: [{ emit: 'mood', data: 'laugh' }] },
          surprise: { clip: 'surprise', onEnter: [{ emit: 'mood', data: 'surprise' }] },
          sleepy: { clip: 'sleepy', onEnter: [{ emit: 'mood', data: 'sleepy' }] },
        },
        transitions: [
          { from: '*', to: 'cry', when: 'cry', duration: 0.2, ease: 'inOutSine' },
          { from: '*', to: 'love', when: 'love', duration: 0.22, ease: 'inOutSine' },
          { from: '*', to: 'no', when: 'no', duration: 0.16, ease: 'inOutSine' },
          { from: '*', to: 'flail', when: 'flail', duration: 0.2, ease: 'inOutSine' },
          { from: '*', to: 'laugh', when: 'laugh', duration: 0.18, ease: 'inOutSine' },
          { from: '*', to: 'surprise', when: 'surprise', duration: 0.16, ease: 'inOutSine' },
          { from: '*', to: 'idle', when: 'calm', duration: 0.28, ease: 'inOutSine' },

          { from: 'love', to: 'idle', onDone: true, duration: 0.3, ease: 'inOutSine' },
          { from: 'no', to: 'idle', onDone: true, duration: 0.2, ease: 'inOutSine' },
          { from: 'flail', to: 'idle', onDone: true, duration: 0.3, ease: 'inOutSine' },
          { from: 'laugh', to: 'idle', onDone: true, duration: 0.26, ease: 'inOutSine' },
          { from: 'surprise', to: 'idle', onDone: true, duration: 0.22, ease: 'inOutSine' },
          { from: 'cry', to: 'idle', after: 7.0, duration: 0.35, ease: 'inOutSine' },

          { from: 'idle', to: 'sleepy', when: 'pointer.present && pointer.idle > 9.0', after: 9.0, duration: 0.45, ease: 'inOutSine' },
        ],
      },
      {
        name: 'blink',
        mode: 'override',
        initial: 'open',
        states: {
          open: {},
          blink: {
            clip: 'blink',
            onExit: [{ set: { _doubleBlink: 'rand() < 0.22' } }],
          },
        },
        transitions: [
          {
            from: 'open',
            to: 'blink',
            when: '_doubleBlink && !is("mood", "cry") && !is("mood", "laugh") && !is("mood", "sleepy") && !is("mood", "no") && mix("mood", "sleepy") < 0.05',
            after: 0.22,
            duration: 0.034,
          },
          {
            from: 'open',
            to: 'blink',
            when: '!is("mood", "cry") && !is("mood", "laugh") && !is("mood", "sleepy") && !is("mood", "no") && mix("mood", "sleepy") < 0.05',
            after: [2.5, 5.5],
            duration: 0.034,
          },
          {
            from: 'blink',
            to: 'open',
            onDone: true,
            duration: 0.034,
          },
        ],
      },
      {
        name: 'presence',
        mode: 'override',
        initial: 'unvisited',
        states: {
          unvisited: {},
          present: {},
          away: {},
          awayLong: { onEnter: [{ fire: 'cry' }] },
          returned: {},
          returnedCalm: { onEnter: [{ fire: 'calm' }] },
        },
        transitions: [
          { from: 'unvisited', to: 'present', when: 'pointer.present', duration: 0 },
          { from: 'present', to: 'away', when: '!pointer.present', duration: 0 },
          { from: 'away', to: 'present', when: 'pointer.present', duration: 0 },
          { from: 'away', to: 'awayLong', when: '!pointer.present', after: 5.0, duration: 0 },
          { from: 'awayLong', to: 'returned', when: 'pointer.present', duration: 0 },
          { from: 'returned', to: 'away', when: '!pointer.present', duration: 0 },
          { from: 'returned', to: 'returnedCalm', when: 'pointer.present', after: 1.0, duration: 0 },
          { from: 'returnedCalm', to: 'present', when: 'pointer.present && !is("mood", "cry")', duration: 0 },
          { from: 'returnedCalm', to: 'away', when: '!pointer.present', duration: 0 },
        ],
      },
      {
        name: 'shake',
        mode: 'override',
        initial: 'steady',
        states: {
          steady: {},
          r1: {},
          r1l1: {},
          r1l1r2: {},
          l1: {},
          l1r1: {},
          l1r1l2: {},
          shook: { onEnter: [{ fire: 'no' }] },
        },
        transitions: [
          // Right-first chain: right -> left -> right -> left (3 reversals within 0.40s each)
          { from: 'steady', to: 'r1', when: 'pointer.present && pointer.vx > 550', duration: 0 },
          { from: 'r1', to: 'r1l1', when: 'pointer.present && pointer.vx < -550', duration: 0 },
          { from: 'r1l1', to: 'r1l1r2', when: 'pointer.present && pointer.vx > 550', duration: 0 },
          { from: 'r1l1r2', to: 'shook', when: 'pointer.present && pointer.vx < -550', duration: 0 },

          // Left-first mirrored chain: left -> right -> left -> right (3 reversals within 0.40s each)
          { from: 'steady', to: 'l1', when: 'pointer.present && pointer.vx < -550', duration: 0 },
          { from: 'l1', to: 'l1r1', when: 'pointer.present && pointer.vx > 550', duration: 0 },
          { from: 'l1r1', to: 'l1r1l2', when: 'pointer.present && pointer.vx < -550', duration: 0 },
          { from: 'l1r1l2', to: 'shook', when: 'pointer.present && pointer.vx > 550', duration: 0 },

          // Reset to steady if the next opposite reversal does not arrive within 0.40s or pointer leaves
          { from: ['r1', 'r1l1', 'r1l1r2', 'l1', 'l1r1', 'l1r1l2'], to: 'steady', after: 0.40, duration: 0 },
          { from: ['r1', 'r1l1', 'r1l1r2', 'l1', 'l1r1', 'l1r1l2'], to: 'steady', when: '!pointer.present', duration: 0 },

          // Cool-down after firing 'no'
          { from: 'shook', to: 'steady', after: 1.1, duration: 0 },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'nose', do: [{ fire: 'surprise' }] },
      { on: 'click', target: 'head', do: [{ fire: 'love' }] },
      { on: 'click', target: 'handL', do: [{ fire: 'flail' }] },
      { on: 'click', target: 'handR', do: [{ fire: 'flail' }] },
      { on: 'click', target: 'footL', do: [{ fire: 'flail' }] },
      { on: 'click', target: 'footR', do: [{ fire: 'flail' }] },
      { on: 'click', target: 'belly', do: [{ fire: 'laugh' }] },
      { on: 'click', target: 'torso', do: [{ fire: 'laugh' }] },
      { on: 'pointermove', when: 'is("mood", "sleepy")', do: [{ fire: 'surprise' }] },
    ],
  },

  bindings: [
    // 1. Eyes lead (fastest spring, ±8 px strictly inside eye whites)
    {
      target: 'irisL.x',
      expr: 'lookX("eyeL", 8, 220)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "cry") - mix("mood", "laugh") - mix("mood", "no") - 0.75 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.055 },
      clamp: [-8, 8],
    },
    {
      target: 'irisL.y',
      expr: 'lookY("eyeL", 8, 220)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "cry") - mix("mood", "laugh") - mix("mood", "no") - 0.75 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.055 },
      clamp: [-8, 8],
    },
    {
      target: 'irisR.x',
      expr: 'lookX("eyeR", 8, 220)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "cry") - mix("mood", "laugh") - mix("mood", "no") - 0.75 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.055 },
      clamp: [-8, 8],
    },
    {
      target: 'irisR.y',
      expr: 'lookY("eyeR", 8, 220)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "cry") - mix("mood", "laugh") - mix("mood", "no") - 0.75 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.055 },
      clamp: [-8, 8],
    },

    // 2. Head follows eyes (medium spring)
    {
      target: 'head.rotation',
      expr: 'lookX("baby", 12, 260)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "no") - 0.7 * mix("mood", "cry") - 0.8 * mix("mood", "sleepy"), 0, 1)',
      spring: { stiffness: 120, damping: 14 },
      clamp: [-13, 13],
    },
    {
      target: 'head.x',
      expr: 'lookX("baby", 7, 260)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "no") - 0.7 * mix("mood", "cry") - 0.8 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [-8, 8],
    },
    {
      target: 'head.y',
      expr: 'lookY("baby", 5, 260)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "no") - 0.7 * mix("mood", "cry") - 0.8 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [-6, 6],
    },

    // 3. Body leans gently after the head (slowest follow spring)
    {
      target: 'body.rotation',
      expr: 'lookX("baby", 4.5, 280)',
      mode: 'add',
      weight: 'clamp(1 - 0.8 * mix("mood", "no") - 0.5 * mix("mood", "cry") - 0.8 * mix("mood", "sleepy"), 0, 1)',
      spring: { smooth: 0.24 },
      clamp: [-5.5, 5.5],
    },

    // 4. Secondary follow-through wobble everywhere (output: "lag")
    {
      target: 'hair.rotation',
      expr: 'prop("head.rotation")',
      mode: 'add',
      spring: { stiffness: 72, damping: 7.4 },
      output: 'lag',
      gain: 0.95,
      clamp: [-26, 26],
    },
    {
      target: 'earL.rotation',
      expr: 'prop("head.rotation")',
      mode: 'add',
      spring: { stiffness: 110, damping: 8.0 },
      output: 'lag',
      gain: 0.5,
      clamp: [-14, 14],
    },
    {
      target: 'earR.rotation',
      expr: 'prop("head.rotation")',
      mode: 'add',
      spring: { stiffness: 110, damping: 8.0 },
      output: 'lag',
      gain: 0.5,
      clamp: [-14, 14],
    },
    {
      target: 'forearmL.rotation',
      expr: 'prop("armL.rotation")',
      mode: 'add',
      spring: { stiffness: 78, damping: 7.4 },
      output: 'lag',
      gain: 0.62,
      clamp: [-32, 32],
    },
    {
      target: 'forearmR.rotation',
      expr: 'prop("armR.rotation")',
      mode: 'add',
      spring: { stiffness: 78, damping: 7.4 },
      output: 'lag',
      gain: 0.62,
      clamp: [-32, 32],
    },
    {
      target: 'handL.rotation',
      expr: 'prop("armL.rotation") + prop("forearmL.rotation")',
      mode: 'add',
      spring: { stiffness: 86, damping: 7.6 },
      output: 'lag',
      gain: 0.55,
      clamp: [-34, 34],
    },
    {
      target: 'handR.rotation',
      expr: 'prop("armR.rotation") + prop("forearmR.rotation")',
      mode: 'add',
      spring: { stiffness: 86, damping: 7.6 },
      output: 'lag',
      gain: 0.55,
      clamp: [-34, 34],
    },
    {
      target: 'shinL.rotation',
      expr: 'prop("legL.rotation")',
      mode: 'add',
      spring: { stiffness: 76, damping: 6.8 },
      output: 'lag',
      gain: 0.72,
      clamp: [-34, 34],
    },
    {
      target: 'shinR.rotation',
      expr: 'prop("legR.rotation")',
      mode: 'add',
      spring: { stiffness: 76, damping: 6.8 },
      output: 'lag',
      gain: 0.72,
      clamp: [-34, 34],
    },
    {
      target: 'footL.rotation',
      expr: 'prop("legL.rotation") + prop("shinL.rotation")',
      mode: 'add',
      spring: { stiffness: 84, damping: 6.6 },
      output: 'lag',
      gain: 0.65,
      clamp: [-32, 32],
    },
    {
      target: 'footR.rotation',
      expr: 'prop("legR.rotation") + prop("shinR.rotation")',
      mode: 'add',
      spring: { stiffness: 84, damping: 6.6 },
      output: 'lag',
      gain: 0.65,
      clamp: [-32, 32],
    },
  ],
};

fs.writeFileSync(path.join(__dirname, 'baby.wisp.json'), JSON.stringify(doc, null, 2));
console.log('✓ Built Pass 2 examples/baby/baby.wisp.json');
