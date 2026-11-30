import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  bg: '#0E121B',
  phone: '#151B28',
  header: '#1A2233',
  card: '#1E273B',
  skeleton: '#2A354E',
  border: '#2B364F',
  bloop: '#FF7A59',
  bloopHi: '#FFA38A',
  bloopLeaf: '#22C58B',
  ink: '#161C2E',
  emerald: '#22C58B',
  indigo: '#5B6CFF',
  amber: '#F5B841',
};

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

writeJson('pull-to-refresh.wisp.json', {
  wisp: '0.1',
  name: 'pull-to-refresh',
  description:
    'Interactive pull-to-refresh feed widget (360×340). Host contract — input: `pull` (number 0..1, smooth: 0.12) slides the feed down, stretches the tangerine droplet mascot with volume-preserving squash/stretch, and fills the readiness ring; trigger: `refresh` (also fired on clicking the mascot/header or releasing a pointer drag past 0.65) spins the mascot 360°, pops an emerald success check + sparkle burst, emits `refreshed`, and glides back to rest.',
  artboard: { width: 360, height: 340, background: '$bg' },
  palette: PALETTE,
  nodes: [
    // Phone container frame
    { id: 'frame', type: 'rect', cx: 180, cy: 170, width: 320, height: 308, radius: 24, fill: '$phone', stroke: { color: '$border', width: 1.5 } },
    // Clip mask for inner scroll area
    { id: 'innerClip', type: 'rect', cx: 180, cy: 170, width: 316, height: 304, radius: 22, fill: '$phone' },

    // Clipped interior
    {
      id: 'viewport',
      type: 'group',
      clip: 'innerClip',
      children: [
        // Top pull reveal well
        { id: 'pullWell', type: 'rect', cx: 180, cy: 68, width: 316, height: 112, fill: '#111622' },

        // Success burst emitter
        {
          id: 'successSparks',
          type: 'emitter',
          x: 180,
          y: 74,
          particle: { type: 'path', d: 'M0 -5 L1.5 -1.5 L5 0 L1.5 1.5 L0 5 L-1.5 1.5 L-5 0 L-1.5 -1.5 Z', fill: '$emerald' },
          colors: ['$emerald', '$amber', '$bloop', '$indigo'],
          rate: 0,
          max: 32,
          life: [0.55, 0.95],
          speed: [60, 140],
          angle: [0, 360],
          gravity: [0, 120],
          drag: 0.93,
          spin: [-200, 200],
          scaleOverLife: [1.05, 0.15],
          opacityOverLife: [1, 0],
        },

        // Readiness progress ring around mascot
        {
          id: 'ringTrack',
          type: 'path',
          d: 'M180 40 A34 34 0 1 1 179.99 40 Z',
          fill: null,
          stroke: { color: '#242E44', width: 3.5 },
          opacity: 0.55,
        },
        {
          id: 'ringFill',
          type: 'path',
          d: 'M180 40 A34 34 0 1 1 179.99 40 Z',
          fill: null,
          stroke: { color: '$indigo', width: 3.5, cap: 'round', trimEnd: 0 },
        },

        // Elastic tether neck from top edge to mascot
        {
          id: 'tether',
          type: 'rect',
          origin: [180, 18],
          cx: 180,
          cy: 38,
          width: 8,
          height: 40,
          radius: 4,
          fill: '$bloop',
          opacity: 0.75,
        },

        // Stretchy Mascot Character ("Bloop")
        {
          id: 'mascot',
          type: 'group',
          origin: [180, 74],
          children: [
            // Little green sprout leaf on top
            {
              id: 'leaf',
              type: 'path',
              origin: [180, 50],
              d: 'M180 51 C180 40 192 36 196 42 C192 48 185 51 180 51 Z',
              fill: '$bloopLeaf',
              stroke: { color: '$ink', width: 2, join: 'round' },
            },
            // Plump rounded droplet body
            {
              id: 'bloopBody',
              type: 'ellipse',
              cx: 180,
              cy: 74,
              rx: 22,
              ry: 22,
              fill: '$bloop',
              stroke: { color: '$ink', width: 2.4 },
            },
            { id: 'bloopShine', type: 'ellipse', cx: 171, cy: 65, rx: 6, ry: 4, rotation: -30, origin: [171, 65], fill: '$bloopHi', opacity: 0.7 },
            // Expressive eyes
            { id: 'eyeL', type: 'ellipse', origin: [172, 74], cx: 172, cy: 74, rx: 3.2, ry: 3.8, fill: '$ink' },
            { id: 'eyeR', type: 'ellipse', origin: [188, 74], cx: 188, cy: 74, rx: 3.2, ry: 3.8, fill: '$ink' },
            { id: 'eyeGlintL', type: 'ellipse', cx: 171, cy: 72.5, rx: 1.1, ry: 1.1, fill: '#FFFFFF' },
            { id: 'eyeGlintR', type: 'ellipse', cx: 187, cy: 72.5, rx: 1.1, ry: 1.1, fill: '#FFFFFF' },
            // Smile
            { id: 'mouth', type: 'path', d: 'M175 82 C178 85 182 85 185 82', fill: null, stroke: { color: '$ink', width: 2.2, cap: 'round' } },
          ],
        },

        // Emerald success badge overlay (appears on resolve!)
        {
          id: 'successBadge',
          type: 'group',
          origin: [180, 74],
          opacity: 0,
          scaleX: 0.5,
          scaleY: 0.5,
          children: [
            { id: 'okCircle', type: 'ellipse', cx: 180, cy: 74, rx: 24, ry: 24, fill: '$emerald' },
            {
              id: 'okCheck',
              type: 'path',
              d: 'M169 74 L177 82 L192 66',
              fill: null,
              stroke: { color: '#FFFFFF', width: 4, cap: 'round', join: 'round', trimEnd: 0 },
            },
          ],
        },

        // Sliding mobile feed sheet below the pull well
        {
          id: 'feedSheet',
          type: 'group',
          origin: [180, 210],
          children: [
            { id: 'sheetBg', type: 'rect', cx: 180, cy: 238, width: 316, height: 224, radius: 18, fill: '$header' },
            // Grab handle pill
            { id: 'grabBar', type: 'rect', cx: 180, cy: 138, width: 42, height: 4.5, radius: 2.25, fill: '$border' },
            // Feed Card 1
            { id: 'fCard1', type: 'rect', cx: 180, cy: 184, width: 276, height: 64, radius: 14, fill: '$card' },
            { id: 'fAv1', type: 'ellipse', cx: 74, cy: 184, rx: 16, ry: 16, fill: '$indigo' },
            { id: 'fLn1a', type: 'rect', cx: 166, cy: 175, width: 130, height: 9, radius: 4.5, fill: '$skeleton' },
            { id: 'fLn1b', type: 'rect', cx: 146, cy: 193, width: 90, height: 7, radius: 3.5, fill: '#253048' },
            // Feed Card 2
            { id: 'fCard2', type: 'rect', cx: 180, cy: 262, width: 276, height: 64, radius: 14, fill: '$card' },
            { id: 'fAv2', type: 'ellipse', cx: 74, cy: 262, rx: 16, ry: 16, fill: '$emerald' },
            { id: 'fLn2a', type: 'rect', cx: 174, cy: 253, width: 146, height: 9, radius: 4.5, fill: '$skeleton' },
            { id: 'fLn2b', type: 'rect', cx: 152, cy: 271, width: 102, height: 7, radius: 3.5, fill: '#253048' },
          ],
        },
      ],
    },
  ],
  clips: {
    idleBreathe: {
      duration: 2.4,
      loop: 'loop',
      tracks: {
        'mascot.scaleY': [
          { t: 0, v: 1 },
          { t: 1.2, v: 1.04, ease: 'inOutSine' },
          { t: 2.4, v: 1, ease: 'inOutSine' },
        ],
        'mascot.scaleX': [
          { t: 0, v: 1 },
          { t: 1.2, v: 0.97, ease: 'inOutSine' },
          { t: 2.4, v: 1, ease: 'inOutSine' },
        ],
        'leaf.rotation': [
          { t: 0, v: -4 },
          { t: 1.2, v: 6, ease: 'inOutSine' },
          { t: 2.4, v: -4, ease: 'inOutSine' },
        ],
      },
    },
    refreshCycle: {
      duration: 1.75,
      loop: 'once',
      events: [{ t: 0.98, name: 'refreshed' }],
      tracks: {
        'tether.opacity': [
          { t: 0, v: 0.2 },
          { t: 0.15, v: 0, ease: 'outSine' },
          { t: 1.55, v: 0 },
          { t: 1.75, v: 0.75, ease: 'inOutSine' },
        ],
        'ringFill.stroke.trimEnd': [
          { t: 0, v: 0.75 },
          { t: 0.72, v: 1, ease: 'outCubic' },
          { t: 1.5, v: 1 },
          { t: 1.75, v: 0, ease: 'inOutSine' },
        ],
        'ringFill.stroke.trimOffset': [
          { t: 0, v: 0 },
          { t: 0.85, v: 1, ease: 'inOutSine' },
          { t: 1.75, v: 1 },
        ],
        'ringFill.stroke.color': [
          { t: 0, v: '#5B6CFF' },
          { t: 0.85, v: '#5B6CFF' },
          { t: 1.05, v: '#22C58B', ease: 'outSine' },
          { t: 1.75, v: '#22C58B' },
        ],
        // 360-deg spin (0.1.8 shortest-path crossfade settles cleanly to 0!)
        'mascot.rotation': [
          { t: 0, v: 0 },
          { t: 0.85, v: 360, ease: 'inOutCubic' },
          { t: 1.75, v: 360 },
        ],
        'mascot.scaleX': [
          { t: 0, v: 0.92 },
          { t: 0.42, v: 1.08, ease: 'inOutSine' },
          { t: 0.88, v: 0.72, ease: 'inQuad' },
          { t: 1.48, v: 0.72 },
          { t: 1.75, v: 1, ease: 'outSine' },
        ],
        'mascot.scaleY': [
          { t: 0, v: 1.08 },
          { t: 0.42, v: 0.92, ease: 'inOutSine' },
          { t: 0.88, v: 0.72, ease: 'inQuad' },
          { t: 1.48, v: 0.72 },
          { t: 1.75, v: 1, ease: 'outSine' },
        ],
        'mascot.opacity': [
          { t: 0, v: 1 },
          { t: 0.82, v: 1 },
          { t: 0.98, v: 0, ease: 'outSine' },
          { t: 1.5, v: 0 },
          { t: 1.75, v: 1, ease: 'inOutSine' },
        ],
        // Success beat!
        'successBadge.opacity': [
          { t: 0, v: 0 },
          { t: 0.88, v: 0, ease: 'hold' },
          { t: 1.04, v: 1, ease: 'outSine' },
          { t: 1.52, v: 1 },
          { t: 1.75, v: 0, ease: 'inOutSine' },
        ],
        'successBadge.scaleX': [
          { t: 0, v: 0.5 },
          { t: 0.88, v: 0.5, ease: 'hold' },
          { t: 1.12, v: 1.12, ease: 'outCubic' },
          { t: 1.28, v: 1, ease: 'inOutSine' },
          { t: 1.75, v: 0.85, ease: 'inOutSine' },
        ],
        'successBadge.scaleY': [
          { t: 0, v: 0.5 },
          { t: 0.88, v: 0.5, ease: 'hold' },
          { t: 1.12, v: 1.12, ease: 'outCubic' },
          { t: 1.28, v: 1, ease: 'inOutSine' },
          { t: 1.75, v: 0.85, ease: 'inOutSine' },
        ],
        'okCheck.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.96, v: 0, ease: 'hold' },
          { t: 1.26, v: 1, ease: 'outCubic' },
          { t: 1.75, v: 1 },
        ],
        'successSparks.rate': [
          { t: 0, v: 0 },
          { t: 0.92, v: 32, ease: 'hold' },
          { t: 1.18, v: 0, ease: 'hold' },
          { t: 1.75, v: 0 },
        ],
        'feedSheet.y': [
          { t: 0, v: 34 },
          { t: 1.4, v: 34, ease: 'inOutSine' },
          { t: 1.75, v: 0, ease: 'outCubic' },
        ],
      },
    },
  },
  machine: {
    inputs: {
      pull: { type: 'number', default: 0, min: 0, max: 1, smooth: 0.12, note: 'Pull progress 0..1; stretches character and slides feed sheet' },
      refresh: { type: 'trigger', note: 'Spins the mascot and plays the emerald success beat' },
      _dragging: { type: 'bool', default: false },
    },
    layers: [
      {
        name: 'phase',
        initial: 'idle',
        states: {
          idle: { clip: 'idleBreathe' },
          refreshing: { clip: 'refreshCycle' },
        },
        transitions: [
          { from: 'idle', to: 'refreshing', when: 'refresh', duration: 0.14 },
          { from: 'refreshing', to: 'idle', onDone: true, duration: 0.22 },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'mascot', do: [{ fire: 'refresh' }, { set: { pull: 0 } }] },
      { on: 'pointerdown', target: 'feedSheet', do: [{ set: { _dragging: true } }] },
      { on: 'pointermove', when: '_dragging', do: [{ set: { pull: 'clamp((pointer.y - 140) / 110, 0, 1)' } }] },
      { on: 'pointerup', when: '_dragging && pull >= 0.65', do: [{ set: { _dragging: false, pull: 0 } }, { fire: 'refresh' }] },
      { on: 'pointerup', when: '_dragging && pull < 0.65', do: [{ set: { _dragging: false, pull: 0 } }] },
    ],
  },
  bindings: [
    // Pull stretches mascot vertically and squashes horizontally (volume preserving; smooth input glides back with zero cut!)
    { target: 'mascot.scaleY', expr: '1 + clamp(pull, 0, 1) * 0.42', mode: 'mul' },
    { target: 'mascot.scaleX', expr: '1 - clamp(pull, 0, 1) * 0.24', mode: 'mul' },
    { target: 'mascot.y', expr: 'clamp(pull, 0, 1) * 26', mode: 'add' },
    // Elastic tether elongates with pull (uses mix so it smoothly yields during refresh)
    { target: 'tether.scaleY', expr: '0.6 + clamp(pull, 0, 1) * 1.15', mode: 'set' },
    { target: 'tether.scaleX', expr: '1.1 - clamp(pull, 0, 1) * 0.48', mode: 'set' },
    // Readiness ring fills with pull during idle (mix smoothly blends into refresh ring!)
    { target: 'ringFill.stroke.trimEnd', expr: 'clamp(pull, 0, 1)', weight: 'mix("phase", "idle")', mode: 'set' },
    // Feed sheet slides down with pull
    { target: 'feedSheet.y', expr: 'clamp(pull, 0, 1) * 58', mode: 'add' },
    // Eyes widen slightly with pull excitement
    { target: 'eyeL.scaleY', expr: '1 + clamp(pull, 0, 1) * 0.35', mode: 'mul' },
    { target: 'eyeR.scaleY', expr: '1 + clamp(pull, 0, 1) * 0.35', mode: 'mul' },
  ],
});

writeJson('pull-to-refresh.sim.json', {
  seed: 1,
  fps: 60,
  until: 3.4,
  steps: [
    { at: 0.0, set: { pull: 0 } },
    { at: 0.2, expect: { states: { phase: 'idle' }, values: { 'mascot.scaleY': { near: 1.0, tol: 0.06 } } } },
    { at: 0.35, set: { pull: 0.9 } },
    { at: 0.95, expect: { values: { 'mascot.scaleY': { gt: 1.3 }, 'mascot.scaleX': { lt: 0.82 }, 'feedSheet.y': { gt: 45 }, 'ringFill.stroke.trimEnd': { gt: 0.8 } } } },
    { at: 1.1, set: { pull: 0 }, fire: 'refresh' },
    { at: 1.55, expect: { states: { phase: 'refreshing' }, values: { 'mascot.rotation': { gt: 60 } } } },
    { at: 2.35, expect: { states: { phase: 'refreshing' }, events: ['refreshed'], drawn: ['okCheck', 'successSparks#*'], values: { 'successBadge.opacity': { gt: 0.9 }, 'okCheck.stroke.trimEnd': { gt: 0.9 } } } },
    { at: 3.25, expect: { states: { phase: 'idle' } } },
  ],
});

console.log('Generated examples/pull-to-refresh/*');
