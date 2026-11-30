import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(__dirname, '../..');
const simDir = path.join(__dirname, 'sim');
fs.mkdirSync(simDir, { recursive: true });
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

function embedUiFont(name, chars = '0123456789%+-') {
  const docPath = path.join(__dirname, `${name}.wisp.json`);
  const fontPath = path.join(wispRoot, 'test/fixtures/fonts/WispTestSans-Regular.ttf');
  execFileSync('pnpm', ['-s', 'wisp', 'font', 'embed', docPath, '--name', 'ui', '--file', fontPath, '--chars', chars], {
    cwd: wispRoot,
    stdio: 'inherit',
  });
}

// Shared restrained modern design-system palette (works on both #0f1218 dark and #f6f8fb light surfaces)
export const PALETTE = {
  surface: '#1C2230',
  surfaceHover: '#252E42',
  track: '#2B354A',
  border: '#3C4863',
  ink: '#F4F7FC',
  inkMuted: '#8F9DB8',
  accent: '#5B6CFF',
  accentBright: '#8290FF',
  accentDeep: '#3E4CE0',
  rose: '#F43F6E',
  roseBright: '#FF789C',
  emerald: '#22C58B',
  amber: '#F5B841',
};

function rect(id, x, y, width, height, opts = {}) {
  return { id, type: 'rect', cx: x + width / 2, cy: y + height / 2, width, height, ...opts };
}

function writeDoc(name, doc) {
  fs.writeFileSync(path.join(__dirname, `${name}.wisp.json`), JSON.stringify(doc, null, 2));
}

function writeSim(name, sim) {
  fs.writeFileSync(path.join(simDir, `${name}.sim.json`), JSON.stringify(sim, null, 2));
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. LIKE-BUTTON (128×128)
// Hover lifts, press squashes, click toggles `liked` (bool) with heart morph + colored particle burst; emits `like`/`unlike`
// ─────────────────────────────────────────────────────────────────────────────
const HEART_OUTLINE =
  'M64 81 C51 71 42 63 42 54 C42 46 48 42 55 42 C60 42 63 45 64 48 C65 45 68 42 73 42 C80 42 86 46 86 54 C86 63 77 71 64 81 Z';
const HEART_PLUMP =
  'M64 84 C49 73 39 64 39 53 C39 44 46 39 54 39 C60 39 63 43 64 47 C65 43 68 39 74 39 C82 39 89 44 89 53 C89 64 79 73 64 84 Z';

writeDoc('like-button', {
  wisp: '0.1',
  name: 'like-button',
  description:
    'Interactive like button (128×128, 8px grid). Host contract — inputs: liked (bool, toggled by click); events: "like" on entering liked, "unlike" on returning to unliked. Hover lifts, press squashes, click morphs the heart plump with a multi-color burst.',
  artboard: { width: 128, height: 128, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'btn',
      origin: [64, 64],
      type: 'group',
      children: [
        rect('btnCard', 24, 24, 80, 80, {
          radius: 24,
          fill: '$surface',
          stroke: { color: '$border', width: 2 },
        }),
        {
          id: 'ring',
          origin: [64, 64],
          type: 'ellipse',
          cx: 64,
          cy: 64,
          rx: 28,
          ry: 28,
          stroke: { color: '$rose', width: 2.5 },
          opacity: 0,
        },
        {
          id: 'heart',
          origin: [64, 62],
          type: 'path',
          d: HEART_OUTLINE,
          fill: '#F43F6E00',
          stroke: { color: '$inkMuted', width: 2.5, cap: 'round', join: 'round' },
        },
      ],
    },
    {
      id: 'burst',
      type: 'emitter',
      x: 64,
      y: 62,
      particle: {
        type: 'ellipse',
        cx: 0,
        cy: 0,
        rx: 4.2,
        ry: 4.2,
        fill: '$rose',
      },
      colors: ['$rose', '$roseBright', '$amber', '$accentBright'],
      rate: 0,
      max: 28,
      life: [0.34, 0.56],
      speed: [140, 225],
      angle: [0, 360],
      spawnX: [-14, 14],
      spawnY: [-14, 14],
      gravity: [0, 45],
      drag: 1.7,
      scaleOverLife: [1.15, 0.15],
      opacityOverLife: [1, 0],
    },
  ],
  clips: {
    hoverOff: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'btn.y': [{ t: 0, v: 0 }],
        'btn.scaleX': [{ t: 0, v: 1 }],
        'btn.scaleY': [{ t: 0, v: 1 }],
        'btnCard.fill': [{ t: 0, v: '$surface' }],
      },
    },
    hoverOn: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'btn.y': [{ t: 0, v: -4 }],
        'btn.scaleX': [{ t: 0, v: 1.03 }],
        'btn.scaleY': [{ t: 0, v: 1.03 }],
        'btnCard.fill': [{ t: 0, v: '$surfaceHover' }],
      },
    },
    pressed: {
      duration: 0.12,
      loop: 'once',
      tracks: {
        'btn.y': [{ t: 0, v: 2 }],
        'btn.scaleX': [{ t: 0, v: 0.92 }],
        'btn.scaleY': [{ t: 0, v: 0.92 }],
        'btnCard.fill': [{ t: 0, v: '$surfaceHover' }],
      },
    },
    unliked: {
      duration: 0.24,
      loop: 'once',
      tracks: {
        'heart.d': [{ t: 0, v: HEART_OUTLINE }],
        'heart.fill': [{ t: 0, v: '#F43F6E00' }],
        'heart.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'heart.scaleX': [{ t: 0, v: 1 }],
        'heart.scaleY': [{ t: 0, v: 1 }],
        'btnCard.stroke.color': [{ t: 0, v: '$border' }],
        'ring.opacity': [{ t: 0, v: 0 }],
        'ring.scaleX': [{ t: 0, v: 0.7 }],
        'ring.scaleY': [{ t: 0, v: 0.7 }],
        'burst.rate': [{ t: 0, v: 0 }],
      },
    },
    liked: {
      duration: 0.42,
      loop: 'once',
      tracks: {
        'heart.d': [
          { t: 0.0, v: HEART_OUTLINE },
          { t: 0.14, v: HEART_PLUMP, ease: 'outBack' },
          { t: 0.34, v: HEART_OUTLINE, ease: 'inOutSine' },
        ],
        'heart.fill': [
          { t: 0.0, v: '#F43F6E00' },
          { t: 0.14, v: '$rose', ease: 'outQuad' },
          { t: 0.42, v: '$rose' },
        ],
        'heart.stroke.color': [
          { t: 0.0, v: '$inkMuted' },
          { t: 0.14, v: '$rose', ease: 'outQuad' },
          { t: 0.42, v: '$rose' },
        ],
        'heart.scaleX': [
          { t: 0.0, v: 0.86 },
          { t: 0.15, v: 1.2, ease: 'outQuad' },
          { t: 0.3, v: 0.97, ease: 'inOutSine' },
          { t: 0.42, v: 1.0, ease: 'outSine' },
        ],
        'heart.scaleY': [
          { t: 0.0, v: 0.86 },
          { t: 0.15, v: 1.2, ease: 'outQuad' },
          { t: 0.3, v: 0.97, ease: 'inOutSine' },
          { t: 0.42, v: 1.0, ease: 'outSine' },
        ],
        'btnCard.stroke.color': [
          { t: 0.0, v: '$border' },
          { t: 0.18, v: '$rose', ease: 'outQuad' },
          { t: 0.42, v: '$rose' },
        ],
        'ring.scaleX': [
          { t: 0.0, v: 0.6 },
          { t: 0.28, v: 1.35, ease: 'outCubic' },
          { t: 0.42, v: 1.35 },
        ],
        'ring.scaleY': [
          { t: 0.0, v: 0.6 },
          { t: 0.28, v: 1.35, ease: 'outCubic' },
          { t: 0.42, v: 1.35 },
        ],
        'ring.opacity': [
          { t: 0.0, v: 0.0 },
          { t: 0.08, v: 0.65, ease: 'outQuad' },
          { t: 0.3, v: 0.0, ease: 'inQuad' },
          { t: 0.42, v: 0.0 },
        ],
        // Burst 36 * 0.52 = 18.7 <= max 24
        'burst.rate': [
          { t: 0.0, v: 0 },
          { t: 0.04, v: 36, ease: 'linear' },
          { t: 0.18, v: 36, ease: 'linear' },
          { t: 0.22, v: 0, ease: 'linear' },
          { t: 0.42, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      liked: { type: 'bool', default: false, note: 'Liked state (toggled by click)' },
      _hover: { type: 'bool', default: false },
      _press: { type: 'bool', default: false },
    },
    layers: [
      {
        name: 'feel',
        mode: 'override',
        initial: 'idle',
        states: {
          idle: { clip: 'hoverOff' },
          hover: { clip: 'hoverOn' },
          press: { clip: 'pressed' },
        },
        transitions: [
          { from: 'idle', to: 'hover', when: '_hover && !_press', duration: 0.14, ease: 'outCubic' },
          { from: 'hover', to: 'idle', when: '!_hover && !_press', duration: 0.16, ease: 'outCubic' },
          { from: '*', to: 'press', when: '_press', duration: 0.08, ease: 'outQuad' },
          { from: 'press', to: 'hover', when: '!_press && _hover', duration: 0.16, ease: 'outBack' },
          { from: 'press', to: 'idle', when: '!_press && !_hover', duration: 0.16, ease: 'outCubic' },
        ],
      },
      {
        name: 'state',
        mode: 'override',
        initial: 'unliked',
        states: {
          unliked: { clip: 'unliked' },
          liked: { clip: 'liked', onEnter: [{ emit: 'like' }], onExit: [{ emit: 'unlike' }] },
        },
        transitions: [
          { from: 'unliked', to: 'liked', when: 'liked', duration: 0.12, ease: 'outCubic' },
          { from: 'liked', to: 'unliked', when: '!liked', duration: 0.18, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      { on: 'pointerenter', target: 'btn', do: [{ set: { _hover: true } }] },
      { on: 'pointerleave', target: 'btn', do: [{ set: { _hover: false, _press: false } }] },
      { on: 'pointerdown', target: 'btn', do: [{ set: { _press: true } }] },
      { on: 'pointerup', do: [{ set: { _press: false } }] },
      { on: 'click', target: 'btn', do: [{ toggle: 'liked' }] },
    ],
  },
});

writeSim('like-button', {
  seed: 1,
  fps: 60,
  until: 2.2,
  steps: [
    { at: 0.0, pointer: [8, 8] },
    { at: 0.1, expect: { states: { feel: 'idle', state: 'unliked' } } },
    { at: 0.2, pointer: [64, 64] },
    { at: 0.42, expect: { states: { feel: 'hover' }, values: { 'btn.y': { lt: -2.5 } } } },
    { at: 0.5, click: [64, 64] },
    { at: 0.72, expect: { states: { state: 'liked' }, events: ['like'], drawn: ['burst#*', 'heart'] } },
    { at: 1.4, click: [64, 64] },
    { at: 1.75, expect: { states: { state: 'unliked' }, events: ['unlike'] } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. TOGGLE (160×96)
// `on` (bool, toggled by click); knob stretches horizontally as it travels (spring),
// track linear gradient animates smoothly (SPEC §3.4), sun/moon icons cross-fade
// ─────────────────────────────────────────────────────────────────────────────
const TRACK_GRAD_OFF = {
  type: 'linear',
  x1: 24,
  y1: 24,
  x2: 136,
  y2: 72,
  stops: [
    { offset: 0, color: '$surface' },
    { offset: 1, color: '$track' },
  ],
};
const TRACK_GRAD_ON = {
  type: 'linear',
  x1: 24,
  y1: 24,
  x2: 136,
  y2: 72,
  stops: [
    { offset: 0, color: '$accentDeep' },
    { offset: 1, color: '$accentBright' },
  ],
};

writeDoc('toggle', {
  wisp: '0.1',
  name: 'toggle',
  description:
    'Interactive toggle switch (160×96, 8px grid). Host contract — inputs: on (bool, toggled by click); events: "change". Knob travels on a spring with velocity stretch, track gradient animates across states, and moon/sun icons cross-fade.',
  artboard: { width: 160, height: 96, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'switch',
      origin: [80, 48],
      type: 'group',
      children: [
        rect('track', 24, 24, 112, 48, {
          radius: 24,
          fill: TRACK_GRAD_OFF,
          stroke: { color: '$border', width: 2 },
        }),
        // Left icon (sun, visible when ON)
        {
          id: 'iconSun',
          origin: [50, 48],
          type: 'group',
          opacity: 0,
          children: [
            { id: 'sunCore', type: 'ellipse', cx: 50, cy: 48, rx: 5.5, ry: 5.5, fill: '$ink' },
            {
              id: 'sunRays',
              type: 'path',
              d: 'M50 37 L50 39 M50 57 L50 59 M39 48 L41 48 M59 48 L61 48 M42.5 40.5 L44 42 M56 54 L57.5 55.5 M57.5 40.5 L56 42 M44 54 L42.5 55.5',
              stroke: { color: '$ink', width: 2, cap: 'round' },
            },
          ],
        },
        // Right icon (crescent moon, visible when OFF)
        {
          id: 'iconMoon',
          origin: [110, 48],
          type: 'group',
          opacity: 0.85,
          children: [
            {
              id: 'moonShape',
              type: 'path',
              d: 'M112 40 C106 41 102 46 104 52 C106 57 112 59 117 56 C112 56 109 52 109 47 C109 44 110 41.5 112 40 Z',
              fill: '$inkMuted',
            },
          ],
        },
        // Traveling spring knob with horizontal travel stretch
        {
          id: 'knob',
          origin: [48, 48],
          type: 'group',
          children: [
            rect('knobPill', 30, 30, 36, 36, { radius: 18, fill: '$ink' }),
          ],
        },
      ],
    },
  ],
  clips: {
    off: {
      duration: 0.24,
      loop: 'once',
      tracks: {
        'track.fill.stops.0.color': [{ t: 0, v: '$surface' }],
        'track.fill.stops.1.color': [{ t: 0, v: '$track' }],
        'track.fill.x1': [{ t: 0, v: 24 }],
        'track.fill.x2': [{ t: 0, v: 136 }],
        'track.stroke.color': [{ t: 0, v: '$border' }],
        'iconSun.opacity': [{ t: 0, v: 0 }],
        'iconSun.scaleX': [{ t: 0, v: 0.6 }],
        'iconSun.scaleY': [{ t: 0, v: 0.6 }],
        'iconMoon.opacity': [{ t: 0, v: 0.85 }],
        'iconMoon.scaleX': [{ t: 0, v: 1 }],
        'iconMoon.scaleY': [{ t: 0, v: 1 }],
      },
    },
    on: {
      duration: 0.24,
      loop: 'once',
      tracks: {
        'track.fill.stops.0.color': [{ t: 0, v: '$accentDeep' }],
        'track.fill.stops.1.color': [{ t: 0, v: '$accentBright' }],
        'track.fill.x1': [{ t: 0, v: 16 }],
        'track.fill.x2': [{ t: 0, v: 144 }],
        'track.stroke.color': [{ t: 0, v: '$accentBright' }],
        'iconSun.opacity': [{ t: 0, v: 1 }],
        'iconSun.scaleX': [{ t: 0, v: 1 }],
        'iconSun.scaleY': [{ t: 0, v: 1 }],
        'iconMoon.opacity': [{ t: 0, v: 0 }],
        'iconMoon.scaleX': [{ t: 0, v: 0.6 }],
        'iconMoon.scaleY': [{ t: 0, v: 0.6 }],
      },
    },
  },
  machine: {
    inputs: {
      on: { type: 'bool', default: false, note: 'Toggle state (toggled by click)' },
      _press: { type: 'bool', default: false },
    },
    layers: [
      {
        name: 'state',
        mode: 'override',
        initial: 'off',
        states: {
          off: { clip: 'off' },
          on: { clip: 'on', onEnter: [{ emit: 'change', data: true }], onExit: [{ emit: 'change', data: false }] },
        },
        transitions: [
          { from: 'off', to: 'on', when: 'on', duration: 0.26, ease: 'inOutSine' },
          { from: 'on', to: 'off', when: '!on', duration: 0.26, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      { on: 'pointerdown', target: 'switch', do: [{ set: { _press: true } }] },
      { on: 'pointerup', do: [{ set: { _press: false } }] },
      { on: 'click', target: 'switch', do: [{ toggle: 'on' }] },
    ],
  },
  bindings: [
    // Spring-driven knob travel (0 -> 64 px)
    {
      target: 'knob.x',
      expr: 'on ? 64 : 0',
      mode: 'set',
      spring: { stiffness: 260, damping: 21 },
      clamp: [-4, 68],
    },
    // Stretch horizontally while traveling (measured by lag between target and current knob position) + press squish!
    {
      target: 'knob.scaleX',
      expr: '1 + clamp(abs((on ? 64 : 0) - prop("knob.x")) * 0.0065, 0, 0.28) + (_press ? 0.14 : 0)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [0.9, 1.34],
    },
    {
      target: 'knob.scaleY',
      expr: '1 - clamp(abs((on ? 64 : 0) - prop("knob.x")) * 0.0032, 0, 0.14) - (_press ? 0.06 : 0)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [0.82, 1.05],
    },
  ],
});

writeSim('toggle', {
  seed: 1,
  fps: 60,
  until: 2.0,
  steps: [
    { at: 0.0, pointer: [80, 48] },
    { at: 0.15, expect: { states: { state: 'off' }, values: { 'knob.x': { near: 0, tol: 1 } } } },
    { at: 0.25, click: [80, 48] },
    { at: 0.34, expect: { states: { state: 'on' }, events: ['change'], values: { 'knob.scaleX': { gt: 1.08 } } } },
    { at: 0.8, expect: { states: { state: 'on' }, values: { 'knob.x': { near: 64, tol: 1.5 }, 'iconSun.opacity': { gt: 0.9 } } } },
    { at: 1.1, click: [80, 48] },
    { at: 1.75, expect: { states: { state: 'off' }, events: ['change'], values: { 'knob.x': { near: 0, tol: 1.5 } } } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. CHECKBOX (128×128)
// `checked` (bool, toggled by click) draws checkmark with stroke.trimEnd + subtle overshoot;
// `indeterminate` (bool) shows a dash that morphs cleanly into/out of the check path
// ─────────────────────────────────────────────────────────────────────────────
// Morph-compatible 2-segment paths (M L L): check mark & horizontal dash!
const CHECK_PATH = 'M48 64 L59 75 L81 52';
const DASH_PATH = 'M49 64 L64 64 L79 64';

writeDoc('checkbox', {
  wisp: '0.1',
  name: 'checkbox',
  description:
    'Interactive checkbox (128×128, 8px grid). Host contract — inputs: checked (bool, toggled by click), indeterminate (bool); events: "change". Box fills smoothly, check draws on via stroke.trimEnd with a crisp overshoot, and indeterminate morphs smoothly to a center dash.',
  artboard: { width: 128, height: 128, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'boxGroup',
      origin: [64, 64],
      type: 'group',
      children: [
        rect('box', 36, 36, 56, 56, {
          radius: 14,
          fill: '$surface',
          stroke: { color: '$border', width: 2.5 },
        }),
        {
          id: 'mark',
          origin: [64, 64],
          type: 'path',
          d: CHECK_PATH,
          stroke: { color: '$ink', width: 4.5, cap: 'round', join: 'round', trimEnd: 0 },
          opacity: 0,
        },
      ],
    },
  ],
  clips: {
    unchecked: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'box.fill': [{ t: 0, v: '$surface' }],
        'box.stroke.color': [{ t: 0, v: '$border' }],
        'boxGroup.scaleX': [{ t: 0, v: 1 }],
        'boxGroup.scaleY': [{ t: 0, v: 1 }],
        'mark.d': [{ t: 0, v: CHECK_PATH }],
        'mark.stroke.trimEnd': [{ t: 0, v: 0 }],
        'mark.opacity': [{ t: 0, v: 0 }],
      },
    },
    checked: {
      duration: 0.3,
      loop: 'once',
      tracks: {
        'box.fill': [
          { t: 0.0, v: '$surface' },
          { t: 0.14, v: '$accent', ease: 'outCubic' },
          { t: 0.3, v: '$accent' },
        ],
        'box.stroke.color': [
          { t: 0.0, v: '$border' },
          { t: 0.14, v: '$accentBright', ease: 'outCubic' },
          { t: 0.3, v: '$accentBright' },
        ],
        'boxGroup.scaleX': [
          { t: 0.0, v: 0.92 },
          { t: 0.14, v: 1.08, ease: 'outQuad' },
          { t: 0.3, v: 1.0, ease: 'inOutSine' },
        ],
        'boxGroup.scaleY': [
          { t: 0.0, v: 0.92 },
          { t: 0.14, v: 1.08, ease: 'outQuad' },
          { t: 0.3, v: 1.0, ease: 'inOutSine' },
        ],
        'mark.d': [{ t: 0, v: CHECK_PATH }],
        'mark.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.06, v: 1, ease: 'outQuad' },
          { t: 0.3, v: 1 },
        ],
        'mark.stroke.trimEnd': [
          { t: 0.0, v: 0 },
          { t: 0.06, v: 0.05, ease: 'linear' },
          { t: 0.24, v: 1.0, ease: 'outCubic' },
          { t: 0.3, v: 1.0 },
        ],
      },
    },
    indeterminate: {
      duration: 0.24,
      loop: 'once',
      tracks: {
        'box.fill': [{ t: 0, v: '$accentDeep' }],
        'box.stroke.color': [{ t: 0, v: '$accentBright' }],
        'boxGroup.scaleX': [
          { t: 0.0, v: 0.95 },
          { t: 0.14, v: 1.05, ease: 'outQuad' },
          { t: 0.24, v: 1.0, ease: 'outSine' },
        ],
        'boxGroup.scaleY': [
          { t: 0.0, v: 0.95 },
          { t: 0.14, v: 1.05, ease: 'outQuad' },
          { t: 0.24, v: 1.0, ease: 'outSine' },
        ],
        'mark.d': [{ t: 0, v: DASH_PATH }],
        'mark.opacity': [{ t: 0, v: 1 }],
        'mark.stroke.trimEnd': [{ t: 0, v: 1 }],
      },
    },
  },
  machine: {
    inputs: {
      checked: { type: 'bool', default: false, note: 'Checked state (toggled by click)' },
      indeterminate: { type: 'bool', default: false, note: 'Indeterminate dash state (takes precedence over checked)' },
    },
    layers: [
      {
        name: 'state',
        mode: 'override',
        initial: 'unchecked',
        states: {
          unchecked: { clip: 'unchecked' },
          checked: { clip: 'checked', onEnter: [{ emit: 'change', data: true }] },
          indeterminate: { clip: 'indeterminate' },
        },
        transitions: [
          { from: '*', to: 'indeterminate', when: 'indeterminate', duration: 0.2, ease: 'inOutSine' },
          { from: 'indeterminate', to: 'checked', when: '!indeterminate && checked', duration: 0.2, ease: 'inOutSine' },
          { from: 'indeterminate', to: 'unchecked', when: '!indeterminate && !checked', duration: 0.18, ease: 'inOutSine' },
          { from: 'unchecked', to: 'checked', when: '!indeterminate && checked', duration: 0.12, ease: 'outCubic' },
          { from: 'checked', to: 'unchecked', when: '!indeterminate && !checked', duration: 0.16, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      {
        on: 'click',
        target: 'boxGroup',
        do: [{ set: { indeterminate: false } }, { toggle: 'checked' }],
      },
    ],
  },
});

writeSim('checkbox', {
  seed: 1,
  fps: 60,
  until: 2.2,
  steps: [
    { at: 0.0, pointer: [64, 64] },
    { at: 0.15, expect: { states: { state: 'unchecked' } } },
    { at: 0.25, click: [64, 64] },
    { at: 0.65, expect: { states: { state: 'checked' }, events: ['change'], values: { 'mark.stroke.trimEnd': { gt: 0.95 } }, drawn: ['mark'] } },
    { at: 0.9, set: { indeterminate: true } },
    { at: 1.3, expect: { states: { state: 'indeterminate' }, drawn: ['box'], values: { 'mark.opacity': { gt: 0.9 }, 'mark.stroke.trimEnd': { gt: 0.95 } } } },
    { at: 1.5, set: { indeterminate: false, checked: false } },
    { at: 1.9, expect: { states: { state: 'unchecked' } } },
  ],
});

console.log('✓ Built Batch 1 UI kit components (like-button, toggle, checkbox)');

// ─────────────────────────────────────────────────────────────────────────────
// 4. DOWNLOAD-BUTTON (160×160)
// Idle arrow -> click starts -> ring fills with `progress` (0..1, smooth) ->
// at 1 morphs into checkmark with success pulse -> `reset` returns to idle. Emits `start`, `done`.
// ─────────────────────────────────────────────────────────────────────────────
// 4-cubic clockwise circle centered at (80, 80), r=44, starting at 12 o'clock (80, 36)
const DL_CIRCLE =
  'M80 36 C104.3 36 124 55.7 124 80 C124 104.3 104.3 124 80 124 C55.7 124 36 104.3 36 80 C36 55.7 55.7 36 80 36 Z';
// Morph-compatible 2-segment icon paths (M L L): arrow chevron -> checkmark!
const DL_CHEVRON = 'M68 78 L80 90 L92 78';
const DL_CHECK = 'M64 81 L75 92 L97 68';

writeDoc('download-button', {
  wisp: '0.1',
  name: 'download-button',
  description:
    'Interactive download button (160×160, 8px grid, uses 0.2-preview text node). Host contract — inputs: progress (number 0..1, smoothed), start (trigger), reset (trigger); events: "start" on click, "done" when progress reaches 1. Idle arrow transitions to a clockwise trimEnd ring with live ${progress*100:0}% readout that pops as progress updates, then morphs into an emerald check with success pulse.',
  artboard: { width: 160, height: 160, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'dlBtn',
      origin: [80, 80],
      type: 'group',
      children: [
        {
          id: 'pulseRing',
          origin: [80, 80],
          type: 'ellipse',
          cx: 80,
          cy: 80,
          rx: 44,
          ry: 44,
          stroke: { color: '$emerald', width: 3 },
          opacity: 0,
        },
        {
          id: 'dlBase',
          origin: [80, 80],
          type: 'ellipse',
          cx: 80,
          cy: 80,
          rx: 44,
          ry: 44,
          fill: '$surface',
          stroke: { color: '$border', width: 2.5 },
        },
        {
          id: 'progressRing',
          type: 'path',
          d: DL_CIRCLE,
          stroke: { color: '$accent', width: 4, cap: 'round', trimEnd: 0 },
          opacity: 0,
        },
        {
          id: 'arrowStem',
          origin: [80, 76],
          type: 'path',
          d: 'M80 62 L80 88',
          stroke: { color: '$ink', width: 3.5, cap: 'round', trimEnd: 1 },
        },
        {
          id: 'tray',
          type: 'path',
          d: 'M64 94 C64 98 67 100 71 100 L89 100 C93 100 96 98 96 94',
          stroke: { color: '$inkMuted', width: 3, cap: 'round', join: 'round' },
        },
        {
          id: 'iconMorph',
          origin: [80, 80],
          type: 'path',
          d: DL_CHEVRON,
          stroke: { color: '$ink', width: 3.5, cap: 'round', join: 'round', trimEnd: 1 },
        },
        {
          id: 'pctText',
          type: 'text',
          font: 'ui',
          text: '${progress*100:0}%',
          size: 20,
          at: [80, 87],
          origin: [80, 80],
          align: 'center',
          fill: '$ink',
          opacity: 0,
        },
      ],
    },
  ],
  clips: {
    idle: {
      duration: 0.24,
      loop: 'once',
      tracks: {
        'dlBase.fill': [{ t: 0, v: '$surface' }],
        'dlBase.stroke.color': [{ t: 0, v: '$border' }],
        'dlBtn.scaleX': [{ t: 0, v: 1 }],
        'dlBtn.scaleY': [{ t: 0, v: 1 }],
        'progressRing.opacity': [{ t: 0, v: 0 }],
        'progressRing.stroke.color': [{ t: 0, v: '$accent' }],
        'arrowStem.opacity': [{ t: 0, v: 1 }],
        'arrowStem.y': [{ t: 0, v: 0 }],
        'tray.opacity': [{ t: 0, v: 1 }],
        'iconMorph.d': [{ t: 0, v: DL_CHEVRON }],
        'iconMorph.opacity': [{ t: 0, v: 1 }],
        'iconMorph.y': [{ t: 0, v: 0 }],
        'iconMorph.stroke.color': [{ t: 0, v: '$ink' }],
        'pctText.opacity': [{ t: 0, v: 0 }],
        'pulseRing.opacity': [{ t: 0, v: 0 }],
        'pulseRing.scaleX': [{ t: 0, v: 1 }],
        'pulseRing.scaleY': [{ t: 0, v: 1 }],
      },
    },
    downloading: {
      duration: 1.0,
      loop: 'loop',
      tracks: {
        'dlBase.fill': [{ t: 0, v: '$surfaceHover' }],
        'dlBase.stroke.color': [{ t: 0, v: '$track' }],
        'progressRing.opacity': [{ t: 0, v: 1 }],
        'progressRing.stroke.color': [{ t: 0, v: '$accent' }],
        'arrowStem.opacity': [{ t: 0, v: 0 }],
        'tray.opacity': [{ t: 0, v: 0 }],
        'iconMorph.d': [{ t: 0, v: DL_CHEVRON }],
        'iconMorph.opacity': [{ t: 0, v: 0 }],
        'iconMorph.stroke.color': [{ t: 0, v: '$accentBright' }],
        'pctText.opacity': [{ t: 0, v: 1 }],
        'pulseRing.opacity': [{ t: 0, v: 0 }],
      },
    },
    done: {
      duration: 0.42,
      loop: 'once',
      tracks: {
        'dlBase.fill': [{ t: 0, v: '$surface' }],
        'dlBase.stroke.color': [{ t: 0, v: '$emerald' }],
        'progressRing.opacity': [{ t: 0, v: 1 }],
        'progressRing.stroke.color': [{ t: 0, v: '$emerald' }],
        'arrowStem.opacity': [{ t: 0, v: 0 }],
        'tray.opacity': [{ t: 0, v: 0 }],
        'iconMorph.d': [{ t: 0, v: DL_CHECK }],
        'iconMorph.opacity': [{ t: 0, v: 1 }],
        'iconMorph.y': [{ t: 0, v: 0 }],
        'iconMorph.stroke.color': [{ t: 0, v: '$emerald' }],
        'pctText.opacity': [{ t: 0, v: 0 }],
        'dlBtn.scaleX': [
          { t: 0.0, v: 0.94 },
          { t: 0.16, v: 1.09, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
        ],
        'dlBtn.scaleY': [
          { t: 0.0, v: 0.94 },
          { t: 0.16, v: 1.09, ease: 'outQuad' },
          { t: 0.42, v: 1.0, ease: 'inOutSine' },
        ],
        'pulseRing.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.36, v: 1.38, ease: 'outCubic' },
          { t: 0.42, v: 1.38 },
        ],
        'pulseRing.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.36, v: 1.38, ease: 'outCubic' },
          { t: 0.42, v: 1.38 },
        ],
        'pulseRing.opacity': [
          { t: 0.0, v: 0.0 },
          { t: 0.08, v: 0.72, ease: 'outQuad' },
          { t: 0.38, v: 0.0, ease: 'inQuad' },
          { t: 0.42, v: 0.0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      progress: { type: 'number', default: 0, min: 0, max: 1, smooth: 0.08, note: 'Download progress 0..1 (smoothed)' },
      start: { type: 'trigger', note: 'Start download (also fired on click)' },
      reset: { type: 'trigger', note: 'Return button to idle' },
    },
    layers: [
      {
        name: 'state',
        mode: 'override',
        initial: 'idle',
        states: {
          idle: { clip: 'idle' },
          downloading: { clip: 'downloading', onEnter: [{ emit: 'start' }] },
          done: { clip: 'done', onEnter: [{ emit: 'done' }] },
        },
        transitions: [
          { from: 'idle', to: 'downloading', when: 'start', duration: 0.18, ease: 'outCubic' },
          { from: 'downloading', to: 'done', when: 'progress >= 0.995', duration: 0.22, ease: 'outCubic' },
          { from: '*', to: 'idle', when: 'reset', duration: 0.22, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'dlBtn', when: 'is("state", "idle")', do: [{ fire: 'start' }] },
    ],
  },
  bindings: [
    {
      target: 'progressRing.stroke.trimEnd',
      expr: 'is("state", "idle") ? 0 : clamp(progress, 0, 1)',
      mode: 'set',
      clamp: [0, 1],
    },
    // Circular base rotation acts as a silent follower so progress changes pop the readout
    {
      target: 'dlBase.rotation',
      expr: 'clamp(progress, 0, 1) * 10',
      mode: 'set',
      spring: { smooth: 0.14 },
      clamp: [0, 10],
    },
    {
      target: 'pctText.scaleX',
      expr: '1 + clamp(abs(clamp(progress, 0, 1) * 10 - prop("dlBase.rotation")) * 0.14, 0, 0.2)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [1, 1.22],
    },
    {
      target: 'pctText.scaleY',
      expr: '1 + clamp(abs(clamp(progress, 0, 1) * 10 - prop("dlBase.rotation")) * 0.14, 0, 0.2)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [1, 1.22],
    },
  ],
});

writeSim('download-button', {
  seed: 1,
  fps: 60,
  until: 2.8,
  steps: [
    { at: 0.0, pointer: [80, 80] },
    { at: 0.15, expect: { states: { state: 'idle' } } },
    { at: 0.25, click: [80, 80] },
    { at: 0.45, expect: { states: { state: 'downloading' }, events: ['start'], drawn: ['pctText'] } },
    { at: 0.55, set: { progress: 0.5 } },
    { at: 0.72, expect: { states: { state: 'downloading' }, values: { 'pctText.scaleX': { gt: 1.03 } } } },
    { at: 1.0, expect: { states: { state: 'downloading' }, values: { 'progressRing.stroke.trimEnd': { gt: 0.4, lt: 0.6 } }, drawn: ['pctText'] } },
    { at: 1.15, set: { progress: 1.0 } },
    { at: 1.65, expect: { states: { state: 'done' }, events: ['done'], values: { 'progressRing.stroke.trimEnd': { gt: 0.95 } }, drawn: ['iconMorph'] } },
    { at: 2.0, set: { progress: 0 }, fire: 'reset' },
    { at: 2.5, expect: { states: { state: 'idle' }, values: { 'progressRing.stroke.trimEnd': { lt: 0.05 } } } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. SLIDER (320×128)
// Real draggable slider built purely from listeners + expressions!
// pointerdown on track/thumb + pointermove sets `value` (0..1) from `pointer.x`,
// thumb grows while pressed, fill follows, tooltip bubble pops up while dragging,
// releases settle with a spring. Emits `change`.
// ─────────────────────────────────────────────────────────────────────────────
writeDoc('slider', {
  wisp: '0.1',
  name: 'slider',
  description:
    'Real draggable slider (320×128, 8px grid, uses 0.2-preview text node) built purely from listeners and expressions. Host contract — inputs: value (number 0..1); events: "change" while scrubbing. Pointer down on track/thumb and move updates value from pointer.x; thumb grows and a dynamic tooltip bubble shows live ${value*100:0} with drag lag and number-change pop.',
  artboard: { width: 320, height: 128, background: null },
  palette: PALETTE,
  nodes: [
    // Elevated housing card
    rect('card', 16, 52, 288, 60, {
      radius: 18,
      fill: '$surface',
      stroke: { color: '$border', width: 2 },
    }),
    // Generous hit-test area covering track & thumb
    rect('hitZone', 24, 56, 272, 52, {
      radius: 16,
      fill: '$surface',
      opacity: 0.01,
    }),
    // Inactive track rail (x=40..280, cy=82)
    {
      id: 'trackRail',
      type: 'path',
      d: 'M40 82 L280 82',
      stroke: { color: '$track', width: 8, cap: 'round' },
    },
    // Active accent fill driven by stroke.trimEnd
    {
      id: 'fillRail',
      type: 'path',
      d: 'M40 82 L280 82',
      stroke: { color: '$accent', width: 8, cap: 'round', trimEnd: 0.35 },
    },
    // Floating tooltip bubble (pops up while dragging, leans with lag, shows live ${value*100:0}!)
    {
      id: 'tooltip',
      origin: [40, 44],
      type: 'group',
      opacity: 0,
      children: [
        rect('tipBody', 16, 13, 48, 25, { radius: 8, fill: '$accent', stroke: { color: '$accentBright', width: 1.5 } }),
        { id: 'tipCaret', type: 'path', d: 'M35 38 L45 38 L40 44 Z', fill: '$accent' },
        {
          id: 'tipValue',
          type: 'text',
          font: 'ui',
          text: '${value*100:0}',
          size: 13.5,
          at: [40, 30.5],
          origin: [40, 25.5],
          align: 'center',
          fill: '$ink',
        },
      ],
    },
    // Draggable thumb (rest at x=40, shifted 0..240 by binding)
    {
      id: 'thumb',
      origin: [40, 82],
      type: 'group',
      children: [
        { id: 'thumbHalo', type: 'ellipse', cx: 40, cy: 82, rx: 20, ry: 20, fill: '$accent', opacity: 0 },
        { id: 'thumbCore', type: 'ellipse', cx: 40, cy: 82, rx: 12, ry: 12, fill: '$ink', stroke: { color: '$accent', width: 3 } },
      ],
    },
  ],
  clips: {
    idle: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'thumb.scaleX': [{ t: 0, v: 1 }],
        'thumb.scaleY': [{ t: 0, v: 1 }],
        'thumbHalo.opacity': [{ t: 0, v: 0 }],
        'tooltip.opacity': [{ t: 0, v: 0 }],
        'tooltip.y': [{ t: 0, v: 12 }],
        'tooltip.scaleX': [{ t: 0, v: 0.72 }],
        'tooltip.scaleY': [{ t: 0, v: 0.72 }],
      },
    },
    dragging: {
      duration: 0.28,
      loop: 'once',
      tracks: {
        'thumb.scaleX': [{ t: 0, v: 1.24 }],
        'thumb.scaleY': [{ t: 0, v: 1.24 }],
        'thumbHalo.opacity': [{ t: 0, v: 0.28 }],
        'tooltip.opacity': [{ t: 0, v: 1 }],
        'tooltip.y': [
          { t: 0.0, v: 6 },
          { t: 0.16, v: -2, ease: 'outQuad' },
          { t: 0.28, v: 0, ease: 'inOutSine' },
        ],
        'tooltip.scaleX': [
          { t: 0.0, v: 0.84 },
          { t: 0.16, v: 1.07, ease: 'outQuad' },
          { t: 0.28, v: 1.0, ease: 'inOutSine' },
        ],
        'tooltip.scaleY': [
          { t: 0.0, v: 0.84 },
          { t: 0.16, v: 1.07, ease: 'outQuad' },
          { t: 0.28, v: 1.0, ease: 'inOutSine' },
        ],
      },
    },
  },
  machine: {
    inputs: {
      value: { type: 'number', default: 0.35, min: 0, max: 1, note: 'Normalized slider value 0..1' },
      _dragging: { type: 'bool', default: false },
    },
    layers: [
      {
        name: 'drag',
        mode: 'override',
        initial: 'idle',
        states: {
          idle: { clip: 'idle' },
          dragging: { clip: 'dragging' },
        },
        transitions: [
          { from: 'idle', to: 'dragging', when: '_dragging', duration: 0.16, ease: 'outCubic' },
          { from: 'dragging', to: 'idle', when: '!_dragging', duration: 0.16, ease: 'outCubic' },
        ],
      },
    ],
    listeners: [
      {
        on: 'pointerdown',
        target: 'hitZone',
        do: [
          { set: { _dragging: true, value: 'clamp((pointer.x - 40) / 240, 0, 1)' } },
          { emit: 'change' },
        ],
      },
      {
        on: 'pointerdown',
        target: 'thumb',
        do: [
          { set: { _dragging: true, value: 'clamp((pointer.x - 40) / 240, 0, 1)' } },
          { emit: 'change' },
        ],
      },
      {
        on: 'pointermove',
        when: '_dragging',
        do: [
          { set: { value: 'clamp((pointer.x - 40) / 240, 0, 1)' } },
          { emit: 'change' },
        ],
      },
      { on: 'pointerup', when: '_dragging', do: [{ set: { _dragging: false } }] },
    ],
  },
  bindings: [
    {
      target: 'thumb.x',
      expr: 'clamp(value, 0, 1) * 240',
      mode: 'set',
      spring: { stiffness: 260, damping: 22 },
      clamp: [-4, 244],
    },
    {
      target: 'fillRail.stroke.trimEnd',
      expr: 'clamp(value, 0, 1)',
      mode: 'set',
      spring: { stiffness: 260, damping: 22 },
      clamp: [0, 1],
    },
    {
      target: 'tooltip.x',
      expr: 'clamp(value, 0, 1) * 240',
      mode: 'set',
      spring: { stiffness: 210, damping: 18 },
      clamp: [-6, 246],
    },
    {
      target: 'tooltip.rotation',
      expr: 'prop("thumb.x")',
      mode: 'add',
      spring: { stiffness: 120, damping: 10 },
      output: 'lag',
      gain: 0.22,
      clamp: [-12, 12],
    },
    {
      target: 'tipValue.scaleX',
      expr: '1 + clamp(abs(clamp(value, 0, 1) * 240 - prop("thumb.x")) * 0.008, 0, 0.22)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [1, 1.24],
    },
    {
      target: 'tipValue.scaleY',
      expr: '1 + clamp(abs(clamp(value, 0, 1) * 240 - prop("thumb.x")) * 0.008, 0, 0.22)',
      mode: 'set',
      spring: { smooth: 0.045 },
      clamp: [1, 1.24],
    },
  ],
});

writeSim('slider', {
  seed: 1,
  fps: 60,
  until: 2.2,
  steps: [
    { at: 0.0, pointer: [124, 82] },
    { at: 0.25, expect: { states: { drag: 'idle' }, values: { 'thumb.x': { near: 84, tol: 4 } } } },
    { at: 0.35, down: [124, 82] },
    { at: 0.45, pointer: [172, 82] },
    { at: 0.52, expect: { states: { drag: 'dragging' }, values: { 'tipValue.scaleX': { gt: 1.03 } } } },
    { at: 0.55, pointer: [220, 82] },
    { at: 0.65, pointer: [256, 82] },
    {
      at: 0.85,
      expect: {
        states: { drag: 'dragging' },
        events: ['change'],
        values: { value: { near: 0.9, tol: 0.02 }, 'thumb.x': { gt: 200 }, 'tooltip.opacity': { gt: 0.9 } },
        drawn: ['tipBody', 'tipValue', 'thumbCore'],
      },
    },
    { at: 1.0, up: [256, 82] },
    { at: 1.45, expect: { states: { drag: 'idle' }, values: { 'tooltip.opacity': { lt: 0.05 }, 'thumb.x': { near: 216, tol: 4 } } } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. TAB-BAR (368×96)
// 4 icon tabs (Home, Search, Bell, Profile); `active` (0..3, smooth) slides a pill
// indicator with stretch-and-catch-up; clicking a tab sets `active`; active icon plays signature motion!
// ─────────────────────────────────────────────────────────────────────────────
writeDoc('tab-bar', {
  wisp: '0.1',
  name: 'tab-bar',
  description:
    'Four-tab icon bar (368×96, 8px grid). Host contract — inputs: active (number 0..3, smoothed); events: "change". Clicking any tab sets active, slides the accent pill with travel stretch-and-catch-up, and triggers each tab icon signature animation (door opens, lens sweeps, bell rings, profile nods).',
  artboard: { width: 368, height: 96, background: null },
  palette: PALETTE,
  nodes: [
    rect('barBg', 16, 16, 336, 64, {
      radius: 20,
      fill: '$surface',
      stroke: { color: '$border', width: 2 },
    }),
    // Sliding pill indicator (origin at tab 0 center [64, 48], travels 0 / 80 / 160 / 240)
    {
      id: 'pill',
      origin: [64, 48],
      type: 'group',
      children: [
        rect('pillShape', 28, 24, 72, 48, { radius: 14, fill: '$accent' }),
      ],
    },
    // Tab 0: Home (x=64)
    {
      id: 'tab0',
      origin: [64, 48],
      type: 'group',
      children: [
        rect('tab0Hit', 28, 24, 72, 48, { radius: 14, fill: '$surface', opacity: 0.01 }),
        {
          id: 'homeIcon',
          origin: [64, 48],
          type: 'group',
          children: [
            { id: 'homeHouse', type: 'path', d: 'M52 47 L64 36 L76 47 L76 59 L52 59 Z', stroke: { color: '$ink', width: 2.5, cap: 'round', join: 'round' } },
            rect('homeDoorGlow', 60, 49, 8, 10, { radius: 2, fill: '$amber', opacity: 0 }),
            { id: 'homeDoor', origin: [60, 54], type: 'rect', cx: 64, cy: 54, width: 8, height: 10, radius: 1.5, fill: '$surface', stroke: { color: '$ink', width: 2 } },
          ],
        },
      ],
    },
    // Tab 1: Search (x=144)
    {
      id: 'tab1',
      origin: [144, 48],
      type: 'group',
      children: [
        rect('tab1Hit', 108, 24, 72, 48, { radius: 14, fill: '$surface', opacity: 0.01 }),
        {
          id: 'searchIcon',
          origin: [144, 48],
          type: 'group',
          children: [
            { id: 'searchLens', type: 'ellipse', cx: 141, cy: 45, rx: 9, ry: 9, stroke: { color: '$inkMuted', width: 2.5 } },
            { id: 'searchHandle', type: 'path', d: 'M148 52 L156 60', stroke: { color: '$inkMuted', width: 3, cap: 'round' } },
          ],
        },
      ],
    },
    // Tab 2: Bell (x=224)
    {
      id: 'tab2',
      origin: [224, 48],
      type: 'group',
      children: [
        rect('tab2Hit', 188, 24, 72, 48, { radius: 14, fill: '$surface', opacity: 0.01 }),
        {
          id: 'tabBell',
          origin: [224, 38],
          type: 'group',
          children: [
            { id: 'tabBellBody', type: 'path', d: 'M214 54 C214 45 218 39 224 39 C230 39 234 45 234 54 L237 57 L211 57 Z', stroke: { color: '$inkMuted', width: 2.5, cap: 'round', join: 'round' } },
            { id: 'tabBellClapper', origin: [224, 39], type: 'ellipse', cx: 224, cy: 60, rx: 2.6, ry: 2.6, fill: '$inkMuted' },
          ],
        },
      ],
    },
    // Tab 3: Profile (x=304)
    {
      id: 'tab3',
      origin: [304, 48],
      type: 'group',
      children: [
        rect('tab3Hit', 268, 24, 72, 48, { radius: 14, fill: '$surface', opacity: 0.01 }),
        {
          id: 'profileIcon',
          origin: [304, 48],
          type: 'group',
          children: [
            { id: 'profileHead', origin: [304, 44], type: 'ellipse', cx: 304, cy: 42, rx: 6, ry: 6, stroke: { color: '$inkMuted', width: 2.5 } },
            { id: 'profileBody', type: 'path', d: 'M292 60 C292 53 297 50 304 50 C311 50 316 53 316 60', stroke: { color: '$inkMuted', width: 2.5, cap: 'round' } },
          ],
        },
      ],
    },
  ],
  clips: {
    tab0: {
      duration: 0.36,
      loop: 'once',
      tracks: {
        'homeHouse.stroke.color': [{ t: 0, v: '$ink' }],
        'homeDoor.stroke.color': [{ t: 0, v: '$ink' }],
        'homeDoor.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.22, v: 0.32, ease: 'outBack' },
          { t: 0.36, v: 0.38, ease: 'inOutSine' },
        ],
        'homeDoorGlow.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: 0.9, ease: 'outQuad' },
          { t: 0.36, v: 0.85 },
        ],
        'searchLens.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'searchHandle.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellClapper.fill': [{ t: 0, v: '$inkMuted' }],
        'profileHead.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'profileBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
      },
    },
    tab1: {
      duration: 0.42,
      loop: 'once',
      tracks: {
        'homeHouse.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.scaleX': [{ t: 0, v: 1 }],
        'homeDoorGlow.opacity': [{ t: 0, v: 0 }],
        'searchLens.stroke.color': [{ t: 0, v: '$ink' }],
        'searchHandle.stroke.color': [{ t: 0, v: '$ink' }],
        'searchIcon.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: -20, ease: 'outQuad' },
          { t: 0.28, v: 16, ease: 'inOutSine' },
          { t: 0.42, v: 0, ease: 'outSine' },
        ],
        'searchIcon.x': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: -3.5, ease: 'outQuad' },
          { t: 0.28, v: 3.5, ease: 'inOutSine' },
          { t: 0.42, v: 0, ease: 'outSine' },
        ],
        'tabBellBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellClapper.fill': [{ t: 0, v: '$inkMuted' }],
        'profileHead.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'profileBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
      },
    },
    tab2: {
      duration: 0.5,
      loop: 'once',
      tracks: {
        'homeHouse.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.scaleX': [{ t: 0, v: 1 }],
        'homeDoorGlow.opacity': [{ t: 0, v: 0 }],
        'searchLens.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'searchHandle.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellBody.stroke.color': [{ t: 0, v: '$ink' }],
        'tabBellClapper.fill': [{ t: 0, v: '$ink' }],
        'tabBell.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -18, ease: 'outQuad' },
          { t: 0.22, v: 16, ease: 'inOutSine' },
          { t: 0.34, v: -10, ease: 'inOutSine' },
          { t: 0.42, v: 5, ease: 'inOutSine' },
          { t: 0.5, v: 0, ease: 'outSine' },
        ],
        'profileHead.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'profileBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
      },
    },
    tab3: {
      duration: 0.38,
      loop: 'once',
      tracks: {
        'homeHouse.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'homeDoor.scaleX': [{ t: 0, v: 1 }],
        'homeDoorGlow.opacity': [{ t: 0, v: 0 }],
        'searchLens.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'searchHandle.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellBody.stroke.color': [{ t: 0, v: '$inkMuted' }],
        'tabBellClapper.fill': [{ t: 0, v: '$inkMuted' }],
        'profileHead.stroke.color': [{ t: 0, v: '$ink' }],
        'profileBody.stroke.color': [{ t: 0, v: '$ink' }],
        'profileHead.y': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 3.5, ease: 'inOutSine' },
          { t: 0.26, v: -1.5, ease: 'outQuad' },
          { t: 0.38, v: 0, ease: 'inOutSine' },
        ],
        'profileIcon.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: 7, ease: 'inOutSine' },
          { t: 0.38, v: 0, ease: 'outSine' },
        ],
      },
    },
  },
  machine: {
    inputs: {
      active: { type: 'number', default: 0, min: 0, max: 3, smooth: 0.055, note: 'Active tab index 0..3 (smoothed)' },
    },
    layers: [
      {
        name: 'tabs',
        mode: 'override',
        initial: 't0',
        states: {
          t0: { clip: 'tab0' },
          t1: { clip: 'tab1' },
          t2: { clip: 'tab2' },
          t3: { clip: 'tab3' },
        },
        transitions: [
          { from: '*', to: 't0', when: 'round(active) == 0', duration: 0.16, ease: 'outCubic' },
          { from: '*', to: 't1', when: 'round(active) == 1', duration: 0.16, ease: 'outCubic' },
          { from: '*', to: 't2', when: 'round(active) == 2', duration: 0.16, ease: 'outCubic' },
          { from: '*', to: 't3', when: 'round(active) == 3', duration: 0.16, ease: 'outCubic' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'tab0', do: [{ set: { active: 0 } }, { emit: 'change', data: 0 }] },
      { on: 'click', target: 'tab1', do: [{ set: { active: 1 } }, { emit: 'change', data: 1 }] },
      { on: 'click', target: 'tab2', do: [{ set: { active: 2 } }, { emit: 'change', data: 2 }] },
      { on: 'click', target: 'tab3', do: [{ set: { active: 3 } }, { emit: 'change', data: 3 }] },
    ],
  },
  bindings: [
    {
      target: 'pill.x',
      expr: 'clamp(active, 0, 3) * 80',
      mode: 'set',
      spring: { stiffness: 260, damping: 22 },
      clamp: [-8, 248],
    },
    // Stretch-and-catch-up during pill travel!
    {
      target: 'pill.scaleX',
      expr: '1 + clamp(abs(clamp(active, 0, 3) * 80 - prop("pill.x")) * 0.008, 0, 0.28)',
      mode: 'set',
      spring: { smooth: 0.04 },
      clamp: [0.95, 1.32],
    },
    {
      target: 'pill.scaleY',
      expr: '1 - clamp(abs(clamp(active, 0, 3) * 80 - prop("pill.x")) * 0.003, 0, 0.1)',
      mode: 'set',
      spring: { smooth: 0.04 },
      clamp: [0.88, 1.02],
    },
    {
      target: 'tabBellClapper.rotation',
      expr: 'prop("tabBell.rotation")',
      mode: 'add',
      spring: { stiffness: 100, damping: 7 },
      output: 'lag',
      gain: 0.85,
      clamp: [-24, 24],
    },
  ],
});

writeSim('tab-bar', {
  seed: 1,
  fps: 60,
  until: 2.8,
  steps: [
    { at: 0.0, pointer: [64, 48] },
    { at: 0.15, expect: { states: { tabs: 't0' }, values: { 'pill.x': { near: 0, tol: 1 } } } },
    { at: 0.25, click: [144, 48] },
    { at: 0.36, expect: { states: { tabs: 't1' }, events: ['change'], values: { 'pill.scaleX': { gt: 1.06 } } } },
    { at: 0.85, expect: { states: { tabs: 't1' }, values: { 'pill.x': { near: 80, tol: 2 } } } },
    { at: 1.0, click: [224, 48] },
    { at: 1.55, expect: { states: { tabs: 't2' }, events: ['change'], values: { 'pill.x': { near: 160, tol: 2 } } } },
    { at: 1.75, click: [304, 48] },
    { at: 2.4, expect: { states: { tabs: 't3' }, events: ['change'], values: { 'pill.x': { near: 240, tol: 2 } } } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. BELL (128×128)
// `ring` trigger swings bell with clapper lagging (`output: "lag"`), badge pops
// with overshoot; `count` (number) drives badge visibility.
// ─────────────────────────────────────────────────────────────────────────────
writeDoc('bell', {
  wisp: '0.1',
  name: 'bell',
  description:
    'Notification bell (128×128, 8px grid, uses 0.2-preview text node). Host contract — inputs: ring (trigger, also fired on click), count (number, shows badge when > 0); events: "ring". Bell swings with a lagging clapper (output: "lag") and the notification badge displays live ${count:0} with a crisp pop whenever count changes.',
  artboard: { width: 128, height: 128, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'bellCard',
      origin: [64, 64],
      type: 'group',
      children: [
        rect('bellBg', 24, 24, 80, 80, {
          radius: 24,
          fill: '$surface',
          stroke: { color: '$border', width: 2 },
        }),
        // Sound wave arcs (sit cleanly along bell cheeks, clear of top-right badge)
        {
          id: 'waveL',
          type: 'path',
          d: 'M38 56 C34 62 34 70 38 76',
          stroke: { color: '$accentBright', width: 2.5, cap: 'round' },
          opacity: 0,
        },
        {
          id: 'waveR',
          type: 'path',
          d: 'M90 56 C94 62 94 70 90 76',
          stroke: { color: '$accentBright', width: 2.5, cap: 'round' },
          opacity: 0,
        },
        // Clapper pivoted near crown so lag creates authentic pendulum swing
        {
          id: 'clapper',
          origin: [64, 44],
          type: 'group',
          children: [
            { id: 'clapperBall', type: 'ellipse', cx: 64, cy: 82, rx: 5, ry: 5, fill: '$amber' },
          ],
        },
        // Bell dome pivoted at crown
        {
          id: 'bellBody',
          origin: [64, 42],
          type: 'group',
          children: [
            { id: 'bellCrown', type: 'ellipse', cx: 64, cy: 42, rx: 4, ry: 4, fill: '$ink' },
            {
              id: 'bellDome',
              type: 'path',
              d: 'M48 72 C48 56 54 44 64 44 C74 44 80 56 80 72 L84 77 L44 77 Z',
              fill: '$surfaceHover',
              stroke: { color: '$ink', width: 2.5, cap: 'round', join: 'round' },
            },
          ],
        },
        // Notification badge driven by `count > 0` with live `${count:0}`
        {
          id: 'badge',
          origin: [84, 44],
          type: 'group',
          scaleX: 0,
          scaleY: 0,
          opacity: 0,
          children: [
            { id: 'badgeOuter', origin: [84, 44], type: 'ellipse', cx: 84, cy: 44, rx: 12.5, ry: 12.5, fill: '$rose', stroke: { color: '$surface', width: 2.5 } },
            {
              id: 'badgeText',
              type: 'text',
              font: 'ui',
              text: '${count:0}',
              size: 13.5,
              at: [84, 49],
              origin: [84, 44],
              align: 'center',
              fill: '$ink',
            },
          ],
        },
      ],
    },
  ],
  clips: {
    still: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'bellBody.rotation': [{ t: 0, v: 0 }],
        'waveL.opacity': [{ t: 0, v: 0 }],
        'waveR.opacity': [{ t: 0, v: 0 }],
      },
    },
    ringing: {
      duration: 0.72,
      loop: 'once',
      tracks: {
        'bellBody.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.1, v: -24, ease: 'outQuad' },
          { t: 0.24, v: 22, ease: 'inOutSine' },
          { t: 0.38, v: -15, ease: 'inOutSine' },
          { t: 0.5, v: 9, ease: 'inOutSine' },
          { t: 0.62, v: -4, ease: 'inOutSine' },
          { t: 0.72, v: 0, ease: 'outSine' },
        ],
        'waveL.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 0.9, ease: 'outQuad' },
          { t: 0.58, v: 0, ease: 'inQuad' },
          { t: 0.72, v: 0 },
        ],
        'waveR.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: 0.9, ease: 'outQuad' },
          { t: 0.64, v: 0, ease: 'inQuad' },
          { t: 0.72, v: 0 },
        ],
      },
    },
    badgeHidden: {
      duration: 0.18,
      loop: 'once',
      tracks: {
        'badge.scaleX': [{ t: 0, v: 0.01 }],
        'badge.scaleY': [{ t: 0, v: 0.01 }],
        'badge.opacity': [{ t: 0, v: 0 }],
      },
    },
    badgeShown: {
      duration: 0.34,
      loop: 'once',
      tracks: {
        'badge.scaleX': [
          { t: 0.0, v: 0.35 },
          { t: 0.18, v: 1.2, ease: 'outQuad' },
          { t: 0.34, v: 1.0, ease: 'inOutSine' },
        ],
        'badge.scaleY': [
          { t: 0.0, v: 0.35 },
          { t: 0.18, v: 1.2, ease: 'outQuad' },
          { t: 0.34, v: 1.0, ease: 'inOutSine' },
        ],
        'badge.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 1, ease: 'outQuad' },
          { t: 0.34, v: 1 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      ring: { type: 'trigger', note: 'Ring the bell' },
      count: { type: 'number', default: 0, min: 0, note: 'Unread count (badge shown when > 0)' },
    },
    layers: [
      {
        name: 'motion',
        mode: 'override',
        initial: 'still',
        states: {
          still: { clip: 'still' },
          ringing: { clip: 'ringing', onEnter: [{ emit: 'ring' }] },
        },
        transitions: [
          { from: '*', to: 'ringing', when: 'ring', duration: 0.06, ease: 'outQuad' },
          { from: 'ringing', to: 'still', onDone: true, duration: 0.12, ease: 'outSine' },
        ],
      },
      {
        name: 'badge',
        mode: 'override',
        initial: 'hidden',
        states: {
          hidden: { clip: 'badgeHidden' },
          shown: { clip: 'badgeShown' },
        },
        transitions: [
          { from: 'hidden', to: 'shown', when: 'count > 0', duration: 0.12, ease: 'outQuad' },
          { from: 'shown', to: 'hidden', when: 'count <= 0', duration: 0.16, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'bellCard', do: [{ fire: 'ring' }, { set: { count: 'count + 1' } }] },
    ],
  },
  bindings: [
    {
      target: 'clapper.rotation',
      expr: 'prop("bellBody.rotation")',
      mode: 'add',
      spring: { stiffness: 95, damping: 6.2 },
      output: 'lag',
      gain: 0.95,
      clamp: [-28, 28],
    },
    // Circular badgeOuter rotation acts as a silent follower so any count change pops the number
    {
      target: 'badgeOuter.rotation',
      expr: 'clamp(count, 0, 99) * 0.1',
      mode: 'set',
      spring: { smooth: 0.1 },
      clamp: [0, 10],
    },
    {
      target: 'badgeText.scaleX',
      expr: '1 + clamp(abs(clamp(count, 0, 99) * 0.1 - prop("badgeOuter.rotation")) * 2.8, 0, 0.26)',
      mode: 'set',
      spring: { smooth: 0.04 },
      clamp: [1, 1.28],
    },
    {
      target: 'badgeText.scaleY',
      expr: '1 + clamp(abs(clamp(count, 0, 99) * 0.1 - prop("badgeOuter.rotation")) * 2.8, 0, 0.26)',
      mode: 'set',
      spring: { smooth: 0.04 },
      clamp: [1, 1.28],
    },
  ],
});

writeSim('bell', {
  seed: 1,
  fps: 60,
  until: 2.4,
  steps: [
    { at: 0.0, pointer: [64, 64] },
    { at: 0.15, expect: { states: { motion: 'still', badge: 'hidden' } } },
    { at: 0.25, set: { count: 3 }, fire: 'ring' },
    { at: 0.42, expect: { states: { motion: 'ringing', badge: 'shown' }, events: ['ring'], drawn: ['badgeOuter', 'badgeText', 'clapperBall'] } },
    { at: 1.05, set: { count: 7 } },
    { at: 1.15, expect: { states: { motion: 'still', badge: 'shown' }, values: { 'badgeText.scaleX': { gt: 1.04 }, 'badge.opacity': { gt: 0.95 } }, drawn: ['badgeText'] } },
    { at: 1.55, set: { count: 0 } },
    { at: 2.0, expect: { states: { badge: 'hidden' }, values: { 'badge.opacity': { lt: 0.05 } } } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. LOADERS (160×160)
// Three loaders selected by `kind` (0..2): 0=orbiting dots, 1=trim-path ring
// with chasing tail, 2=morphing organic blob!
// ─────────────────────────────────────────────────────────────────────────────
const LOADER_RING =
  'M80 48 C97.7 48 112 62.3 112 80 C112 97.7 97.7 112 80 112 C62.3 112 48 97.7 48 80 C48 62.3 62.3 48 80 48 Z';
const BLOB_A =
  'M80 44 C104 42 118 62 112 84 C106 104 90 116 70 110 C50 104 44 88 50 70 C56 52 60 46 80 44 Z';
const BLOB_B =
  'M80 54 C98 42 118 54 114 78 C110 100 96 106 80 118 C58 120 44 98 46 76 C48 56 64 62 80 54 Z';
const BLOB_C =
  'M80 42 C92 50 108 58 116 78 C120 98 98 114 80 112 C62 110 44 104 44 82 C44 60 66 36 80 42 Z';

writeDoc('loaders', {
  wisp: '0.1',
  name: 'loaders',
  description:
    'Three loaders in one document (160×160, 8px grid). Host contract — inputs: kind (number 0..2: 0=orbiting dots, 1=trim-path chasing ring, 2=morphing blob). Clicking cycles kind.',
  artboard: { width: 160, height: 160, background: null },
  palette: PALETTE,
  nodes: [
    rect('loaderCard', 24, 24, 112, 112, {
      radius: 24,
      fill: '$surface',
      stroke: { color: '$border', width: 2 },
    }),
    // Kind 0: Orbiting dots
    {
      id: 'orbitGroup',
      origin: [80, 80],
      type: 'group',
      children: [
        { id: 'dot0', origin: [80, 52], type: 'ellipse', cx: 80, cy: 52, rx: 7, ry: 7, fill: '$accent' },
        { id: 'dot1', origin: [104, 94], type: 'ellipse', cx: 104, cy: 94, rx: 6, ry: 6, fill: '$accentBright' },
        { id: 'dot2', origin: [56, 94], type: 'ellipse', cx: 56, cy: 94, rx: 5, ry: 5, fill: '$ink' },
      ],
    },
    // Kind 1: Trim-path ring with chasing tail
    {
      id: 'ringGroup',
      origin: [80, 80],
      type: 'group',
      opacity: 0,
      children: [
        { id: 'ringTrack', type: 'ellipse', cx: 80, cy: 80, rx: 32, ry: 32, stroke: { color: '$track', width: 5 } },
        {
          id: 'ringArc',
          type: 'path',
          d: LOADER_RING,
          stroke: { color: '$accent', width: 5, cap: 'round', trimStart: 0, trimEnd: 0.35, trimOffset: 0 },
        },
      ],
    },
    // Kind 2: Morphing blob
    {
      id: 'blobGroup',
      origin: [80, 80],
      type: 'group',
      opacity: 0,
      children: [
        {
          id: 'blobShape',
          origin: [80, 80],
          type: 'path',
          d: BLOB_A,
          fill: {
            type: 'linear',
            x1: 48,
            y1: 48,
            x2: 112,
            y2: 112,
            stops: [
              { offset: 0, color: '$accentBright' },
              { offset: 1, color: '$accentDeep' },
            ],
          },
        },
        { id: 'blobCore', origin: [80, 80], type: 'ellipse', cx: 80, cy: 80, rx: 10, ry: 10, fill: '$ink', opacity: 0.25 },
      ],
    },
  ],
  clips: {
    orbit: {
      duration: 1.4,
      loop: 'loop',
      tracks: {
        'orbitGroup.opacity': [{ t: 0, v: 1 }],
        'ringGroup.opacity': [{ t: 0, v: 0 }],
        'blobGroup.opacity': [{ t: 0, v: 0 }],
        'dot0.scaleX': [{ t: 0, v: 1 }, { t: 0.7, v: 1.28, ease: 'inOutSine' }, { t: 1.4, v: 1, ease: 'inOutSine' }],
        'dot0.scaleY': [{ t: 0, v: 1 }, { t: 0.7, v: 1.28, ease: 'inOutSine' }, { t: 1.4, v: 1, ease: 'inOutSine' }],
        'dot1.scaleX': [{ t: 0, v: 1.2 }, { t: 0.45, v: 0.82, ease: 'inOutSine' }, { t: 1.4, v: 1.2, ease: 'inOutSine' }],
        'dot1.scaleY': [{ t: 0, v: 1.2 }, { t: 0.45, v: 0.82, ease: 'inOutSine' }, { t: 1.4, v: 1.2, ease: 'inOutSine' }],
        'dot2.scaleX': [{ t: 0, v: 0.88 }, { t: 0.95, v: 1.24, ease: 'inOutSine' }, { t: 1.4, v: 0.88, ease: 'inOutSine' }],
        'dot2.scaleY': [{ t: 0, v: 0.88 }, { t: 0.95, v: 1.24, ease: 'inOutSine' }, { t: 1.4, v: 0.88, ease: 'inOutSine' }],
      },
    },
    ring: {
      duration: 1.4,
      loop: 'loop',
      tracks: {
        'orbitGroup.opacity': [{ t: 0, v: 0 }],
        'ringGroup.opacity': [{ t: 0, v: 1 }],
        'blobGroup.opacity': [{ t: 0, v: 0 }],
        'ringArc.stroke.trimOffset': [
          { t: 0.0, v: 0 },
          { t: 1.4, v: 1, ease: 'linear' },
        ],
        'ringArc.stroke.trimEnd': [
          { t: 0.0, v: 0.16 },
          { t: 0.7, v: 0.72, ease: 'inOutSine' },
          { t: 1.4, v: 0.16, ease: 'inOutSine' },
        ],
      },
    },
    blob: {
      duration: 2.4,
      loop: 'loop',
      tracks: {
        'orbitGroup.opacity': [{ t: 0, v: 0 }],
        'ringGroup.opacity': [{ t: 0, v: 0 }],
        'blobGroup.opacity': [{ t: 0, v: 1 }],
        'blobShape.d': [
          { t: 0.0, v: BLOB_A },
          { t: 0.8, v: BLOB_B, ease: 'inOutSine' },
          { t: 1.6, v: BLOB_C, ease: 'inOutSine' },
          { t: 2.4, v: BLOB_A, ease: 'inOutSine' },
        ],
        'blobCore.scaleX': [{ t: 0, v: 0.85 }, { t: 1.2, v: 1.25, ease: 'inOutSine' }, { t: 2.4, v: 0.85, ease: 'inOutSine' }],
        'blobCore.scaleY': [{ t: 0, v: 0.85 }, { t: 1.2, v: 1.25, ease: 'inOutSine' }, { t: 2.4, v: 0.85, ease: 'inOutSine' }],
      },
    },
  },
  machine: {
    inputs: {
      kind: { type: 'number', default: 0, min: 0, max: 2, note: 'Loader style: 0=orbit, 1=ring, 2=blob' },
    },
    layers: [
      {
        name: 'mode',
        mode: 'override',
        initial: 'orbit',
        states: {
          orbit: { clip: 'orbit' },
          ring: { clip: 'ring' },
          blob: { clip: 'blob' },
        },
        transitions: [
          { from: '*', to: 'orbit', when: 'round(kind) == 0', duration: 0.22, ease: 'inOutSine' },
          { from: '*', to: 'ring', when: 'round(kind) == 1', duration: 0.22, ease: 'inOutSine' },
          { from: '*', to: 'blob', when: 'round(kind) == 2', duration: 0.22, ease: 'inOutSine' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'loaderCard', do: [{ set: { kind: 'round(kind) >= 2 ? 0 : round(kind) + 1' } }] },
    ],
  },
  bindings: [
    // Monotonic continuous rotation via `time` avoids any 360->0 seam
    { target: 'orbitGroup.rotation', expr: 'time * 257.14', mode: 'set' },
    { target: 'blobShape.rotation', expr: 'time * 150', mode: 'set' },
  ],
});

writeSim('loaders', {
  seed: 1,
  fps: 60,
  until: 3.0,
  steps: [
    { at: 0.0, pointer: [80, 80] },
    { at: 0.5, expect: { states: { mode: 'orbit' }, drawn: ['dot0', 'dot1', 'dot2'] } },
    { at: 0.9, set: { kind: 1 } },
    { at: 1.5, expect: { states: { mode: 'ring' }, drawn: ['ringArc'] } },
    { at: 1.8, set: { kind: 2 } },
    { at: 2.5, expect: { states: { mode: 'blob' }, drawn: ['blobShape'] } },
  ],
});

// ─────────────────────────────────────────────────────────────────────────────
// 9. MENU-TOGGLE (128×128)
// Hamburger <-> Close morph with `open` (bool), top & bottom lines travelling on
// curved arcs (not straight!) via bowed quadratic-curve mid-keyframes + arc offset
// ─────────────────────────────────────────────────────────────────────────────
const TOP_CLOSED = 'M46 52 Q64 52 82 52';
const TOP_ARC = 'M48 46 Q68 38 80 60';
const TOP_OPEN = 'M50 50 Q64 64 78 78';

const BOT_CLOSED = 'M46 76 Q64 76 82 76';
const BOT_ARC = 'M48 82 Q68 90 80 68';
const BOT_OPEN = 'M50 78 Q64 64 78 50';

writeDoc('menu-toggle', {
  wisp: '0.1',
  name: 'menu-toggle',
  description:
    'Hamburger-to-close menu toggle (128×128, 8px grid). Host contract — inputs: open (bool, toggled by click); events: "change". Top and bottom bars travel along bowed curved arcs into an X while the middle bar trims cleanly to center.',
  artboard: { width: 128, height: 128, background: null },
  palette: PALETTE,
  nodes: [
    {
      id: 'menuBtn',
      origin: [64, 64],
      type: 'group',
      children: [
        rect('menuCard', 24, 24, 80, 80, {
          radius: 24,
          fill: '$surface',
          stroke: { color: '$border', width: 2 },
        }),
        { id: 'lineTop', origin: [64, 64], type: 'path', d: TOP_CLOSED, stroke: { color: '$ink', width: 3.5, cap: 'round' } },
        { id: 'lineMid', origin: [64, 64], type: 'path', d: 'M46 64 L82 64', stroke: { color: '$ink', width: 3.5, cap: 'round', trimStart: 0, trimEnd: 1 } },
        { id: 'lineBot', origin: [64, 64], type: 'path', d: BOT_CLOSED, stroke: { color: '$ink', width: 3.5, cap: 'round' } },
      ],
    },
  ],
  clips: {
    closed: {
      duration: 0.2,
      loop: 'once',
      tracks: {
        'menuCard.stroke.color': [{ t: 0, v: '$border' }],
        'lineTop.d': [{ t: 0, v: TOP_CLOSED }],
        'lineBot.d': [{ t: 0, v: BOT_CLOSED }],
        'lineTop.stroke.color': [{ t: 0, v: '$ink' }],
        'lineBot.stroke.color': [{ t: 0, v: '$ink' }],
        'lineMid.stroke.trimStart': [{ t: 0, v: 0.0 }],
        'lineMid.stroke.trimEnd': [{ t: 0, v: 1.0 }],
        'lineMid.opacity': [{ t: 0, v: 1 }],
      },
    },
    closing: {
      duration: 0.28,
      loop: 'once',
      tracks: {
        'menuCard.stroke.color': [
          { t: 0.0, v: '$accentBright' },
          { t: 0.28, v: '$border', ease: 'outCubic' },
        ],
        'lineTop.d': [
          { t: 0.0, v: TOP_OPEN },
          { t: 0.14, v: TOP_ARC, ease: 'inOutSine' },
          { t: 0.28, v: TOP_CLOSED, ease: 'outCubic' },
        ],
        'lineBot.d': [
          { t: 0.0, v: BOT_OPEN },
          { t: 0.14, v: BOT_ARC, ease: 'inOutSine' },
          { t: 0.28, v: BOT_CLOSED, ease: 'outCubic' },
        ],
        'lineTop.stroke.color': [
          { t: 0.0, v: '$accentBright' },
          { t: 0.28, v: '$ink', ease: 'outCubic' },
        ],
        'lineBot.stroke.color': [
          { t: 0.0, v: '$accentBright' },
          { t: 0.28, v: '$ink', ease: 'outCubic' },
        ],
        'lineMid.stroke.trimStart': [
          { t: 0.0, v: 0.5 },
          { t: 0.24, v: 0.0, ease: 'outCubic' },
          { t: 0.28, v: 0.0 },
        ],
        'lineMid.stroke.trimEnd': [
          { t: 0.0, v: 0.5 },
          { t: 0.24, v: 1.0, ease: 'outCubic' },
          { t: 0.28, v: 1.0 },
        ],
        'lineMid.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.12, v: 1, ease: 'outQuad' },
          { t: 0.28, v: 1 },
        ],
      },
    },
    opened: {
      duration: 0.28,
      loop: 'once',
      tracks: {
        'menuCard.stroke.color': [
          { t: 0.0, v: '$border' },
          { t: 0.28, v: '$accentBright', ease: 'outCubic' },
        ],
        'lineTop.d': [
          { t: 0.0, v: TOP_CLOSED },
          { t: 0.14, v: TOP_ARC, ease: 'inOutSine' },
          { t: 0.28, v: TOP_OPEN, ease: 'outCubic' },
        ],
        'lineBot.d': [
          { t: 0.0, v: BOT_CLOSED },
          { t: 0.14, v: BOT_ARC, ease: 'inOutSine' },
          { t: 0.28, v: BOT_OPEN, ease: 'outCubic' },
        ],
        'lineTop.stroke.color': [
          { t: 0.0, v: '$ink' },
          { t: 0.28, v: '$accentBright', ease: 'outCubic' },
        ],
        'lineBot.stroke.color': [
          { t: 0.0, v: '$ink' },
          { t: 0.28, v: '$accentBright', ease: 'outCubic' },
        ],
        'lineMid.stroke.trimStart': [
          { t: 0.0, v: 0.0 },
          { t: 0.16, v: 0.5, ease: 'inQuad' },
          { t: 0.28, v: 0.5 },
        ],
        'lineMid.stroke.trimEnd': [
          { t: 0.0, v: 1.0 },
          { t: 0.16, v: 0.5, ease: 'inQuad' },
          { t: 0.28, v: 0.5 },
        ],
        'lineMid.opacity': [
          { t: 0.0, v: 1 },
          { t: 0.16, v: 0, ease: 'inQuad' },
          { t: 0.28, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      open: { type: 'bool', default: false, note: 'Menu open state (toggled by click)' },
    },
    layers: [
      {
        name: 'state',
        mode: 'override',
        initial: 'closed',
        states: {
          closed: { clip: 'closed' },
          opened: { clip: 'opened', onEnter: [{ emit: 'change', data: true }], onExit: [{ emit: 'change', data: false }] },
          closing: { clip: 'closing' },
        },
        transitions: [
          { from: 'closed', to: 'opened', when: 'open', duration: 0.04, ease: 'outQuad' },
          { from: 'closing', to: 'opened', when: 'open', duration: 0.06, ease: 'outQuad' },
          { from: 'opened', to: 'closing', when: '!open', duration: 0.04, ease: 'outQuad' },
          { from: 'closing', to: 'closed', onDone: true, duration: 0.06, ease: 'outSine' },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'menuBtn', do: [{ toggle: 'open' }] },
    ],
  },
});

writeSim('menu-toggle', {
  seed: 1,
  fps: 60,
  until: 2.0,
  steps: [
    { at: 0.0, pointer: [64, 64] },
    { at: 0.35, expect: { states: { state: 'closed' }, values: { 'lineMid.opacity': { gt: 0.9 } } } },
    { at: 0.45, click: [64, 64] },
    { at: 0.9, expect: { states: { state: 'opened' }, events: ['change'], drawn: ['lineTop', 'lineBot'], values: { 'lineMid.opacity': { lt: 0.05 } } } },
    { at: 1.2, click: [64, 64] },
    { at: 1.75, expect: { states: { state: 'closed' }, events: ['change'], values: { 'lineMid.opacity': { gt: 0.9 } } } },
  ],
});

embedUiFont('download-button', '0123456789%');
embedUiFont('slider', '0123456789');
embedUiFont('bell', '0123456789');

console.log('✓ Built all 9 UI kit components + 9 sim scripts + embedded subsetted UI font!');
