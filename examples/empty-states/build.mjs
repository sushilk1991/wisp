import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

// Cohesive editorial product-illustration family palette
const PALETTE = {
  bg: '#F7F5F0',
  card: '#FFFFFF',
  cardTint: '#ECE8DF',
  shadow: '#DDD7CB',
  ink: '#1E2433',
  inkSoft: '#68738A',
  indigo: '#5B6CFF',
  indigoSoft: '#DCE1FF',
  indigoDeep: '#3E4CE0',
  emerald: '#1DB985',
  emeraldSoft: '#D3F6E9',
  coral: '#F26D5B',
  coralSoft: '#FDE1DC',
  amber: '#F5B841',
  amberSoft: '#FEF2D0',
  sky: '#8EA2C2',
  skySoft: '#E3EAF4',
};

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

function rect(id, x, y, width, height, opts = {}) {
  return { id, type: 'rect', cx: x + width / 2, cy: y + height / 2, width, height, ...opts };
}

// ============================================================================
// 1. NOTHING FOUND (360×300)
// ============================================================================
writeJson('nothing-found.wisp.json', {
  wisp: '0.1',
  name: 'empty-nothing-found',
  description:
    'Empty-state illustration: "Nothing found" (360×300). Alive at rest with a softly floating blank document card, orbiting dust motes, and a magnifying glass that gently tracks the pointer. Host contract — trigger: `search` (also fired on clicking the artboard) plays a curious double-sweep inspection with a sparkle burst and emits `searched`.',
  artboard: { width: 360, height: 300, background: '$bg' },
  palette: PALETTE,
  nodes: [
    // Soft ambient backdrop halo
    { id: 'halo', type: 'ellipse', cx: 180, cy: 146, rx: 108, ry: 88, fill: '$indigoSoft', opacity: 0.42 },
    { id: 'groundShadow', type: 'ellipse', cx: 180, cy: 244, rx: 86, ry: 11, fill: '$shadow', opacity: 0.72 },

    // Floating empty document card
    {
      id: 'docCard',
      type: 'group',
      origin: [166, 152],
      children: [
        rect('cardBack', 108, 86, 116, 134, {
          radius: 16,
          fill: '$cardTint',
          rotation: -5,
          origin: [166, 152],
        }),
        rect('cardFront', 112, 82, 116, 134, {
          radius: 16,
          fill: '$card',
          stroke: { color: '$ink', width: 2.5 },
        }),
        // Dashed placeholder lines inside card
        rect('line1', 130, 108, 54, 8, { radius: 4, fill: '$indigoSoft' }),
        rect('line2', 130, 128, 78, 7, { radius: 3.5, fill: '$cardTint' }),
        rect('line3', 130, 146, 66, 7, { radius: 3.5, fill: '$cardTint' }),
        rect('line4', 130, 164, 44, 7, { radius: 3.5, fill: '$cardTint' }),
        // Dotted empty box at bottom of card
        rect('emptyBox', 130, 182, 78, 18, {
          radius: 6,
          fill: null,
          stroke: { color: '$sky', width: 2, dash: [5, 5], cap: 'round' },
        }),
      ],
    },

    // Floating ambient sparkles
    {
      id: 'spark1',
      type: 'path',
      origin: [92, 106],
      d: 'M92 98 L94 104 L100 106 L94 108 L92 114 L90 108 L84 106 L90 104 Z',
      fill: '$amber',
    },
    {
      id: 'spark2',
      type: 'ellipse',
      origin: [268, 112],
      cx: 268,
      cy: 112,
      rx: 5,
      ry: 5,
      fill: '$coral',
      opacity: 0.8,
    },
    {
      id: 'spark3',
      type: 'ellipse',
      origin: [98, 206],
      cx: 98,
      cy: 206,
      rx: 4,
      ry: 4,
      fill: '$indigo',
      opacity: 0.65,
    },

    // Search sparkle emitter (on tap)
    {
      id: 'searchSparks',
      type: 'emitter',
      x: 214,
      y: 142,
      particle: { type: 'path', d: 'M0 -5 L1.6 -1.6 L5 0 L1.6 1.6 L0 5 L-1.6 1.6 L-5 0 L-1.6 -1.6 Z', fill: '$indigo' },
      colors: ['$indigo', '$amber', '$coral'],
      rate: 0,
      max: 32,
      life: [0.55, 0.9],
      speed: [55, 115],
      angle: [0, 360],
      gravity: [0, 70],
      drag: 0.94,
      spin: [-180, 180],
      scaleOverLife: [1.0, 0.2],
      opacityOverLife: [1, 0],
    },

    // Magnifying glass (focal character)
    {
      id: 'magnifier',
      type: 'group',
      origin: [212, 148],
      children: [
        // Handle
        {
          id: 'magHandle',
          type: 'path',
          d: 'M240 176 L274 210',
          stroke: { color: '$ink', width: 15, cap: 'round' },
        },
        {
          id: 'magHandleAccent',
          type: 'path',
          d: 'M243 179 L271 207',
          stroke: { color: '$indigo', width: 9, cap: 'round' },
        },
        // Rim + glass lens
        {
          id: 'magGlass',
          type: 'ellipse',
          cx: 212,
          cy: 148,
          rx: 38,
          ry: 38,
          fill: {
            type: 'linear',
            x1: 178,
            y1: 112,
            x2: 246,
            y2: 184,
            stops: [
              { offset: 0, color: '#FFFFFFEE' },
              { offset: 1, color: '#DCE1FFCC' },
            ],
          },
          stroke: { color: '$ink', width: 4.5 },
        },
        // Inner curved highlight gleam
        {
          id: 'magGlint',
          type: 'path',
          origin: [212, 148],
          d: 'M189 136 C193 125 203 120 214 121',
          fill: null,
          stroke: { color: '#FFFFFF', width: 4, cap: 'round' },
        },
        // Tiny expressive question mark inside lens that pops on tap
        {
          id: 'qMark',
          type: 'group',
          origin: [212, 148],
          opacity: 0.9,
          children: [
            {
              id: 'qCurve',
              type: 'path',
              d: 'M205 141 C205 135 219 135 219 142 C219 147 212 148 212 153',
              fill: null,
              stroke: { color: '$indigoDeep', width: 3.5, cap: 'round' },
            },
            {
              id: 'qDot',
              type: 'ellipse',
              cx: 212,
              cy: 162,
              rx: 2.3,
              ry: 2.3,
              fill: '$indigoDeep',
            },
          ],
        },
      ],
    },
  ],
  clips: {
    idleFloat: {
      duration: 3.2,
      loop: 'loop',
      tracks: {
        'docCard.y': [
          { t: 0, v: 0 },
          { t: 1.6, v: -6, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'docCard.rotation': [
          { t: 0, v: -1.5 },
          { t: 1.6, v: 1.5, ease: 'inOutSine' },
          { t: 3.2, v: -1.5, ease: 'inOutSine' },
        ],
        'magnifier.y': [
          { t: 0, v: -2 },
          { t: 1.4, v: 6, ease: 'inOutSine' },
          { t: 3.2, v: -2, ease: 'inOutSine' },
        ],
        'magnifier.rotation': [
          { t: 0, v: -3 },
          { t: 1.5, v: 4, ease: 'inOutSine' },
          { t: 3.2, v: -3, ease: 'inOutSine' },
        ],
        'groundShadow.scaleX': [
          { t: 0, v: 1.0 },
          { t: 1.6, v: 0.92, ease: 'inOutSine' },
          { t: 3.2, v: 1.0, ease: 'inOutSine' },
        ],
        'spark1.scaleX': [
          { t: 0, v: 0.85 },
          { t: 1.6, v: 1.18, ease: 'inOutSine' },
          { t: 3.2, v: 0.85, ease: 'inOutSine' },
        ],
        'spark1.scaleY': [
          { t: 0, v: 0.85 },
          { t: 1.6, v: 1.18, ease: 'inOutSine' },
          { t: 3.2, v: 0.85, ease: 'inOutSine' },
        ],
        'spark2.y': [
          { t: 0, v: 0 },
          { t: 1.6, v: -8, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
        'spark3.y': [
          { t: 0, v: 0 },
          { t: 1.6, v: 7, ease: 'inOutSine' },
          { t: 3.2, v: 0, ease: 'inOutSine' },
        ],
      },
    },
    inspectSweep: {
      duration: 1.2,
      loop: 'once',
      tracks: {
        'magnifier.x': [
          { t: 0, v: 0 },
          { t: 0.25, v: -52, ease: 'inOutCubic' },
          { t: 0.62, v: 18, ease: 'inOutCubic' },
          { t: 0.92, v: -8, ease: 'inOutSine' },
          { t: 1.2, v: 0, ease: 'outSine' },
        ],
        'magnifier.y': [
          { t: 0, v: 0 },
          { t: 0.25, v: -18, ease: 'inOutSine' },
          { t: 0.62, v: 10, ease: 'inOutSine' },
          { t: 1.2, v: 0, ease: 'outSine' },
        ],
        'magnifier.rotation': [
          { t: 0, v: 0 },
          { t: 0.25, v: -18, ease: 'inOutCubic' },
          { t: 0.62, v: 14, ease: 'inOutCubic' },
          { t: 1.2, v: 0, ease: 'outBack' },
        ],
        'magnifier.scaleX': [
          { t: 0, v: 1 },
          { t: 0.14, v: 0.92, ease: 'inQuad' },
          { t: 0.35, v: 1.12, ease: 'outBack' },
          { t: 1.2, v: 1, ease: 'outSine' },
        ],
        'magnifier.scaleY': [
          { t: 0, v: 1 },
          { t: 0.14, v: 1.08, ease: 'inQuad' },
          { t: 0.35, v: 1.12, ease: 'outBack' },
          { t: 1.2, v: 1, ease: 'outSine' },
        ],
        'qMark.scaleX': [
          { t: 0, v: 1 },
          { t: 0.35, v: 1.22, ease: 'outBack' },
          { t: 0.72, v: 0.94, ease: 'inOutSine' },
          { t: 1.2, v: 1, ease: 'outSine' },
        ],
        'qMark.scaleY': [
          { t: 0, v: 1 },
          { t: 0.35, v: 1.22, ease: 'outBack' },
          { t: 0.72, v: 0.94, ease: 'inOutSine' },
          { t: 1.2, v: 1, ease: 'outSine' },
        ],
        'docCard.rotation': [
          { t: 0, v: 0 },
          { t: 0.3, v: -7, ease: 'inOutSine' },
          { t: 0.7, v: 5, ease: 'inOutSine' },
          { t: 1.2, v: 0, ease: 'outSine' },
        ],
        'searchSparks.rate': [
          { t: 0, v: 0 },
          { t: 0.18, v: 32, ease: 'hold' },
          { t: 0.45, v: 0, ease: 'hold' },
          { t: 1.2, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      search: { type: 'trigger', note: 'Plays the magnifying glass inspection sweep' },
    },
    layers: [
      {
        name: 'base',
        initial: 'idle',
        states: { idle: { clip: 'idleFloat' } },
      },
      {
        name: 'action',
        mode: 'override',
        initial: 'rest',
        states: {
          rest: {},
          searching: {
            clip: 'inspectSweep',
            onEnter: [{ emit: 'searched' }],
          },
        },
        transitions: [
          { from: 'rest', to: 'searching', when: 'search', duration: 0.14 },
          { from: 'searching', to: 'rest', onDone: true, duration: 0.24 },
        ],
      },
    ],
    listeners: [
      { on: 'click', do: [{ fire: 'search' }] },
    ],
  },
  bindings: [
    { target: 'magnifier.x', expr: 'lookX("magnifier", 14, 240)', mode: 'add', spring: { smooth: 0.14 } },
    { target: 'magnifier.y', expr: 'lookY("magnifier", 10, 240)', mode: 'add', spring: { smooth: 0.14 } },
    { target: 'docCard.x', expr: 'lookX("docCard", -6, 260)', mode: 'add', spring: { smooth: 0.22 } },
  ],
});

writeJson('nothing-found.sim.json', {
  seed: 1,
  fps: 60,
  until: 2.8,
  steps: [
    { at: 0.0, pointer: [100, 120] },
    { at: 0.4, expect: { states: { base: 'idle', action: 'rest' }, values: { 'magnifier.x': { lt: -2 } } } },
    { at: 0.6, click: [200, 150] },
    { at: 0.9, expect: { states: { action: 'searching' }, events: ['searched'], drawn: ['searchSparks#*'], values: { 'magnifier.x': { lt: -20 } } } },
    { at: 2.3, expect: { states: { action: 'rest' } } },
  ],
});

// ============================================================================
// 2. INBOX ZERO (360×300)
// ============================================================================
writeJson('inbox-zero.wisp.json', {
  wisp: '0.1',
  name: 'empty-inbox-zero',
  description:
    'Empty-state illustration: "Inbox zero" (360×300). A serene floating open envelope tray with a glowing emerald check badge and gentle sparkles. Host contract — trigger: `celebrate` (also fired on clicking the artboard) plays a joyful hop with a multi-color confetti burst and emits `celebrated`.',
  artboard: { width: 360, height: 300, background: '$bg' },
  palette: PALETTE,
  nodes: [
    { id: 'halo', type: 'ellipse', cx: 180, cy: 148, rx: 106, ry: 84, fill: '$emeraldSoft', opacity: 0.55 },
    { id: 'groundShadow', type: 'ellipse', cx: 180, cy: 244, rx: 84, ry: 11, fill: '$shadow', opacity: 0.72 },

    // Confetti burst emitter
    {
      id: 'confetti',
      type: 'emitter',
      x: 180,
      y: 126,
      particle: { type: 'rect', cx: 0, cy: 0, width: 7, height: 10, radius: 2, fill: '$emerald' },
      colors: ['$emerald', '$indigo', '$amber', '$coral'],
      rate: 0,
      max: 42,
      life: [0.75, 1.15],
      speed: [110, 210],
      angle: [220, 320],
      spawnX: [-36, 36],
      gravity: [0, 320],
      spin: [-240, 240],
      scaleOverLife: [1.0, 0.5],
      opacityOverLife: [1, 0],
    },

    // Envelope & badge character group
    {
      id: 'inboxRig',
      type: 'group',
      origin: [180, 210],
      children: [
        // Back flap of open envelope
        {
          id: 'envFlap',
          type: 'path',
          origin: [180, 140],
          d: 'M102 140 L172 94 C177 91 183 91 188 94 L258 140 Z',
          fill: '$cardTint',
          stroke: { color: '$ink', width: 2.5, join: 'round' },
        },
        // Rising clean letter sheet inside
        {
          id: 'cleanSheet',
          type: 'group',
          origin: [180, 150],
          children: [
            rect('sheetBody', 124, 96, 112, 92, {
              radius: 12,
              fill: '$card',
              stroke: { color: '$ink', width: 2.5 },
            }),
            // Emerald check emblem on sheet
            {
              id: 'checkBadge',
              type: 'group',
              origin: [180, 134],
              children: [
                {
                  id: 'badgeCircle',
                  type: 'ellipse',
                  cx: 180,
                  cy: 134,
                  rx: 26,
                  ry: 26,
                  fill: '$emerald',
                },
                {
                  id: 'badgeCheck',
                  type: 'path',
                  d: 'M168 134 L176 142 L193 125',
                  fill: null,
                  stroke: { color: '#FFFFFF', width: 4.5, cap: 'round', join: 'round' },
                },
              ],
            },
          ],
        },
        // Front pocket of envelope
        {
          id: 'envPocket',
          type: 'path',
          d: 'M102 140 L166 184 C175 190 185 190 194 184 L258 140 L258 212 C258 220 251 226 243 226 L117 226 C109 226 102 220 102 212 Z',
          fill: '$card',
          stroke: { color: '$ink', width: 2.5, join: 'round' },
        },
        // Subtle inner crease accents
        {
          id: 'envLeftCrease',
          type: 'path',
          d: 'M106 220 L152 178',
          fill: null,
          stroke: { color: '$cardTint', width: 2.5, cap: 'round' },
        },
        {
          id: 'envRightCrease',
          type: 'path',
          d: 'M254 220 L208 178',
          fill: null,
          stroke: { color: '$cardTint', width: 2.5, cap: 'round' },
        },
      ],
    },

    // Ambient floating stars
    {
      id: 'starL',
      type: 'path',
      origin: [88, 118],
      d: 'M88 111 L90 116 L95 118 L90 120 L88 125 L86 120 L81 118 L86 116 Z',
      fill: '$emerald',
    },
    {
      id: 'starR',
      type: 'path',
      origin: [274, 108],
      d: 'M274 100 L276 106 L282 108 L276 110 L274 116 L272 110 L266 108 L272 106 Z',
      fill: '$amber',
    },
  ],
  clips: {
    calmHover: {
      duration: 3.0,
      loop: 'loop',
      tracks: {
        'inboxRig.y': [
          { t: 0, v: 0 },
          { t: 1.5, v: -7, ease: 'inOutSine' },
          { t: 3.0, v: 0, ease: 'inOutSine' },
        ],
        'cleanSheet.y': [
          { t: 0, v: 0 },
          { t: 1.55, v: -5, ease: 'inOutSine' },
          { t: 3.0, v: 0, ease: 'inOutSine' },
        ],
        'groundShadow.scaleX': [
          { t: 0, v: 1 },
          { t: 1.5, v: 0.9, ease: 'inOutSine' },
          { t: 3.0, v: 1, ease: 'inOutSine' },
        ],
        'starL.y': [
          { t: 0, v: 0 },
          { t: 1.5, v: -9, ease: 'inOutSine' },
          { t: 3.0, v: 0, ease: 'inOutSine' },
        ],
        'starR.rotation': [
          { t: 0, v: 0 },
          { t: 1.5, v: 22, ease: 'inOutSine' },
          { t: 3.0, v: 0, ease: 'inOutSine' },
        ],
      },
    },
    joyHop: {
      duration: 1.05,
      loop: 'once',
      tracks: {
        'inboxRig.y': [
          { t: 0, v: 0 },
          { t: 0.14, v: 8, ease: 'inQuad' },
          { t: 0.42, v: -26, ease: 'outQuad' },
          { t: 0.72, v: 4, ease: 'inOutSine' },
          { t: 1.05, v: 0, ease: 'outSine' },
        ],
        'inboxRig.scaleX': [
          { t: 0, v: 1 },
          { t: 0.14, v: 1.1, ease: 'inQuad' },
          { t: 0.36, v: 0.93, ease: 'outQuad' },
          { t: 0.72, v: 1.04, ease: 'inOutSine' },
          { t: 1.05, v: 1, ease: 'outSine' },
        ],
        'inboxRig.scaleY': [
          { t: 0, v: 1 },
          { t: 0.14, v: 0.9, ease: 'inQuad' },
          { t: 0.36, v: 1.08, ease: 'outQuad' },
          { t: 0.72, v: 0.96, ease: 'inOutSine' },
          { t: 1.05, v: 1, ease: 'outSine' },
        ],
        'cleanSheet.y': [
          { t: 0, v: 0 },
          { t: 0.38, v: -18, ease: 'outBack' },
          { t: 1.05, v: 0, ease: 'inOutSine' },
        ],
        'checkBadge.scaleX': [
          { t: 0, v: 1 },
          { t: 0.36, v: 1.2, ease: 'inOutSine' },
          { t: 0.72, v: 0.96, ease: 'inOutSine' },
          { t: 1.05, v: 1, ease: 'outSine' },
        ],
        'checkBadge.scaleY': [
          { t: 0, v: 1 },
          { t: 0.36, v: 1.2, ease: 'inOutSine' },
          { t: 0.72, v: 0.96, ease: 'inOutSine' },
          { t: 1.05, v: 1, ease: 'outSine' },
        ],
        'confetti.rate': [
          { t: 0, v: 0 },
          { t: 0.18, v: 34, ease: 'hold' },
          { t: 0.44, v: 0, ease: 'hold' },
          { t: 1.05, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      celebrate: { type: 'trigger', note: 'Triggers the celebratory envelope hop and confetti burst' },
    },
    layers: [
      {
        name: 'base',
        initial: 'idle',
        states: { idle: { clip: 'calmHover' } },
      },
      {
        name: 'action',
        mode: 'override',
        initial: 'rest',
        states: {
          rest: {},
          celebrating: {
            clip: 'joyHop',
            onEnter: [{ emit: 'celebrated' }],
          },
        },
        transitions: [
          { from: 'rest', to: 'celebrating', when: 'celebrate', duration: 0.12 },
          { from: 'celebrating', to: 'rest', onDone: true, duration: 0.22 },
        ],
      },
    ],
    listeners: [
      { on: 'click', do: [{ fire: 'celebrate' }] },
    ],
  },
  bindings: [
    { target: 'inboxRig.rotation', expr: 'lookX("inboxRig", 7, 260)', mode: 'add', spring: { smooth: 0.18 } },
    { target: 'cleanSheet.x', expr: 'lookX("cleanSheet", 5, 260)', mode: 'add', spring: { smooth: 0.14 } },
  ],
});

writeJson('inbox-zero.sim.json', {
  seed: 2,
  fps: 60,
  until: 2.6,
  steps: [
    { at: 0.0, pointer: [280, 130] },
    { at: 0.35, expect: { states: { base: 'idle', action: 'rest' }, values: { 'inboxRig.rotation': { gt: 1 } } } },
    { at: 0.5, click: [180, 150] },
    { at: 0.85, expect: { states: { action: 'celebrating' }, events: ['celebrated'], drawn: ['confetti#*'], values: { 'inboxRig.y': { lt: -10 } } } },
    { at: 2.2, expect: { states: { action: 'rest' } } },
  ],
});

// ============================================================================
// 3. OFFLINE (360×300)
// ============================================================================
writeJson('offline.wisp.json', {
  wisp: '0.1',
  name: 'empty-offline',
  description:
    'Empty-state illustration: "Offline" (360×300). A softly bobbing cloud with gently drifting unplugged cord ends and pulsing disconnected Wi-Fi arcs. Host contract — trigger: `retry` (also fired on clicking the artboard) makes the plugs lunge together with an amber spark burst and hopeful signal ripple, emitting `retry`.',
  artboard: { width: 360, height: 300, background: '$bg' },
  palette: PALETTE,
  nodes: [
    { id: 'halo', type: 'ellipse', cx: 180, cy: 146, rx: 108, ry: 84, fill: '$coralSoft', opacity: 0.45 },
    { id: 'groundShadow', type: 'ellipse', cx: 180, cy: 244, rx: 86, ry: 11, fill: '$shadow', opacity: 0.72 },

    // Spark emitter between plugs
    {
      id: 'plugSparks',
      type: 'emitter',
      x: 180,
      y: 204,
      particle: { type: 'path', d: 'M0 -5 L2 -1 L5 0 L2 1 L0 5 L-2 1 L-5 0 L-2 -1 Z', fill: '$amber' },
      colors: ['$amber', '$coral', '$indigo'],
      rate: 0,
      max: 32,
      life: [0.45, 0.8],
      speed: [65, 135],
      angle: [0, 360],
      gravity: [0, 180],
      drag: 0.93,
      spin: [-200, 200],
      scaleOverLife: [1.0, 0.15],
      opacityOverLife: [1, 0],
    },

    // Cloud + Wi-Fi arcs
    {
      id: 'cloudRig',
      type: 'group',
      origin: [180, 134],
      children: [
        // Wi-Fi arcs above cloud
        {
          id: 'wifiArcOuter',
          type: 'path',
          d: 'M146 66 C164 48 196 48 214 66',
          fill: null,
          stroke: { color: '$coral', width: 4, cap: 'round' },
          opacity: 0.45,
        },
        {
          id: 'wifiArcInner',
          type: 'path',
          d: 'M159 78 C170 67 190 67 201 78',
          fill: null,
          stroke: { color: '$coral', width: 4, cap: 'round' },
          opacity: 0.65,
        },
        // Cloud silhouette
        {
          id: 'cloudBody',
          type: 'path',
          d: 'M122 162 C106 162 96 151 96 137 C96 124 106 114 119 113 C124 96 141 85 160 88 C172 78 194 78 206 90 C222 88 238 99 240 115 C254 117 264 128 264 141 C264 153 254 162 240 162 Z',
          fill: '$card',
          stroke: { color: '$ink', width: 2.5, join: 'round' },
        },
        // Sleepy eyes + small flat mouth on cloud
        {
          id: 'cloudEyeL',
          type: 'path',
          d: 'M152 134 C155 138 161 138 164 134',
          fill: null,
          stroke: { color: '$ink', width: 2.6, cap: 'round' },
        },
        {
          id: 'cloudEyeR',
          type: 'path',
          d: 'M196 134 C199 138 205 138 208 134',
          fill: null,
          stroke: { color: '$ink', width: 2.6, cap: 'round' },
        },
        {
          id: 'cloudMouth',
          type: 'path',
          d: 'M173 145 C177 142 183 142 187 145',
          fill: null,
          stroke: { color: '$inkSoft', width: 2.4, cap: 'round' },
        },
        // Diagonal disconnect badge pill
        {
          id: 'slashBadge',
          type: 'group',
          origin: [236, 94],
          children: [
            { id: 'slashBg', type: 'ellipse', cx: 236, cy: 94, rx: 14, ry: 14, fill: '$coral' },
            { id: 'slashLine', type: 'path', d: 'M231 89 L241 99 M241 89 L231 99', fill: null, stroke: { color: '#FFFFFF', width: 2.8, cap: 'round' } },
          ],
        },
      ],
    },

    // Disconnected plug ends below the cloud
    {
      id: 'plugLeft',
      type: 'group',
      origin: [152, 204],
      children: [
        { id: 'cordL', type: 'path', d: 'M84 212 C106 212 118 204 138 204', fill: null, stroke: { color: '$ink', width: 4, cap: 'round' } },
        rect('headL', 136, 194, 24, 20, { radius: 6, fill: '$indigo', stroke: { color: '$ink', width: 2.5 } }),
        { id: 'prong1', type: 'path', d: 'M160 200 L169 200 M160 208 L169 208', fill: null, stroke: { color: '$ink', width: 2.8, cap: 'round' } },
      ],
    },
    {
      id: 'plugRight',
      type: 'group',
      origin: [208, 204],
      children: [
        { id: 'cordR', type: 'path', d: 'M276 212 C254 212 242 204 222 204', fill: null, stroke: { color: '$ink', width: 4, cap: 'round' } },
        rect('headR', 200, 194, 24, 20, { radius: 6, fill: '$coral', stroke: { color: '$ink', width: 2.5 } }),
      ],
    },
  ],
  clips: {
    driftIdle: {
      duration: 3.4,
      loop: 'loop',
      tracks: {
        'cloudRig.y': [
          { t: 0, v: 0 },
          { t: 1.7, v: -6, ease: 'inOutSine' },
          { t: 3.4, v: 0, ease: 'inOutSine' },
        ],
        'plugLeft.x': [
          { t: 0, v: 0 },
          { t: 1.7, v: -5, ease: 'inOutSine' },
          { t: 3.4, v: 0, ease: 'inOutSine' },
        ],
        'plugRight.x': [
          { t: 0, v: 0 },
          { t: 1.7, v: 5, ease: 'inOutSine' },
          { t: 3.4, v: 0, ease: 'inOutSine' },
        ],
        'wifiArcOuter.opacity': [
          { t: 0, v: 0.25 },
          { t: 1.7, v: 0.72, ease: 'inOutSine' },
          { t: 3.4, v: 0.25, ease: 'inOutSine' },
        ],
        'wifiArcInner.opacity': [
          { t: 0, v: 0.45 },
          { t: 1.4, v: 0.9, ease: 'inOutSine' },
          { t: 3.4, v: 0.45, ease: 'inOutSine' },
        ],
        'groundShadow.scaleX': [
          { t: 0, v: 1 },
          { t: 1.7, v: 0.93, ease: 'inOutSine' },
          { t: 3.4, v: 1, ease: 'inOutSine' },
        ],
      },
    },
    reconnectTry: {
      duration: 1.15,
      loop: 'once',
      tracks: {
        'plugLeft.x': [
          { t: 0, v: 0 },
          { t: 0.18, v: -12, ease: 'inQuad' },
          { t: 0.42, v: 15, ease: 'outBack' },
          { t: 0.7, v: 12, ease: 'inOutSine' },
          { t: 1.15, v: 0, ease: 'outSine' },
        ],
        'plugRight.x': [
          { t: 0, v: 0 },
          { t: 0.18, v: 12, ease: 'inQuad' },
          { t: 0.42, v: -15, ease: 'outBack' },
          { t: 0.7, v: -12, ease: 'inOutSine' },
          { t: 1.15, v: 0, ease: 'outSine' },
        ],
        'cloudRig.y': [
          { t: 0, v: 0 },
          { t: 0.42, v: -12, ease: 'outBack' },
          { t: 1.15, v: 0, ease: 'inOutSine' },
        ],
        'cloudRig.scaleX': [
          { t: 0, v: 1 },
          { t: 0.2, v: 1.06, ease: 'inQuad' },
          { t: 0.44, v: 0.95, ease: 'outQuad' },
          { t: 1.15, v: 1, ease: 'outSine' },
        ],
        'cloudRig.scaleY': [
          { t: 0, v: 1 },
          { t: 0.2, v: 0.94, ease: 'inQuad' },
          { t: 0.44, v: 1.06, ease: 'outQuad' },
          { t: 1.15, v: 1, ease: 'outSine' },
        ],
        'slashBadge.rotation': [
          { t: 0, v: 0 },
          { t: 0.3, v: -16, ease: 'inOutSine' },
          { t: 0.56, v: 14, ease: 'inOutSine' },
          { t: 0.82, v: -8, ease: 'inOutSine' },
          { t: 1.15, v: 0, ease: 'outSine' },
        ],
        'plugSparks.rate': [
          { t: 0, v: 0 },
          { t: 0.36, v: 36, ease: 'hold' },
          { t: 0.60, v: 0, ease: 'hold' },
          { t: 1.15, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      retry: { type: 'trigger', note: 'Attempts reconnection with plug lunge and sparks' },
    },
    layers: [
      {
        name: 'base',
        initial: 'idle',
        states: { idle: { clip: 'driftIdle' } },
      },
      {
        name: 'action',
        mode: 'override',
        initial: 'rest',
        states: {
          rest: {},
          retrying: {
            clip: 'reconnectTry',
            onEnter: [{ emit: 'retry' }],
          },
        },
        transitions: [
          { from: 'rest', to: 'retrying', when: 'retry', duration: 0.12 },
          { from: 'retrying', to: 'rest', onDone: true, duration: 0.24 },
        ],
      },
    ],
    listeners: [
      { on: 'click', do: [{ fire: 'retry' }] },
    ],
  },
  bindings: [
    { target: 'cloudRig.x', expr: 'lookX("cloudRig", 8, 260)', mode: 'add', spring: { smooth: 0.18 } },
    { target: 'cloudRig.rotation', expr: 'lookX("cloudRig", 4, 260)', mode: 'add', spring: { smooth: 0.22 } },
  ],
});

writeJson('offline.sim.json', {
  seed: 3,
  fps: 60,
  until: 2.6,
  steps: [
    { at: 0.0, pointer: [80, 120] },
    { at: 0.35, expect: { states: { base: 'idle', action: 'rest' }, values: { 'cloudRig.x': { lt: -1 } } } },
    { at: 0.5, click: [180, 180] },
    { at: 0.95, expect: { states: { action: 'retrying' }, events: ['retry'], drawn: ['plugSparks#*'], values: { 'plugLeft.x': { gt: 6 } } } },
    { at: 2.2, expect: { states: { action: 'rest' } } },
  ],
});

console.log('Generated examples/empty-states/* (3 docs + 3 sims)');
