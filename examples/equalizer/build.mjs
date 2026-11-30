import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  bg: '#0E1118',
  card: '#151A26',
  border: '#263047',
  btnBg: '#5B6CFF',
  btnHover: '#7080FF',
  barTrack: '#1F2638',
  indigo: '#5B6CFF',
  cyan: '#38BDF8',
  emerald: '#22C58B',
  amber: '#F5B841',
  rose: '#F43F6E',
  ink: '#F4F7FC',
};

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

// True SVG path morph: Play triangle split into two compatible 4-vertex closed halves (1px overlap at x=87 avoids AA seam) -> Pause bars!
// Both shapes have exact segment structure: M L L L Z
const PLAY_LEFT = 'M72 114 L87.8 122.4 L87.8 137.6 L72 146 Z';
const PAUSE_LEFT = 'M70 115 L79 115 L79 145 L70 145 Z';

const PLAY_RIGHT = 'M86.6 121.8 L101 130 L101 130 L86.6 138.2 Z';
const PAUSE_RIGHT = 'M87 115 L96 115 L96 145 L87 145 Z';

// 12 spectrum bars with organic non-repeating oscillator frequencies & phases
const barColors = [
  '$indigo', '$indigo', '$cyan', '$cyan',
  '$emerald', '$emerald', '$amber', '$amber',
  '$rose', '$rose', '$indigo', '$cyan',
];
const barSpecs = [
  { freq: 1.45, phase: 0.05, amp: 0.34, bias: 0.44 },
  { freq: 2.15, phase: 0.22, amp: 0.40, bias: 0.52 },
  { freq: 1.75, phase: 0.41, amp: 0.44, bias: 0.54 },
  { freq: 2.65, phase: 0.14, amp: 0.38, bias: 0.58 },
  { freq: 1.95, phase: 0.63, amp: 0.42, bias: 0.56 },
  { freq: 2.85, phase: 0.35, amp: 0.44, bias: 0.54 },
  { freq: 1.60, phase: 0.78, amp: 0.39, bias: 0.52 },
  { freq: 2.40, phase: 0.51, amp: 0.42, bias: 0.54 },
  { freq: 1.85, phase: 0.18, amp: 0.38, bias: 0.50 },
  { freq: 2.55, phase: 0.87, amp: 0.36, bias: 0.46 },
  { freq: 1.50, phase: 0.44, amp: 0.32, bias: 0.42 },
  { freq: 2.25, phase: 0.68, amp: 0.28, bias: 0.36 },
];

const baseY = 192;
const maxH = 124;
const startX = 166;
const stepX = 21;

const barNodes = [];
const playingOsc = {};
const playingTracks = {};
const pausedTracks = {};
const bindings = [];

for (let i = 0; i < 12; i++) {
  const cx = startX + i * stepX;
  const spec = barSpecs[i];

  barNodes.push(
    // Subtle dark bar slot
    { id: `slot${i}`, type: 'rect', cx, cy: baseY - maxH / 2, width: 12, height: maxH, radius: 6, fill: '$barTrack' },
    // Animated bar anchored at baseline
    {
      id: `bar${i}`,
      type: 'rect',
      origin: [cx, baseY],
      cx,
      cy: baseY - maxH / 2,
      width: 12,
      height: maxH,
      radius: 6,
      fill: barColors[i],
    },
  );

  // Base constant value + additive organic oscillator in playing state!
  playingTracks[`bar${i}.scaleY`] = spec.bias;
  playingOsc[`bar${i}.scaleY`] = { wave: 'sine', amp: spec.amp, freq: spec.freq, phase: spec.phase };
  pausedTracks[`bar${i}.scaleY`] = 0.08;

  // Energy input scales bar height dynamically when playing
  bindings.push({
    target: `bar${i}.scaleY`,
    expr: 'clamp(energy, 0.25, 1.25)',
    weight: 'is("playback", "playing")',
    mode: 'mul',
  });
}

writeJson('equalizer.wisp.json', {
  wisp: '0.1',
  name: 'music-equalizer',
  description:
    'Interactive 12-band music equalizer with a true SVG path-morphed Play/Pause control (440×260). Host contract — inputs: `playing` (bool, default true; toggled by clicking the Play/Pause button), `energy` (number 0.25..1.25, default 1.0, smooth: 0.14, scales spectrum amplitude); events: `play`, `pause`.',
  artboard: { width: 440, height: 260, background: '$bg' },
  palette: PALETTE,
  nodes: [
    // Main audio player card
    { id: 'card', type: 'rect', cx: 220, cy: 130, width: 408, height: 216, radius: 24, fill: '$card', stroke: { color: '$border', width: 1.5 } },

    // Pulsing soundwave aura behind play/pause button
    { id: 'auraOuter', type: 'ellipse', origin: [84, 130], cx: 84, cy: 130, rx: 46, ry: 46, fill: '$indigo', opacity: 0.14 },
    { id: 'auraInner', type: 'ellipse', origin: [84, 130], cx: 84, cy: 130, rx: 36, ry: 36, fill: null, stroke: { color: '$cyan', width: 2 }, opacity: 0.35 },

    // Interactive Play/Pause Morph Button
    {
      id: 'playBtn',
      type: 'group',
      origin: [84, 130],
      children: [
        { id: 'btnCircle', type: 'ellipse', cx: 84, cy: 130, rx: 30, ry: 30, fill: '$btnBg' },
        { id: 'glyphLeft', type: 'path', d: PAUSE_LEFT, fill: '#FFFFFF' },
        { id: 'glyphRight', type: 'path', d: PAUSE_RIGHT, fill: '#FFFFFF' },
      ],
    },

    // Baseline divider under bars
    { id: 'eqAxis', type: 'path', d: 'M156 196 L406 196', stroke: { color: '$border', width: 2, cap: 'round' } },

    // 12 spectrum bars
    ...barNodes,
  ],
  clips: {
    playingEq: {
      duration: 2.0,
      loop: 'loop',
      tracks: {
        ...playingTracks,
        'glyphLeft.d': PAUSE_LEFT,
        'glyphRight.d': PAUSE_RIGHT,
        'btnCircle.fill': '#5B6CFF',
        'auraOuter.scaleX': [
          { t: 0, v: 0.94 },
          { t: 0.5, v: 1.14, ease: 'outSine' },
          { t: 1.0, v: 0.94, ease: 'inOutSine' },
          { t: 1.5, v: 1.12, ease: 'outSine' },
          { t: 2.0, v: 0.94, ease: 'inOutSine' },
        ],
        'auraOuter.scaleY': [
          { t: 0, v: 0.94 },
          { t: 0.5, v: 1.14, ease: 'outSine' },
          { t: 1.0, v: 0.94, ease: 'inOutSine' },
          { t: 1.5, v: 1.12, ease: 'outSine' },
          { t: 2.0, v: 0.94, ease: 'inOutSine' },
        ],
        'auraInner.opacity': [
          { t: 0, v: 0.25 },
          { t: 1.0, v: 0.6, ease: 'inOutSine' },
          { t: 2.0, v: 0.25, ease: 'inOutSine' },
        ],
      },
      osc: playingOsc,
    },
    pausedEq: {
      duration: 2.4,
      loop: 'loop',
      tracks: {
        ...pausedTracks,
        'glyphLeft.d': PLAY_LEFT,
        'glyphRight.d': PLAY_RIGHT,
        'btnCircle.fill': '#22C58B',
        'auraOuter.opacity': 0.06,
        'auraInner.opacity': 0.12,
        'playBtn.scaleX': [
          { t: 0, v: 1 },
          { t: 1.2, v: 1.03, ease: 'inOutSine' },
          { t: 2.4, v: 1, ease: 'inOutSine' },
        ],
        'playBtn.scaleY': [
          { t: 0, v: 1 },
          { t: 1.2, v: 1.03, ease: 'inOutSine' },
          { t: 2.4, v: 1, ease: 'inOutSine' },
        ],
      },
    },
  },
  machine: {
    inputs: {
      playing: { type: 'bool', default: true, note: 'Toggles live equalizer playback and Play/Pause icon morph' },
      energy: { type: 'number', default: 1.0, min: 0.25, max: 1.25, smooth: 0.14, note: 'Scales spectrum bar amplitude' },
    },
    layers: [
      {
        name: 'playback',
        initial: 'playing',
        states: {
          playing: { clip: 'playingEq', onEnter: [{ emit: 'play' }] },
          paused: { clip: 'pausedEq', onEnter: [{ emit: 'pause' }] },
        },
        transitions: [
          { from: 'playing', to: 'paused', when: '!playing', duration: 0.26, ease: 'inOutCubic' },
          { from: 'paused', to: 'playing', when: 'playing', duration: 0.26, ease: 'inOutCubic' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'playBtn', do: [{ toggle: 'playing' }] },
    ],
  },
  bindings,
});

writeJson('equalizer.sim.json', {
  seed: 1,
  fps: 60,
  until: 3.2,
  steps: [
    { at: 0.35, expect: { states: { playback: 'playing' }, values: { 'bar2.scaleY': { gt: 0.2 } } } },
    { at: 0.8, click: [84, 130] },
    { at: 1.25, expect: { states: { playback: 'paused' }, events: ['pause'], values: { 'bar2.scaleY': { near: 0.08, tol: 0.04 } } } },
    { at: 1.75, click: [84, 130] },
    { at: 2.3, expect: { states: { playback: 'playing' }, events: ['play'], values: { 'bar4.scaleY': { gt: 0.2 } } } },
  ],
});

console.log('Generated examples/equalizer/*');
