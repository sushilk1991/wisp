import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

writeJson('landing-hero.wisp.json', {
  wisp: '0.1',
  name: 'landing-hero',
  description:
    'Layered alpine-sky landing hero scene (640×360). Features an animated 3-stop linear gradient sky cycling smoothly from twilight through rose-gold dawn and back, 4 depth planes of spring-damped pointer parallax (stars/sun → far peaks → mid valley & floating crystal island → foreground silhouette & glowing bokeh), and an interactive shooting star. Host contract — input: `cycle` (bool, default true, enables continuous sky gradient cycle); trigger: `shoot` (also fired on clicking the scene) streaks a shooting star across the sky and emits `wish`.',
  artboard: { width: 640, height: 360, background: '#0E1328' },
  nodes: [
    // Animated 3-stop linear gradient sky (Wisp 0.1.8)
    {
      id: 'sky',
      type: 'rect',
      cx: 320,
      cy: 180,
      width: 640,
      height: 360,
      fill: {
        type: 'linear',
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 360,
        stops: [
          { offset: 0, color: '#101633' },
          { offset: 0.52, color: '#2B2B5C' },
          { offset: 1, color: '#E87A64' },
        ],
      },
    },

    // PLANE 1 (Far): Stars, glowing sun/moon orb & shooting star
    {
      id: 'planeFar',
      type: 'group',
      origin: [320, 180],
      children: [
        { id: 'starA', type: 'ellipse', cx: 92, cy: 56, rx: 2, ry: 2, fill: '#FFF5D6', opacity: 0.85 },
        { id: 'starB', type: 'ellipse', cx: 184, cy: 38, rx: 1.6, ry: 1.6, fill: '#C8DCFF', opacity: 0.7 },
        { id: 'starC', type: 'ellipse', cx: 296, cy: 48, rx: 2.2, ry: 2.2, fill: '#FFF5D6', opacity: 0.8 },
        { id: 'starD', type: 'ellipse', cx: 454, cy: 42, rx: 1.8, ry: 1.8, fill: '#FFD599', opacity: 0.75 },
        { id: 'starE', type: 'ellipse', cx: 562, cy: 68, rx: 2.2, ry: 2.2, fill: '#FFF5D6', opacity: 0.9 },
        // Celestial sun/horizon glow
        { id: 'sunHalo', type: 'ellipse', origin: [460, 146], cx: 460, cy: 146, rx: 74, ry: 74, fill: '#FFAE70', opacity: 0.22 },
        { id: 'sunCore', type: 'ellipse', origin: [460, 146], cx: 460, cy: 146, rx: 34, ry: 34, fill: '#FFE2A8' },
        // Shooting star streak (trimStart/trimEnd)
        {
          id: 'meteor',
          type: 'path',
          d: 'M120 42 Q260 66 410 124',
          fill: null,
          stroke: { color: '#FFF6D8', width: 3, cap: 'round', trimStart: 0, trimEnd: 0 },
          opacity: 0,
        },
      ],
    },

    // PLANE 2 (Mid-Far): Distant mountain ridge + soft horizon clouds
    {
      id: 'planeMidFar',
      type: 'group',
      origin: [320, 220],
      children: [
        {
          id: 'cloud1',
          type: 'path',
          d: 'M72 132 C72 120 84 114 96 116 C104 104 124 104 132 116 C144 114 156 122 156 132 Z',
          fill: '#FFFFFF33',
        },
        {
          id: 'cloud2',
          type: 'path',
          d: 'M486 114 C486 105 496 100 506 102 C514 92 532 92 540 102 C550 101 560 107 560 114 Z',
          fill: '#FFFFFF2A',
        },
        {
          id: 'farPeaks',
          type: 'path',
          d: 'M-40 360 L-40 232 L78 176 L174 222 L284 158 L398 218 L512 164 L680 226 L680 360 Z',
          fill: '#373568',
        },
      ],
    },

    // PLANE 3 (Mid-Near): Alpine ridge + floating luminous island
    {
      id: 'planeMidNear',
      type: 'group',
      origin: [320, 250],
      children: [
        {
          id: 'midRidge',
          type: 'path',
          d: 'M-50 360 L-50 264 L106 210 L236 266 L364 214 L504 260 L690 206 L690 360 Z',
          fill: '#23244A',
        },
        // Floating glowing glass crystal / Wisp orb hovering over the valley
        {
          id: 'floatingOrb',
          type: 'group',
          origin: [320, 174],
          children: [
            { id: 'orbAura', type: 'ellipse', origin: [320, 174], cx: 320, cy: 174, rx: 56, ry: 56, fill: '#6C7CFF', opacity: 0.2 },
            { id: 'orbRing', type: 'ellipse', origin: [320, 174], cx: 320, cy: 174, rx: 46, ry: 14, rotation: -14, fill: null, stroke: { color: '#9BA8FF', width: 2.2 }, opacity: 0.75 },
            {
              id: 'orbDiamond',
              type: 'path',
              d: 'M320 132 L348 174 L320 216 L292 174 Z',
              fill: {
                type: 'linear',
                x1: 292,
                y1: 132,
                x2: 348,
                y2: 216,
                stops: [
                  { offset: 0, color: '#9BA8FF' },
                  { offset: 0.5, color: '#5B6CFF' },
                  { offset: 1, color: '#38BDF8' },
                ],
              },
              stroke: { color: '#FFFFFF66', width: 1.5, join: 'round' },
            },
            { id: 'orbFacet', type: 'path', d: 'M320 132 L334 174 L320 216 L320 132 Z', fill: '#FFFFFF24' },
          ],
        },
      ],
    },

    // PLANE 4 (Foreground): Dark silhouettes + drifting firefly bokeh
    {
      id: 'planeNear',
      type: 'group',
      origin: [320, 310],
      children: [
        {
          id: 'fgHills',
          type: 'path',
          d: 'M-60 370 L-60 286 C40 264 130 302 228 314 C342 328 456 284 560 270 C618 262 666 274 700 284 L700 370 Z',
          fill: '#121528',
        },
        // Stylized foreground pine silhouettes (left & right framing)
        { id: 'pineL1', type: 'path', d: 'M46 292 L62 246 L78 292 Z', fill: '#0D1020' },
        { id: 'pineL2', type: 'path', d: 'M72 298 L85 262 L98 298 Z', fill: '#0D1020' },
        { id: 'pineR1', type: 'path', d: 'M554 282 L572 232 L590 282 Z', fill: '#0D1020' },
        { id: 'pineR2', type: 'path', d: 'M586 286 L600 248 L614 286 Z', fill: '#0D1020' },
        // Ambient drifting bokeh fireflies
        { id: 'mote1', type: 'ellipse', origin: [148, 256], cx: 148, cy: 256, rx: 4, ry: 4, fill: '#FFE2A8', opacity: 0.7 },
        { id: 'mote2', type: 'ellipse', origin: [262, 274], cx: 262, cy: 274, rx: 3, ry: 3, fill: '#9BA8FF', opacity: 0.65 },
        { id: 'mote3', type: 'ellipse', origin: [448, 252], cx: 448, cy: 252, rx: 4.5, ry: 4.5, fill: '#FFAE70', opacity: 0.72 },
        { id: 'mote4', type: 'ellipse', origin: [516, 224], cx: 516, cy: 224, rx: 2.8, ry: 2.8, fill: '#4CE0D2', opacity: 0.65 },
      ],
    },
  ],
  clips: {
    skyCycle: {
      duration: 6.0,
      loop: 'loop',
      tracks: {
        // Animated 3-stop sky gradient: Twilight -> Rose-Gold Dawn -> Indigo Night -> Twilight
        'sky.fill.stops.0.color': [
          { t: 0, v: '#101633' },
          { t: 2.0, v: '#1B2D5E', ease: 'inOutSine' },
          { t: 4.0, v: '#0A0E22', ease: 'inOutSine' },
          { t: 6.0, v: '#101633', ease: 'inOutSine' },
        ],
        'sky.fill.stops.1.color': [
          { t: 0, v: '#2B2B5C' },
          { t: 2.0, v: '#74487A', ease: 'inOutSine' },
          { t: 4.0, v: '#1C2248', ease: 'inOutSine' },
          { t: 6.0, v: '#2B2B5C', ease: 'inOutSine' },
        ],
        'sky.fill.stops.2.color': [
          { t: 0, v: '#E87A64' },
          { t: 2.0, v: '#FFBE78', ease: 'inOutSine' },
          { t: 4.0, v: '#4A3C78', ease: 'inOutSine' },
          { t: 6.0, v: '#E87A64', ease: 'inOutSine' },
        ],
        'sunCore.y': [
          { t: 0, v: 0 },
          { t: 2.0, v: -28, ease: 'inOutSine' },
          { t: 4.0, v: 26, ease: 'inOutSine' },
          { t: 6.0, v: 0, ease: 'inOutSine' },
        ],
        'sunHalo.y': [
          { t: 0, v: 0 },
          { t: 2.0, v: -28, ease: 'inOutSine' },
          { t: 4.0, v: 26, ease: 'inOutSine' },
          { t: 6.0, v: 0, ease: 'inOutSine' },
        ],
        'sunHalo.scaleX': [
          { t: 0, v: 1 },
          { t: 2.0, v: 1.24, ease: 'inOutSine' },
          { t: 4.0, v: 0.85, ease: 'inOutSine' },
          { t: 6.0, v: 1, ease: 'inOutSine' },
        ],
        'sunHalo.scaleY': [
          { t: 0, v: 1 },
          { t: 2.0, v: 1.24, ease: 'inOutSine' },
          { t: 4.0, v: 0.85, ease: 'inOutSine' },
          { t: 6.0, v: 1, ease: 'inOutSine' },
        ],
        'starA.opacity': [
          { t: 0, v: 0.7 },
          { t: 2.0, v: 0.2, ease: 'inOutSine' },
          { t: 4.0, v: 1.0, ease: 'inOutSine' },
          { t: 6.0, v: 0.7, ease: 'inOutSine' },
        ],
        'starC.opacity': [
          { t: 0, v: 0.6 },
          { t: 2.0, v: 0.15, ease: 'inOutSine' },
          { t: 4.0, v: 0.95, ease: 'inOutSine' },
          { t: 6.0, v: 0.6, ease: 'inOutSine' },
        ],
        'starE.opacity': [
          { t: 0, v: 0.8 },
          { t: 2.0, v: 0.25, ease: 'inOutSine' },
          { t: 4.0, v: 1.0, ease: 'inOutSine' },
          { t: 6.0, v: 0.8, ease: 'inOutSine' },
        ],
      },
    },
    ambientLife: {
      duration: 3.6,
      loop: 'loop',
      tracks: {
        'floatingOrb.y': [
          { t: 0, v: 0 },
          { t: 1.8, v: -12, ease: 'inOutSine' },
          { t: 3.6, v: 0, ease: 'inOutSine' },
        ],
        'orbAura.scaleX': [
          { t: 0, v: 0.92 },
          { t: 1.8, v: 1.16, ease: 'inOutSine' },
          { t: 3.6, v: 0.92, ease: 'inOutSine' },
        ],
        'orbAura.scaleY': [
          { t: 0, v: 0.92 },
          { t: 1.8, v: 1.16, ease: 'inOutSine' },
          { t: 3.6, v: 0.92, ease: 'inOutSine' },
        ],
        'cloud1.x': [
          { t: 0, v: -8 },
          { t: 1.8, v: 10, ease: 'inOutSine' },
          { t: 3.6, v: -8, ease: 'inOutSine' },
        ],
        'cloud2.x': [
          { t: 0, v: 8 },
          { t: 1.8, v: -10, ease: 'inOutSine' },
          { t: 3.6, v: 8, ease: 'inOutSine' },
        ],
        'mote1.y': [
          { t: 0, v: 0 },
          { t: 1.8, v: -14, ease: 'inOutSine' },
          { t: 3.6, v: 0, ease: 'inOutSine' },
        ],
        'mote2.y': [
          { t: 0, v: -6 },
          { t: 1.8, v: 8, ease: 'inOutSine' },
          { t: 3.6, v: -6, ease: 'inOutSine' },
        ],
        'mote3.y': [
          { t: 0, v: 0 },
          { t: 1.8, v: -12, ease: 'inOutSine' },
          { t: 3.6, v: 0, ease: 'inOutSine' },
        ],
      },
    },
    shootingStar: {
      duration: 0.95,
      loop: 'once',
      tracks: {
        'meteor.opacity': [
          { t: 0, v: 0 },
          { t: 0.14, v: 1, ease: 'outSine' },
          { t: 0.72, v: 0.85 },
          { t: 0.95, v: 0, ease: 'inQuad' },
        ],
        'meteor.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.65, v: 1, ease: 'outCubic' },
          { t: 0.95, v: 1 },
        ],
        'meteor.stroke.trimStart': [
          { t: 0, v: 0 },
          { t: 0.25, v: 0, ease: 'hold' },
          { t: 0.88, v: 1, ease: 'inOutCubic' },
          { t: 0.95, v: 1 },
        ],
        'floatingOrb.scaleX': [
          { t: 0, v: 1 },
          { t: 0.24, v: 1.12, ease: 'outBack' },
          { t: 0.95, v: 1, ease: 'inOutSine' },
        ],
        'floatingOrb.scaleY': [
          { t: 0, v: 1 },
          { t: 0.24, v: 1.12, ease: 'outBack' },
          { t: 0.95, v: 1, ease: 'inOutSine' },
        ],
      },
    },
  },
  machine: {
    inputs: {
      cycle: { type: 'bool', default: true, note: 'Continuously cycles the animated gradient sky' },
      shoot: { type: 'trigger', note: 'Streaks a shooting star across the sky' },
    },
    layers: [
      {
        name: 'sky',
        initial: 'cycling',
        states: {
          cycling: { clip: 'skyCycle' },
          still: {},
        },
        transitions: [
          { from: 'cycling', to: 'still', when: '!cycle', duration: 0.4 },
          { from: 'still', to: 'cycling', when: 'cycle', duration: 0.4 },
        ],
      },
      {
        name: 'ambient',
        initial: 'alive',
        states: { alive: { clip: 'ambientLife' } },
      },
      {
        name: 'wish',
        initial: 'rest',
        states: {
          rest: {},
          shooting: { clip: 'shootingStar', onEnter: [{ emit: 'wish' }] },
        },
        transitions: [
          { from: 'rest', to: 'shooting', when: 'shoot', duration: 0.08 },
          { from: 'shooting', to: 'rest', onDone: true, duration: 0.14 },
        ],
      },
    ],
    listeners: [
      { on: 'click', do: [{ fire: 'shoot' }] },
    ],
  },
  bindings: [
    // 4-plane depth parallax (far moves least, foreground moves most!)
    { target: 'planeFar.x', expr: 'lookX("planeFar", -6, 360)', mode: 'add', spring: { smooth: 0.26 } },
    { target: 'planeFar.y', expr: 'lookY("planeFar", -4, 300)', mode: 'add', spring: { smooth: 0.26 } },
    { target: 'planeMidFar.x', expr: 'lookX("planeMidFar", -14, 360)', mode: 'add', spring: { smooth: 0.22 } },
    { target: 'planeMidFar.y', expr: 'lookY("planeMidFar", -7, 300)', mode: 'add', spring: { smooth: 0.22 } },
    { target: 'planeMidNear.x', expr: 'lookX("planeMidNear", -24, 360)', mode: 'add', spring: { smooth: 0.18 } },
    { target: 'planeMidNear.y', expr: 'lookY("planeMidNear", -11, 300)', mode: 'add', spring: { smooth: 0.18 } },
    { target: 'planeNear.x', expr: 'lookX("planeNear", -36, 360)', mode: 'add', spring: { smooth: 0.15 } },
    { target: 'planeNear.y', expr: 'lookY("planeNear", -14, 300)', mode: 'add', spring: { smooth: 0.15 } },
    { target: 'floatingOrb.rotation', expr: 'lookX("floatingOrb", 8, 320)', mode: 'add', spring: { smooth: 0.20 } },
  ],
});

writeJson('landing-hero.sim.json', {
  seed: 1,
  fps: 60,
  until: 3.2,
  steps: [
    { at: 0.0, pointer: [560, 80] },
    { at: 0.6, expect: { states: { sky: 'cycling', wish: 'rest' }, values: { 'planeFar.x': { lt: -1 }, 'planeNear.x': { lt: -14 } } } },
    { at: 0.9, click: [320, 174] },
    { at: 1.25, expect: { states: { wish: 'shooting' }, events: ['wish'], values: { 'meteor.opacity': { gt: 0.7 }, 'meteor.stroke.trimEnd': { gt: 0.5 } } } },
    { at: 1.6, pointer: [80, 260] },
    { at: 2.35, expect: { states: { wish: 'rest' }, values: { 'planeNear.x': { gt: 14 } } } },
  ],
});

console.log('Generated examples/landing-hero/*');
