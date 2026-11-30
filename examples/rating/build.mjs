import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(__dirname, '../..');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  bg: '#0F1218',
  pill: '#171D2B',
  border: '#2B354B',
  starEmpty: '#2B354B',
  starStroke: '#42506E',
  gold: '#F5B841',
  goldBright: '#FFE082',
  goldDeep: '#D98E1A',
  coral: '#F43F6E',
  indigo: '#5B6CFF',
  emerald: '#22C58B',
  ink: '#F4F7FC',
  muted: '#8F9DB8',
};

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

function embedFont(docFile) {
  const docPath = path.join(__dirname, docFile);
  const fontPath = path.join(wispRoot, 'test/fixtures/fonts/WispTestSans-Regular.ttf');
  execFileSync(
    process.execPath,
    [path.join(wispRoot, 'bin/wisp.mjs'), 'font', 'embed', docPath, '--name', 'ui', '--file', fontPath, '--from-doc'],
    { cwd: wispRoot, stdio: 'inherit' },
  );
}

function starPath(cx, cy, rOuter = 20, rInner = 9.2) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = (-90 + i * 36) * (Math.PI / 180);
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return `M${pts[0]} L${pts.slice(1).join(' L')} Z`;
}

const starXs = [68, 124, 180, 236, 292];
const starY = 92;

const starNodes = [];
const bindings = [];
const listeners = [];
const fiveTracks = {};

for (let i = 0; i < 5; i++) {
  const cx = starXs[i];
  const n = i + 1;
  const d = starPath(cx, starY, 20, 9.2);

  starNodes.push({
    id: `star${i}`,
    type: 'group',
    origin: [cx, starY],
    children: [
      // Invisible generous hit target for crisp hover/click
      { id: `hit${i}`, type: 'rect', cx, cy: starY, width: 52, height: 56, radius: 12, fill: '#FFFFFF01' },
      // Soft golden halo behind active star
      { id: `glow${i}`, type: 'ellipse', origin: [cx, starY], cx, cy: starY, rx: 24, ry: 24, fill: '$gold', opacity: 0 },
      // Empty muted star base
      { id: `empty${i}`, type: 'path', d, fill: '$starEmpty', stroke: { color: '$starStroke', width: 2, join: 'round' } },
      // Filled golden star overlay
      { id: `gold${i}`, type: 'path', d, fill: '$gold', stroke: { color: '$goldBright', width: 1.5, join: 'round' }, opacity: 0 },
    ],
  });

  // Active fill: full gold if within committed rating, warm preview if within hover!
  bindings.push(
    {
      target: `gold${i}.opacity`,
      expr: `hover > 0 ? (${n} <= hover ? (${n} <= rating ? 1 : 0.72) : 0.12 * (${n} <= rating)) : (${n} <= rating ? 1 : 0)`,
      mode: 'set',
      spring: { smooth: 0.08 },
    },
    {
      target: `glow${i}.opacity`,
      expr: `hover == ${n} ? 0.24 : (${n} <= rating ? 0.12 : 0)`,
      mode: 'set',
      spring: { smooth: 0.12 },
    },
    {
      target: `star${i}.scaleX`,
      expr: `hover == ${n} ? 1.18 : (hover > 0 && ${n} < hover ? 1.07 : (${n} <= rating ? 1.03 : 1))`,
      mode: 'mul',
      spring: { smooth: 0.09 },
    },
    {
      target: `star${i}.scaleY`,
      expr: `hover == ${n} ? 1.18 : (hover > 0 && ${n} < hover ? 1.07 : (${n} <= rating ? 1.03 : 1))`,
      mode: 'mul',
      spring: { smooth: 0.09 },
    },
    {
      target: `star${i}.y`,
      expr: `hover == ${n} ? -5 : (hover > 0 && ${n} < hover ? -2 : 0)`,
      mode: 'add',
      spring: { smooth: 0.09 },
    },
  );

  listeners.push(
    { on: 'pointerenter', target: `star${i}`, do: [{ set: { hover: n } }] },
    {
      on: 'click',
      target: `star${i}`,
      do: [
        { set: { rating: n } },
        { emit: 'rate', data: n },
        ...(n === 5 ? [{ fire: 'burst' }] : []),
      ],
    },
  );

  // Staggered wave in five-star burst clip
  const t0 = +(i * 0.06).toFixed(2);
  const tPeak = +(t0 + 0.18).toFixed(2);
  const tSettle = +(t0 + 0.44).toFixed(2);
  fiveTracks[`star${i}.y`] = [
    { t: 0, v: 0 },
    { t: t0, v: 0, ease: 'hold' },
    { t: tPeak, v: -13, ease: 'outQuad' },
    { t: tSettle, v: 0, ease: 'inOutSine' },
    { t: 1.05, v: 0 },
  ];
  fiveTracks[`star${i}.rotation`] = [
    { t: 0, v: 0 },
    { t: t0, v: 0, ease: 'hold' },
    { t: tPeak, v: 18, ease: 'outQuad' },
    { t: tSettle, v: 0, ease: 'inOutSine' },
    { t: 1.05, v: 0 },
  ];
}

// Clear hover when pointer leaves the pill
listeners.push({ on: 'pointerleave', target: 'pillBg', do: [{ set: { hover: 0 } }] });

fiveTracks['burstSparks.rate'] = [
  { t: 0, v: 0 },
  { t: 0.08, v: 42, ease: 'hold' },
  { t: 0.42, v: 0, ease: 'hold' },
  { t: 1.05, v: 0 },
];

writeJson('rating.wisp.json', {
  wisp: '0.1',
  name: 'five-star-rating',
  description:
    'Interactive 5-star rating control (400×180, Wisp 0.2-preview text). Host contract — inputs: `rating` (number 0..5, default 0), `hover` (number 0..5, driven automatically by pointer enter/leave on stars for live hover preview); trigger: `burst` (also fired automatically on clicking star 5) plays a golden cascade wave + multi-color celebration burst; events: `rate` (data 1..5), `fiveStars`.',
  artboard: { width: 400, height: 180, background: '$bg' },
  palette: PALETTE,
  nodes: [
    // Pill container
    { id: 'pillBg', type: 'rect', cx: 200, cy: 92, width: 368, height: 104, radius: 26, fill: '$pill', stroke: { color: '$border', width: 1.5 } },
    // Celebration burst emitter centered on the 5 stars
    {
      id: 'burstSparks',
      type: 'emitter',
      x: 184,
      y: 90,
      particle: { type: 'path', d: 'M0 -5 L1.5 -1.5 L5 0 L1.5 1.5 L0 5 L-1.5 1.5 L-5 0 L-1.5 -1.5 Z', fill: '$gold' },
      colors: ['$gold', '$goldBright', '$coral', '$indigo', '$emerald'],
      rate: 0,
      max: 44,
      life: [0.55, 0.95],
      speed: [75, 165],
      angle: [195, 345],
      spawnX: [-110, 110],
      gravity: [0, 240],
      drag: 0.95,
      spin: [-240, 240],
      scaleOverLife: [1.1, 0.15],
      opacityOverLife: [1, 0],
    },
    ...starNodes,
    // Live rating readout pill on the right
    { id: 'scoreBg', type: 'rect', cx: 348, cy: 92, width: 48, height: 34, radius: 12, fill: '#212A3E' },
    { id: 'scoreText', type: 'text', text: '${hover > 0 ? hover : rating:0}/5', font: 'ui', size: 13, at: [348, 96.5], align: 'center', fill: '$goldBright' },
  ],
  clips: {
    ambientShimmer: {
      duration: 3.0,
      loop: 'loop',
      tracks: {
        'scoreBg.opacity': [
          { t: 0, v: 0.88 },
          { t: 1.5, v: 1.0, ease: 'inOutSine' },
          { t: 3.0, v: 0.88, ease: 'inOutSine' },
        ],
      },
    },
    fiveStarWave: {
      duration: 1.05,
      loop: 'once',
      tracks: fiveTracks,
    },
  },
  machine: {
    inputs: {
      rating: { type: 'number', default: 0, min: 0, max: 5, note: 'Committed rating 0..5' },
      hover: { type: 'number', default: 0, min: 0, max: 5, note: 'Hovered preview star 0..5 (0 = none)' },
      burst: { type: 'trigger', note: 'Triggers the 5-star celebration wave and burst' },
    },
    layers: [
      {
        name: 'ambient',
        initial: 'idle',
        states: { idle: { clip: 'ambientShimmer' } },
      },
      {
        name: 'celebrate',
        initial: 'rest',
        states: {
          rest: {},
          bursting: { clip: 'fiveStarWave', onEnter: [{ emit: 'fiveStars' }] },
        },
        transitions: [
          { from: 'rest', to: 'bursting', when: 'burst', duration: 0.08 },
          { from: 'bursting', to: 'rest', onDone: true, duration: 0.18 },
        ],
      },
    ],
    listeners,
  },
  bindings,
});

embedFont('rating.wisp.json');

writeJson('rating.sim.json', {
  seed: 1,
  fps: 60,
  until: 3.4,
  steps: [
    { at: 0.0, pointer: [20, 20] },
    { at: 0.25, pointer: [180, 92] },
    { at: 0.5, expect: { values: { 'gold2.opacity': { gt: 0.6 }, 'gold3.opacity': { lt: 0.1 }, 'star2.y': { lt: -2 } } } },
    { at: 0.65, click: [180, 92] },
    { at: 0.85, expect: { events: ['rate'], values: { rating: { eq: 3 }, 'gold2.opacity': { gt: 0.9 } } } },
    { at: 1.15, pointer: [292, 92] },
    { at: 1.45, click: [292, 92] },
    { at: 1.75, expect: { states: { celebrate: 'bursting' }, events: ['fiveStars'], drawn: ['burstSparks#*'], values: { rating: { eq: 5 }, 'gold4.opacity': { gt: 0.9 } } } },
    { at: 2.9, expect: { states: { celebrate: 'rest' } } },
  ],
});

console.log('Generated examples/rating/*');
