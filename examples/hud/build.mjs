// Builds examples/hud/tidepool.wisp.json — "Tidepool", the brass-and-glass HUD of a
// fictional deep-sea diving arcade game. Run: node examples/hud/build.mjs
//
// Everything is generated here so the repeated geometry (wheel petals, ammo bolts, pearl
// sockets) and the long sector expression stay in one place.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WISP = path.join(ROOT, 'bin/wisp.mjs');
const FONT_FILE = path.join(ROOT, 'test/fixtures/fonts/WispTestSans-Regular.ttf');
const OUT = path.join(__dirname, 'tidepool.wisp.json');

const W = 960;
const H = 540;
const CX = W / 2;
const CY = H / 2;

const C = {
  brassHi: '#ffe7a8',
  brass: '#d9a64f',
  brassMid: '#ae7a2f',
  brassLo: '#6d4718',
  brassEdge: '#2e1d0b',
  glassInk: '#06161dee',
  glassLine: '#bdf6ff55',
  cream: '#fff1cf',
  creamDim: '#fff1cf99',
  o2Hi: '#9af8ff',
  o2: '#2cc4dc',
  o2Lo: '#137f9c',
  hullHi: '#ffd27a',
  hull: '#f29a3c',
  hullLo: '#b8561c',
  trail: '#ff6b5e',
  danger: '#ff4a3d',
  pearl: '#fffaf3',
};

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
const r1 = (n) => Math.round(n * 100) / 100;
const rad = (deg) => (deg * Math.PI) / 180;
const polar = (cx, cy, r, deg) => [r1(cx + r * Math.cos(rad(deg))), r1(cy + r * Math.sin(rad(deg)))];

function rect(id, x, y, w, h, opts = {}) {
  return { id, type: 'rect', cx: r1(x + w / 2), cy: r1(y + h / 2), width: w, height: h, ...opts };
}
function circle(id, cx, cy, r, opts = {}) {
  return { id, type: 'ellipse', cx, cy, rx: r, ry: r, ...opts };
}
function pathN(id, d, opts = {}) {
  return { id, type: 'path', d, ...opts };
}
function text(id, str, x, y, size, opts = {}) {
  return { id, type: 'text', text: str, font: 'ui', size, at: [x, y], align: 'left', fill: C.cream, ...opts };
}
function group(id, children, opts = {}) {
  return { id, type: 'group', ...opts, children };
}
function linear(x1, y1, x2, y2, stops) {
  return { type: 'linear', x1, y1, x2, y2, stops: stops.map(([offset, color]) => ({ offset, color })) };
}
function radial(cx, cy, r, stops, fx, fy) {
  const g = { type: 'radial', cx, cy, r, stops: stops.map(([offset, color]) => ({ offset, color })) };
  if (fx !== undefined) Object.assign(g, { fx, fy });
  return g;
}
const brassV = (y1, y2) =>
  linear(0, y1, 0, y2, [
    [0, C.brassHi],
    [0.28, C.brass],
    [0.72, C.brassMid],
    [1, C.brassLo],
  ]);
const k = (t, v, ease) => (ease ? { t, v, ease } : { t, v });

// A brass plate with a recessed glass window and four rivets.
function plate(id, x, y, w, h, r = 18) {
  const inset = 7;
  const rivets = [
    [x + 11, y + 11],
    [x + w - 11, y + 11],
    [x + 11, y + h - 11],
    [x + w - 11, y + h - 11],
  ];
  return [
    rect(`${id}Shadow`, x + 2, y + 6, w, h, { radius: r, fill: '#01080c66' }),
    rect(`${id}Brass`, x, y, w, h, { radius: r, fill: brassV(y, y + h), stroke: { color: C.brassEdge, width: 2 } }),
    rect(`${id}Bevel`, x + 3, y + 2.5, w - 6, h - 6, { radius: r - 3, fill: null, stroke: { color: '#fff4cf88', width: 1.2 } }),
    rect(`${id}Glass`, x + inset, y + inset, w - inset * 2, h - inset * 2, {
      radius: r - 6,
      fill: linear(0, y, 0, y + h, [
        [0, '#0d3440f2'],
        [0.5, '#061c25f4'],
        [1, '#04131af6'],
      ]),
      stroke: { color: '#2b1a08', width: 1.5 },
    }),
    rect(`${id}Glare`, x + inset + 6, y + inset + 3, w - inset * 2 - 12, 9, { radius: 4.5, fill: linear(0, y + inset, 0, y + inset + 12, [[0, '#d8fbff2e'], [1, '#d8fbff00']]) }),
    ...rivets.map(([cx, cy], i) =>
      circle(`${id}Rivet${i}`, cx, cy, 3.2, {
        fill: radial(cx - 1, cy - 1, 3.6, [[0, '#fff6d6'], [0.5, C.brass], [1, C.brassLo]]),
        stroke: { color: C.brassEdge, width: 0.8 },
      }),
    ),
  ];
}

// ---------------------------------------------------------------------------
// tool icons (drawn around 0,0, ~28 px)
// ---------------------------------------------------------------------------
const TOOLS = ['HARPOON', 'LANTERN', 'SONAR', 'CLAW'];
const ICON_STROKE = (color, width = 2.6) => ({ color, width, cap: 'round', join: 'round' });

function iconShapes(kind, p, color) {
  switch (kind) {
    case 0: // harpoon: diagonal shaft, arrow head, fletching
      return [
        pathN(`${p}Shaft`, 'M -11 11 L 7 -7', { fill: null, stroke: ICON_STROKE(color) }),
        pathN(`${p}Head`, 'M 13 -13 L 2.5 -9.5 L 9.5 -2.5 Z', { fill: color, stroke: ICON_STROKE(color, 1.4) }),
        pathN(`${p}Fletch`, 'M -11 4 L -11 11 L -4 11 M -7 1 L -7 7 L -1 7', { fill: null, stroke: ICON_STROKE(color, 2) }),
      ];
    case 1: // lantern: handle, cage, glowing core
      return [
        pathN(`${p}Handle`, 'M -5.5 -9 C -5.5 -15, 5.5 -15, 5.5 -9', { fill: null, stroke: ICON_STROKE(color, 2.2) }),
        rect(`${p}Cap`, -8, -10, 16, 4, { radius: 1.5, fill: color }),
        rect(`${p}Cage`, -6.5, -6, 13, 15, { radius: 3, fill: null, stroke: ICON_STROKE(color, 2.2) }),
        circle(`${p}Core`, 0, 1.5, 3.4, { fill: '#ffd66b' }),
        rect(`${p}Base`, -8, 9, 16, 3.5, { radius: 1.5, fill: color }),
      ];
    case 2: // sonar: emitter dot and three arcs
      return [
        circle(`${p}Dot`, -8, 8, 3.2, { fill: color }),
        ...[7, 12.5, 18].map((r, i) =>
          pathN(`${p}Arc${i}`, `M -8 ${8 - r} A ${r} ${r} 0 0 1 ${-8 + r} 8`, { fill: null, stroke: ICON_STROKE(color, 2.3) }),
        ),
      ];
    default: // claw: stem and two hooked prongs
      return [
        rect(`${p}Stem`, -2, -14, 4, 9, { radius: 1.5, fill: color }),
        circle(`${p}Knuckle`, 0, -4, 3.6, { fill: color }),
        pathN(`${p}ProngL`, 'M -1.5 -2 C -10 0, -12 8, -6 13 L -3 10', { fill: null, stroke: ICON_STROKE(color, 2.4) }),
        pathN(`${p}ProngR`, 'M 1.5 -2 C 10 0, 12 8, 6 13 L 3 10', { fill: null, stroke: ICON_STROKE(color, 2.4) }),
      ];
  }
}
// outer group carries the static placement, inner group is free to animate around 0,0
function icon(kind, id, x, y, color, scale = 1) {
  return group(`${id}Place`, [group(id, iconShapes(kind, id, color), { origin: [0, 0], scaleX: scale, scaleY: scale })], { x, y });
}

// ---------------------------------------------------------------------------
// the gesture: press anywhere, drag; the drag direction picks a quadrant
// ---------------------------------------------------------------------------
// px/py are the press point (set by the first pointerdown listener). Up = 0, right = 1,
// down = 2, left = 3; a drag shorter than 26 px picks nothing (-1).
const SEC =
  '(dist(px, py, pointer.x, pointer.y) > 26 ? (round((deg(atan2(pointer.y - py, pointer.x - px)) + 90) / 90) % 4 + 4) % 4 : -1)';
const WHEEL_OPEN = "is('wheel', 'open')";
const DRAG_LEN = 'max(dist(px, py, pointer.x, pointer.y), 1)';

// ---------------------------------------------------------------------------
// components
// ---------------------------------------------------------------------------
const PETAL_R_IN = 58;
const PETAL_R_OUT = 138;
const PETAL_HALF = 41; // degrees either side of the petal's axis

function wedge(rIn, rOut, half) {
  const a0 = -90 - half;
  const a1 = -90 + half;
  const [ox0, oy0] = polar(0, 0, rOut, a0);
  const [ox1, oy1] = polar(0, 0, rOut, a1);
  const [ix1, iy1] = polar(0, 0, rIn, a1);
  const [ix0, iy0] = polar(0, 0, rIn, a0);
  return `M ${ox0} ${oy0} A ${rOut} ${rOut} 0 0 1 ${ox1} ${oy1} L ${ix1} ${iy1} A ${rIn} ${rIn} 0 0 0 ${ix0} ${iy0} Z`;
}
function arc(r, half) {
  const [x0, y0] = polar(0, 0, r, -90 - half);
  const [x1, y1] = polar(0, 0, r, -90 + half);
  return `M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`;
}

// One quarter of the tool wheel, drawn pointing up; instances rotate it into place.
const petalComponent = {
  nodes: [
    group(
      'body',
      [
        pathN('glow', wedge(PETAL_R_IN - 4, PETAL_R_OUT + 8, PETAL_HALF + 2), {
          fill: '#7ff3ff',
          opacity: 0,
          shadow: { color: '#7ff3ffaa', blur: 18 },
        }),
        pathN('wedge', wedge(PETAL_R_IN, PETAL_R_OUT, PETAL_HALF), {
          fill: '#0a2630e0',
          stroke: { color: '#c9954299', width: 1.6, join: 'round' },
        }),
        pathN('sheen', wedge(PETAL_R_OUT - 30, PETAL_R_OUT - 3, PETAL_HALF - 3), {
          fill: linear(0, -PETAL_R_OUT, 0, -PETAL_R_OUT + 34, [[0, '#d8fbff30'], [1, '#d8fbff00']]),
        }),
        pathN('rim', arc(PETAL_R_OUT + 1, PETAL_HALF - 2), {
          fill: null,
          stroke: { color: C.brassMid, width: 4, cap: 'round' },
        }),
        pathN('flash', wedge(PETAL_R_IN, PETAL_R_OUT, PETAL_HALF), { fill: '#fff6dd', opacity: 0 }),
      ],
      { origin: [0, -98] },
    ),
  ],
  poses: {
    hot: { 'body.y': -9, 'body.scale': 1.05, 'glow.opacity': 0.42, 'wedge.fill': '#15505ff0', 'rim.stroke.color': C.brassHi },
    chosen: { 'rim.stroke.color': C.brassHi, 'rim.stroke.width': 6 },
  },
  clips: {
    pick: {
      duration: 0.5,
      loop: 'once',
      tracks: {
        'flash.opacity': [k(0, 0), k(0.06, 0.75, 'outQuad'), k(0.5, 0, 'outSine')],
        'rim.stroke.width': [k(0, 4), k(0.08, 9, 'outQuad'), k(0.5, 6, 'outSine')],
        'rim.stroke.color': C.brassHi,
      },
    },
  },
  machine: {
    inputs: {
      hot: { type: 'bool', default: false, note: 'the drag currently points at this petal' },
      chosen: { type: 'bool', default: false, note: 'this petal is the equipped tool' },
    },
    layers: [
      {
        name: 'hover',
        initial: 'idle',
        states: { idle: {}, hot: { pose: 'hot' } },
        transitions: [
          { from: 'idle', to: 'hot', when: 'hot', duration: 0.18, ease: 'outBack' },
          { from: 'hot', to: 'idle', when: '!hot', duration: 0.22 },
        ],
      },
      {
        name: 'chosen',
        initial: 'off',
        states: { off: {}, pick: { clip: 'pick' }, on: { pose: 'chosen' } },
        transitions: [
          { from: 'off', to: 'pick', when: 'chosen', duration: 0.05 },
          { from: 'pick', to: 'on', onDone: true, duration: 0.1 },
          { from: ['pick', 'on'], to: 'off', when: '!chosen', duration: 0.2 },
        ],
      },
    ],
  },
};

// A harpoon bolt in the magazine row. Drawn standing on 0,0.
const boltComponent = {
  nodes: [
    rect('slot', -4.5, -27, 9, 29, { radius: 4.5, fill: '#020c10', stroke: { color: '#3c2a12', width: 1 } }),
    group(
      'bolt',
      [
        rect('shaft', -1.3, -18, 2.6, 18, { radius: 1.2, fill: linear(-1.3, 0, 1.3, 0, [[0, '#d6e6ea'], [1, '#7f97a0']]) }),
        pathN('tip', 'M 0 -26 L 3.6 -17 L -3.6 -17 Z', { fill: C.brassHi, stroke: { color: C.brassLo, width: 0.8, join: 'round' } }),
        pathN('fin', 'M -1.3 -1 L -4 2 L -4 -4 L -1.3 -7 Z M 1.3 -1 L 4 2 L 4 -4 L 1.3 -7 Z', { fill: C.trail }),
      ],
      { origin: [0, -10] },
    ),
  ],
  poses: { gone: { 'bolt.y': -18, 'bolt.opacity': 0, 'bolt.rotation': 0 } },
  clips: {
    spend: {
      duration: 0.32,
      loop: 'once',
      tracks: {
        'bolt.y': [k(0, 0), k(0.05, 3, 'outQuad'), k(0.32, -18, 'inQuad')],
        'bolt.opacity': [k(0, 1), k(0.12, 1), k(0.32, 0, 'inQuad')],
        'bolt.rotation': [k(0, 0), k(0.32, 18, 'inQuad')],
      },
    },
    load: {
      duration: 0.42,
      loop: 'once',
      tracks: {
        'bolt.y': [k(0, -18), k(0.16, 3, 'inQuad'), k(0.28, -1.5, 'outSine'), k(0.42, 0, 'inOutSine')],
        'bolt.opacity': [k(0, 0), k(0.1, 1, 'outQuad')],
        'bolt.scaleY': [k(0, 1), k(0.16, 1), k(0.21, 0.84, 'outQuad'), k(0.42, 1, 'outBack')],
      },
    },
  },
  machine: {
    inputs: {
      loaded: { type: 'bool', default: true, note: 'this chamber holds a bolt' },
      delay: { type: 'number', default: 0, note: 'seconds to wait before loading, so a reload cascades' },
    },
    layers: [
      {
        name: 'chamber',
        initial: 'loaded',
        states: { loaded: {}, spent: { clip: 'spend' }, wait: { pose: 'gone' }, loading: { clip: 'load' } },
        transitions: [
          { from: ['loaded', 'loading'], to: 'spent', when: '!loaded', duration: 0.05 },
          { from: 'spent', to: 'wait', when: 'loaded', duration: 0.05 },
          { from: 'wait', to: 'loading', when: 'state.time >= delay', duration: 0.04 },
          { from: 'wait', to: 'spent', when: '!loaded', duration: 0.05 },
          { from: 'loading', to: 'loaded', onDone: true, duration: 0.05 },
        ],
      },
    ],
  },
};

// A pearl in its brass shell socket on the "dive complete" card.
const pearlComponent = {
  nodes: [
    circle('socketRim', 0, 0, 27, { fill: brassV(-27, 27), stroke: { color: C.brassEdge, width: 1.5 } }),
    circle('socket', 0, 1, 21.5, { fill: radial(0, -6, 26, [[0, '#0b2a33'], [1, '#020a0e']]) }),
    circle('ghost', 0, 1, 12, { fill: null, stroke: { color: '#bdf6ff33', width: 1.4, dash: [3, 4] } }),
    {
      id: 'sparkle',
      type: 'emitter',
      x: 0,
      y: 0,
      particle: { type: 'path', d: 'M 0 -4 L 1 -1 L 4 0 L 1 1 L 0 4 L -1 1 L -4 0 L -1 -1 Z', fill: '#fff6d8' },
      colors: ['#fff6d8', '#9af8ff', '#ffd27a'],
      rate: 0,
      max: 72,
      life: [0.45, 0.8],
      speed: [70, 150],
      angle: [0, 360],
      drag: 2.5,
      spin: [-200, 200],
      scaleOverLife: [1.2, 0.2],
      opacityOverLife: [1, 0],
    },
    group(
      'pearl',
      [
        circle('pearlShadow', 1.5, 4, 17, { fill: '#00000055' }),
        circle('pearlBody', 0, 0, 17, {
          fill: radial(-3, -4, 21, [[0, '#ffffff'], [0.3, '#f7eef3'], [0.62, '#dccbe0'], [0.86, '#a993bd'], [1, '#7e6d99']], -6, -7),
        }),
        circle('pearlTint', 5, 6, 9, { fill: '#9af8ff2e' }),
        circle('pearlBlush', -4, 6, 8, { fill: '#ffc6d633' }),
        { id: 'pearlSpec', type: 'ellipse', cx: -6, cy: -7, rx: 5.5, ry: 3.6, rotation: -30, origin: [-6, -7], fill: '#ffffffee' },
        circle('pearlSpec2', 7, 7, 1.8, { fill: '#ffffffaa' }),
      ],
      { origin: [0, 0], opacity: 0, scaleX: 0.3, scaleY: 0.3 },
    ),
  ],
  clips: {
    award: {
      duration: 0.62,
      loop: 'once',
      tracks: {
        'pearl.scale': [k(0, 0.3), k(0.08, 0.18, 'inQuad'), k(0.3, 1.24, 'outQuad'), k(0.44, 0.93, 'inOutSine'), k(0.62, 1, 'outSine')],
        'pearl.opacity': [k(0, 0), k(0.1, 0), k(0.2, 1, 'outQuad')],
        'pearl.rotation': [k(0, -40), k(0.3, 8, 'outQuad'), k(0.62, 0, 'outSine')],
        'socketRim.scale': [k(0, 1), k(0.08, 0.94, 'inQuad'), k(0.3, 1.08, 'outQuad'), k(0.62, 1, 'outSine')],
        'sparkle.rate': [k(0, 0), k(0.24, 0, 'hold'), k(0.28, 90, 'linear'), k(0.4, 0, 'linear')],
        'ghost.opacity': [k(0, 1), k(0.2, 0, 'outQuad')],
      },
    },
    shine: {
      duration: 2.4,
      loop: 'loop',
      tracks: { 'pearl.scale': 1, 'pearl.opacity': 1, 'ghost.opacity': 0 },
      osc: {
        'pearlSpec.x': { wave: 'sine', amp: 1.4, freq: 0.42 },
        'pearlSpec.opacity': { wave: 'sine', amp: 0.12, freq: 0.84, bias: -0.1 },
        'pearl.y': { wave: 'sine', amp: 1.1, freq: 0.42, phase: 0.25 },
      },
    },
  },
  machine: {
    inputs: { on: { type: 'bool', default: false, note: 'this pearl has been awarded' } },
    layers: [
      {
        name: 'pearl',
        initial: 'empty',
        states: {
          empty: {},
          award: { clip: 'award', onEnter: [{ emit: 'pearl' }] },
          lit: { clip: 'shine' },
        },
        transitions: [
          { from: 'empty', to: 'award', when: 'on', duration: 0.04 },
          { from: 'award', to: 'lit', onDone: true, duration: 0.2 },
          { from: ['award', 'lit'], to: 'empty', when: '!on', duration: 0.3 },
        ],
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// backdrop
// ---------------------------------------------------------------------------
// A kelp frond: a tapering, gently S-curved ribbon with alternating blades and gas bladders.
// The upper half is its own group hanging from the lower one, so it can lag the sway.
function kelp(id, x, baseY, h, lean, color, phase) {
  const pt = (t) => [x + lean * t + Math.sin(t * Math.PI * 1.6 + phase * 6) * 9 * t, baseY - h * t];
  const width = (t) => 5.5 * (1 - t) + 1.2;
  const ribbon = (t0, t1, n) => {
    const left = [];
    const right = [];
    for (let j = 0; j <= n; j++) {
      const t = t0 + ((t1 - t0) * j) / n;
      const [px, py] = pt(t);
      left.push(`${r1(px - width(t))} ${r1(py)}`);
      right.unshift(`${r1(px + width(t))} ${r1(py)}`);
    }
    return `M ${left.join(' L ')} L ${right.join(' L ')} Z`;
  };
  const blade = (n, t, side, len) => {
    const [bx, by] = pt(t);
    const ang = rad(side > 0 ? -58 : -122);
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const nx = -uy;
    const ny = ux;
    const w = len * 0.2;
    const P = (a, b) => `${r1(bx + ux * a + nx * b)} ${r1(by + uy * a + ny * b)}`;
    return [
      pathN(`${id}Blade${n}`, `M ${P(0, 0)} C ${P(len * 0.3, w)}, ${P(len * 0.75, w * 0.9)}, ${P(len, 0)} C ${P(len * 0.75, -w * 0.9)}, ${P(len * 0.3, -w)}, ${P(0, 0)} Z`, { fill: color }),
      circle(`${id}Float${n}`, r1(bx + ux * 3), r1(by + uy * 3), 2.6, { fill: color }),
    ];
  };
  const blades = [
    [0.16, 1, 30],
    [0.3, -1, 34],
    [0.44, 1, 36],
    [0.58, -1, 34],
    [0.7, 1, 30],
    [0.82, -1, 24],
    [0.92, 1, 16],
  ];
  const [jx, jy] = pt(0.5);
  const lower = blades.filter(([t]) => t < 0.5).flatMap(([t, side, len], n) => blade(n, t, side, len));
  const upper = blades.filter(([t]) => t >= 0.5).flatMap(([t, side, len], n) => blade(n + 3, t, side, len));
  return group(
    id,
    [
      pathN(`${id}Lower`, ribbon(0, 0.52, 10), { fill: color }),
      ...lower,
      group(`${id}Top`, [pathN(`${id}Upper`, ribbon(0.5, 1, 10), { fill: color }), ...upper], { origin: [r1(jx), r1(jy)] }),
    ],
    { origin: [x, baseY] },
  );
}

// a branching sea fan, drawn as tapering strokes
function seaFan(id, x, y, s, color) {
  const branches = [
    `M ${x} ${y} C ${x - 2} ${y - 20 * s}, ${x - 14 * s} ${y - 34 * s}, ${x - 26 * s} ${y - 52 * s}`,
    `M ${x} ${y} C ${x + 2} ${y - 22 * s}, ${x + 4 * s} ${y - 40 * s}, ${x + 2 * s} ${y - 62 * s}`,
    `M ${x} ${y} C ${x + 6 * s} ${y - 18 * s}, ${x + 20 * s} ${y - 30 * s}, ${x + 30 * s} ${y - 46 * s}`,
    `M ${x - 12 * s} ${y - 28 * s} C ${x - 20 * s} ${y - 34 * s}, ${x - 30 * s} ${y - 34 * s}, ${x - 38 * s} ${y - 38 * s}`,
    `M ${x + 3 * s} ${y - 38 * s} C ${x - 6 * s} ${y - 46 * s}, ${x - 10 * s} ${y - 56 * s}, ${x - 12 * s} ${y - 64 * s}`,
    `M ${x + 14 * s} ${y - 26 * s} C ${x + 24 * s} ${y - 28 * s}, ${x + 34 * s} ${y - 26 * s}, ${x + 42 * s} ${y - 30 * s}`,
  ].map((d) => d.replace(/(\d+\.\d{3,})/g, (m) => String(r1(Number(m)))));
  return group(id, [
    pathN(`${id}Branches`, branches.join(' '), { fill: null, stroke: { color, width: 2.4 * s, cap: 'round' } }),
  ], { origin: [x, y] });
}

function fish(id, x, y, s, color) {
  const d = `M ${x - 9 * s} ${y} C ${x - 4 * s} ${y - 5 * s}, ${x + 5 * s} ${y - 5 * s}, ${x + 9 * s} ${y} C ${x + 5 * s} ${y + 5 * s}, ${x - 4 * s} ${y + 5 * s}, ${x - 9 * s} ${y} Z M ${x + 8 * s} ${y} L ${x + 15 * s} ${y - 5 * s} L ${x + 14 * s} ${y} L ${x + 15 * s} ${y + 5 * s} Z`;
  return pathN(id, d, { fill: color });
}

function backdrop() {
  const rays = [
    [380, -40, 70, 300, 0.17],
    [500, -40, 46, 360, 0.13],
    [600, -40, 90, 260, 0.15],
    [720, -40, 40, 330, 0.1],
    [250, -40, 50, 240, 0.1],
  ].map(([x, y, w, len, a], i) => {
    const spread = (x - 520) * 0.55;
    return pathN(
      `ray${i}`,
      `M ${x - w * 0.25} ${y} L ${x + w * 0.25} ${y} L ${x + spread + w} ${y + len} L ${x + spread - w} ${y + len} Z`,
      {
        fill: linear(0, y, 0, y + len, [[0, `#d8fbff${Math.round(a * 255).toString(16).padStart(2, '0')}`], [1, '#d8fbff00']]),
      },
    );
  });
  const school = [
    [0, 0, 1],
    [22, -10, 0.85],
    [30, 12, 0.9],
    [52, -2, 0.8],
    [8, 22, 0.75],
    [46, 24, 0.7],
    [66, 10, 0.65],
  ].map(([dx, dy, s], i) => fish(`fish${i}`, 620 + dx, 170 + dy, s, '#0d4656'));

  return group('backdrop', [
    rect('water', 0, 0, W, H, {
      fill: linear(0, 0, 0, H, [
        [0, '#2d8d96'],
        [0.3, '#16606f'],
        [0.68, '#0b3646'],
        [1, '#051922'],
      ]),
    }),
    { id: 'surfaceGlow', type: 'ellipse', cx: 520, cy: -30, rx: 560, ry: 170, fill: radial(520, -30, 560, [[0, '#e8ffff55'], [0.5, '#bff6ff1a'], [1, '#bff6ff00']]) },
    group('rays', rays, { origin: [520, -40] }),
    group('school', school, { origin: [660, 176] }),
    pathN('farRidge', 'M 0 372 C 70 350, 120 318, 190 330 C 260 342, 300 300, 380 306 C 450 312, 470 350, 560 344 C 640 338, 700 300, 790 296 C 860 292, 910 326, 960 318 L 960 540 L 0 540 Z', {
      fill: linear(0, 290, 0, 420, [[0, '#0f4a58'], [1, '#0a3442']]),
    }),
    pathN('pinnacles', 'M 300 330 L 318 252 L 326 246 L 338 268 L 352 330 Z M 520 344 L 534 300 L 542 296 L 556 344 Z', { fill: '#0e4453' }),
    kelp('kelpA', 180, 452, 200, 16, '#0f4c48', 0.1),
    kelp('kelpB', 790, 452, 240, -20, '#0f4c48', 0.4),
    kelp('kelpE', 470, 448, 150, 10, '#0f4c48', 0.7),
    pathN('midRidge', 'M 0 438 C 60 420, 110 398, 170 410 C 230 422, 260 446, 330 440 C 420 432, 470 452, 560 448 C 640 444, 690 412, 760 416 C 840 420, 900 440, 960 430 L 960 540 L 0 540 Z', {
      fill: linear(0, 400, 0, 540, [[0, '#0a3240'], [1, '#061b24']]),
    }),
    {
      id: 'ventBubbles',
      type: 'emitter',
      x: 566,
      y: 466,
      particle: { type: 'ellipse', cx: 0, cy: 0, rx: 3, ry: 3, fill: null, stroke: { color: '#c8f7ffaa', width: 1.1 } },
      rate: 3.2,
      max: 22,
      life: [3.2, 5.2],
      speed: [20, 40],
      angle: [262, 278],
      spawnX: [-6, 6],
      gravity: [0, -14],
      drag: 0.2,
      scaleOverLife: [0.6, 1.5],
      opacityOverLife: [0.9, 0],
    },
    seaFan('fanA', 360, 470, 1.1, '#0c3c44'),
    seaFan('fanB', 640, 478, 0.85, '#0c3c44'),
    kelp('kelpC', 300, 530, 280, 22, '#07282a', 0.6),
    kelp('kelpD', 690, 540, 250, -18, '#07282a', 0.85),
    pathN('floor', 'M 0 492 C 90 480, 170 500, 260 494 C 360 488, 420 476, 520 482 C 620 488, 700 506, 800 498 C 880 492, 930 482, 960 486 L 960 540 L 0 540 Z', {
      fill: linear(0, 476, 0, 540, [[0, '#123c44'], [0.4, '#0a252d'], [1, '#04121a']]),
    }),
    // vent chimney on the floor that the bubbles rise from
    pathN('vent', 'M 540 502 C 546 490, 552 486, 556 474 C 558 468, 562 466, 566 467 C 571 466, 575 469, 577 476 C 580 486, 588 492, 594 502 Z', { fill: linear(0, 466, 0, 502, [[0, '#14424a'], [1, '#081e25']]) }),
    {
      id: 'lanternGlow',
      type: 'ellipse',
      cx: CX,
      cy: CY,
      rx: 250,
      ry: 250,
      fill: radial(CX, CY, 250, [[0, '#fff0bf70'], [0.2, '#ffe2a046'], [0.55, '#ffd27a18'], [1, '#ffd27a00']]),
      opacity: 0,
    },
    group('sonarRings', [
      circle('sonarRing0', CX, CY, 100, { fill: null, stroke: { color: '#9af8ff', width: 2 }, opacity: 0, origin: [CX, CY] }),
      circle('sonarRing1', CX, CY, 100, { fill: null, stroke: { color: '#9af8ff', width: 1.2 }, opacity: 0, origin: [CX, CY] }),
    ]),
    {
      id: 'snow',
      type: 'emitter',
      x: CX,
      y: -6,
      particle: { type: 'ellipse', cx: 0, cy: 0, rx: 1.3, ry: 1.3, fill: '#d8fbff' },
      rate: 3.5,
      max: 45,
      life: [9, 12],
      speed: [10, 22],
      angle: [80, 100],
      spawnX: [-480, 480],
      gravity: [0, 1.5],
      scaleOverLife: [1, 0.6],
      opacityOverLife: [0.35, 0],
    },
    rect('vignette', 0, 0, W, H, { fill: radial(CX, CY - 20, 600, [[0, '#02090c00'], [0.62, '#02090c00'], [1, '#02090cb8']]) }),
  ]);
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
// vitals: oxygen and hull tubes, top left
const TUBE_X = 98;
const TUBE_W = 196;
const TUBE_H = 16;
const O2_Y = 52;
const HULL_Y = 88;

function tube(id, cy, fillStops) {
  const y = cy - TUBE_H / 2;
  const ticks = [0.25, 0.5, 0.75]
    .map((t) => `M ${r1(TUBE_X + TUBE_W * t)} ${y + 2} L ${r1(TUBE_X + TUBE_W * t)} ${y + TUBE_H - 2}`)
    .join(' ');
  return [
    rect(`${id}Bed`, TUBE_X - 2, y - 2, TUBE_W + 4, TUBE_H + 4, { radius: (TUBE_H + 4) / 2, fill: '#010608', stroke: { color: C.brassLo, width: 1.5 } }),
    rect(`${id}Trail`, TUBE_X, y, TUBE_W, TUBE_H, { radius: TUBE_H / 2, fill: C.trail }),
    rect(`${id}Fill`, TUBE_X, y, TUBE_W, TUBE_H, {
      radius: TUBE_H / 2,
      fill: linear(0, y, 0, y + TUBE_H, fillStops),
    }),
    pathN(`${id}Ticks`, ticks, { fill: null, stroke: { color: '#02090c88', width: 1.2 } }),
    rect(`${id}Gloss`, TUBE_X + 4, y + 2, TUBE_W - 8, 4, { radius: 2, fill: '#ffffff40' }),
  ];
}

function vitals() {
  return group('vitals', [
    ...plate('vitalsPlate', 22, 20, 340, 104),
    // oxygen
    group('o2Label', [
      circle('o2LabelRing', 58, O2_Y, 15, { fill: '#0c3541', stroke: { color: C.o2, width: 1.6 } }),
      text('o2LabelText', 'O2', 58, O2_Y + 4.5, 12.5, { align: 'center', fill: C.o2Hi, letterSpacing: 0.5 }),
    ], { origin: [58, O2_Y] }),
    ...tube('o2', O2_Y, [[0, C.o2Hi], [0.45, C.o2], [1, C.o2Lo]]),
    {
      id: 'o2Bubbles',
      type: 'emitter',
      x: TUBE_X + TUBE_W / 2,
      y: O2_Y + 7,
      clip: 'o2Fill',
      particle: { type: 'ellipse', cx: 0, cy: 0, rx: 1.6, ry: 1.6, fill: null, stroke: { color: '#e6fdffcc', width: 0.9 } },
      rate: 9,
      max: 20,
      life: [1.2, 2],
      speed: [6, 12],
      angle: [250, 290],
      spawnX: [-96, 96],
      gravity: [14, -4],
      scaleOverLife: [0.6, 1.2],
      opacityOverLife: [0.9, 0],
    },
    text('o2Read', '${prop("o2Fill.width") / 1.96:0}', 344, O2_Y + 6, 17, { align: 'right' }),
    rect('o2Flash', TUBE_X - 2, O2_Y - TUBE_H / 2 - 2, TUBE_W + 4, TUBE_H + 4, { radius: 10, fill: '#ff5a4a', opacity: 0 }),
    // hull
    group('hullLabel', [
      pathN('hullLabelShield', `M 58 ${HULL_Y - 14} L 71 ${HULL_Y - 9} C 71 ${HULL_Y + 2}, 66 ${HULL_Y + 10}, 58 ${HULL_Y + 15} C 50 ${HULL_Y + 10}, 45 ${HULL_Y + 2}, 45 ${HULL_Y - 9} Z`, {
        fill: '#3a1f0c',
        stroke: { color: C.hull, width: 1.6, join: 'round' },
      }),
      pathN('hullLabelRivets', `M 58 ${HULL_Y - 8} L 58 ${HULL_Y + 8} M 51 ${HULL_Y - 2} L 65 ${HULL_Y - 2}`, { fill: null, stroke: { color: C.hullHi, width: 1.6, cap: 'round' } }),
    ], { origin: [58, HULL_Y] }),
    ...tube('hull', HULL_Y, [[0, C.hullHi], [0.45, C.hull], [1, C.hullLo]]),
    text('hullRead', '${prop("hullFill.width") / 1.96:0}', 344, HULL_Y + 6, 17, { align: 'right' }),
    rect('hullFlash', TUBE_X - 2, HULL_Y - TUBE_H / 2 - 2, TUBE_W + 4, TUBE_H + 4, { radius: 10, fill: '#fff4e0', opacity: 0 }),
    // glass cracks that creep in as the hull fails
    pathN('crack', 'M 226 27 L 236 42 L 229 53 L 244 70 L 241 84 M 236 42 L 255 46 L 266 41 M 229 53 L 214 61 L 206 74 M 244 70 L 258 76', {
      fill: null,
      stroke: { color: '#f2feffee', width: 1.4, cap: 'round', join: 'round' },
      shadow: { color: '#9af8ff88', blur: 4 },
      opacity: 0,
    }),
  ], { origin: [190, 72] });
}

// ammo: magazine drum, bolt row, counter — top right
const AMMO_MAX = 8;
const DRUM = [714, 68];
function ammo() {
  const chambers = Array.from({ length: AMMO_MAX }, (_, i) => {
    const [x, y] = polar(DRUM[0], DRUM[1], 18, -90 + i * 45);
    return circle(`drumHole${i}`, x, y, 5, { fill: '#1a0f05', stroke: { color: C.brassLo, width: 1 } });
  });
  const bolts = Array.from({ length: AMMO_MAX }, (_, i) => ({
    id: `bolt${i + 1}`,
    type: 'instance',
    of: 'bolt',
    x: 768 + i * 18,
    y: 66,
    inputs: { loaded: `ammo >= ${i + 1}`, delay: r1(0.05 + i * 0.065) },
  }));
  return group('ammo', [
    ...plate('ammoPlate', 662, 20, 276, 96),
    group('drumWrap', [
      group('drum', [
        circle('drumDisc', DRUM[0], DRUM[1], 30, {
          fill: radial(DRUM[0] - 8, DRUM[1] - 10, 40, [[0, C.brassHi], [0.45, C.brass], [1, C.brassLo]]),
          stroke: { color: C.brassEdge, width: 1.6 },
        }),
        ...chambers,
        circle('drumHub', DRUM[0], DRUM[1], 6, { fill: C.brassLo, stroke: { color: C.brassHi, width: 1.2 } }),
        pathN('drumMark', `M ${DRUM[0]} ${DRUM[1] - 9} L ${DRUM[0]} ${DRUM[1] - 4}`, { fill: null, stroke: { color: C.brassHi, width: 2, cap: 'round' } }),
      ], { origin: DRUM }),
    ], { origin: DRUM }),
    group('boltRow', bolts, { origin: [831, 54] }),
    text('ammoCaption', 'HARPOON', 768, 98, 11, { letterSpacing: 2.2, fill: C.creamDim }),
    text('reloadCaption', 'RELOADING', 768, 98, 11, { letterSpacing: 2.2, fill: C.o2Hi, opacity: 0 }),
    text('emptyCaption', 'RELOAD!', 768, 98, 11, { letterSpacing: 2.2, fill: C.danger, opacity: 0 }),
    // the count reads the drum, not the input: it ticks up as the drum spins home on a reload
    group('ammoCount', [text('ammoText', `${'$'}{max(0, min(${AMMO_MAX}, ${AMMO_MAX} - prop("drum.rotation") / 45)):0}`, 918, 101, 26, { align: 'right' })], { origin: [906, 92] }),
  ], { origin: [800, 68] });
}

// tool dial, bottom left
const DIAL = [88, 452];
function toolDial() {
  const icons = TOOLS.map((_, i) => {
    const [x, y] = polar(DIAL[0], DIAL[1], 29, -90 + i * 90);
    // counter-rotate each icon around its own centre so it stays upright as the face turns
    return group(`dialIconSpin${i}`, [icon(i, `dialIcon${i}`, x, y, C.cream, 0.62)], { origin: [x, y] });
  });
  return group('tool', [
    ...plate('toolPlate', 22, 386, 268, 132, 26),
    circle('dialBezel', DIAL[0], DIAL[1], 50, { fill: brassV(DIAL[1] - 50, DIAL[1] + 50), stroke: { color: C.brassEdge, width: 1.6 } }),
    circle('dialGlass', DIAL[0], DIAL[1], 43, { fill: radial(DIAL[0], DIAL[1] - 10, 50, [[0, '#123f4c'], [1, '#03121a']]) }),
    group('dialFace', [circle('dialHub', DIAL[0], DIAL[1], 5, { fill: C.brassMid }), ...icons], { origin: DIAL }),
    pathN('dialNotch', `M ${DIAL[0] - 7} ${DIAL[1] - 52} L ${DIAL[0] + 7} ${DIAL[1] - 52} L ${DIAL[0]} ${DIAL[1] - 42} Z`, { fill: C.trail, stroke: { color: C.brassEdge, width: 1, join: 'round' } }),
    pathN('dialSel', `M ${DIAL[0] - 13} ${DIAL[1] - 41} A 14 14 0 0 1 ${DIAL[0] + 13} ${DIAL[1] - 41}`, { fill: null, stroke: { color: C.o2Hi, width: 2, cap: 'round' } }),
    pathN('dialGloss', `M ${DIAL[0] - 34} ${DIAL[1] - 8} A 36 36 0 0 1 ${DIAL[0] + 8} ${DIAL[1] - 35}`, { fill: null, stroke: { color: '#ffffff22', width: 3, cap: 'round' } }),
    text('toolCaption', 'TOOL', 152, 432, 10.5, { letterSpacing: 2.4, fill: C.creamDim }),
    // the names roll like an odometer inside this window (an invisible shape used only as a clip)
    rect('toolNameMask', 148, 436, 136, 30, { fill: '#ffffff', opacity: 0 }),
    group('toolNames', TOOLS.map((name, i) => text(`toolName${i}`, name, 152, 458, 21, { letterSpacing: 1, opacity: i === 0 ? 1 : 0 })), { origin: [152, 452], clip: 'toolNameMask' }),
    text('toolHint', 'HOLD + DRAG TO SWAP', 152, 482, 8.5, { letterSpacing: 0.9, fill: '#9af8ff99' }),
  ]);
}

// sonar scope, bottom right
const SCOPE = [872, 452];
function scope() {
  const blips = [
    [SCOPE[0] + 18, SCOPE[1] - 20, 0.1],
    [SCOPE[0] - 22, SCOPE[1] + 12, 0.55],
    [SCOPE[0] + 8, SCOPE[1] + 26, 0.75],
  ].map(([x, y], i) => circle(`blip${i}`, x, y, 2.6, { fill: C.o2Hi, opacity: 0.2 }));
  return group('scope', [
    ...plate('scopePlate', 670, 386, 268, 132, 26),
    text('depthCaption', 'DEPTH', 696, 432, 10.5, { letterSpacing: 2.4, fill: C.creamDim }),
    text('depthText', '212', 696, 462, 26),
    text('depthUnit', 'M', 748, 462, 12, { fill: C.creamDim, letterSpacing: 1 }),
    text('scopeCaption', 'SONAR', 696, 482, 9.5, { letterSpacing: 1.4, fill: '#9af8ff99' }),
    circle('scopeBezel', SCOPE[0], SCOPE[1], 50, { fill: brassV(SCOPE[1] - 50, SCOPE[1] + 50), stroke: { color: C.brassEdge, width: 1.6 } }),
    circle('scopeGlass', SCOPE[0], SCOPE[1], 43, { fill: radial(SCOPE[0], SCOPE[1], 44, [[0, '#0f4a52'], [1, '#02100f']]) }),
    pathN('scopeGrid', `M ${SCOPE[0] - 43} ${SCOPE[1]} L ${SCOPE[0] + 43} ${SCOPE[1]} M ${SCOPE[0]} ${SCOPE[1] - 43} L ${SCOPE[0]} ${SCOPE[1] + 43}`, { fill: null, stroke: { color: '#9af8ff2a', width: 1 } }),
    circle('scopeRing', SCOPE[0], SCOPE[1], 24, { fill: null, stroke: { color: '#9af8ff2a', width: 1 } }),
    group('sweep', [
      pathN('sweepWedge', `M ${SCOPE[0]} ${SCOPE[1]} L ${SCOPE[0]} ${SCOPE[1] - 42} A 42 42 0 0 1 ${polar(SCOPE[0], SCOPE[1], 42, -50).join(' ')} Z`, {
        fill: linear(SCOPE[0], SCOPE[1] - 42, SCOPE[0] + 30, SCOPE[1] - 30, [[0, '#9af8ff66'], [1, '#9af8ff00']]),
      }),
      pathN('sweepLine', `M ${SCOPE[0]} ${SCOPE[1]} L ${SCOPE[0]} ${SCOPE[1] - 42}`, { fill: null, stroke: { color: C.o2Hi, width: 1.6, cap: 'round' } }),
    ], { origin: SCOPE }),
    ...blips,
    circle('scopePing', SCOPE[0], SCOPE[1], 40, { fill: null, stroke: { color: C.o2Hi, width: 1.5 }, opacity: 0, origin: SCOPE }),
    pathN('scopeGloss', `M ${SCOPE[0] - 34} ${SCOPE[1] - 8} A 36 36 0 0 1 ${SCOPE[0] + 8} ${SCOPE[1] - 35}`, { fill: null, stroke: { color: '#ffffff1e', width: 3, cap: 'round' } }),
  ]);
}

// the low-oxygen warning chip, top centre
function warning() {
  return group('warn', [
    rect('warnBack', CX - 86, 24, 172, 34, { radius: 17, fill: '#3a0b08e6', stroke: { color: C.danger, width: 1.6 } }),
    pathN('warnIcon', `M ${CX - 64} 32 L ${CX - 54} 50 L ${CX - 74} 50 Z`, { fill: C.danger, stroke: { color: C.danger, width: 1.6, join: 'round' } }),
    pathN('warnBang', `M ${CX - 64} 38 L ${CX - 64} 44 M ${CX - 64} 47 L ${CX - 64} 47.5`, { fill: null, stroke: { color: '#3a0b08', width: 1.8, cap: 'round' } }),
    text('warnText', 'LOW OXYGEN', CX + 10, 46, 13, { align: 'center', letterSpacing: 2.2, fill: '#ffd8d2' }),
  ], { origin: [CX, 41], opacity: 0, scaleX: 0.8, scaleY: 0.8 });
}

// reticle and the harpoon shot, follows the pointer
function aim() {
  const ticks = [0, 90, 180, 270].map((a) => {
    const [x0, y0] = polar(CX, CY, 20, a);
    const [x1, y1] = polar(CX, CY, 29, a);
    return `M ${x0} ${y0} L ${x1} ${y1}`;
  });
  return group('aim', [
    {
      id: 'shotBubbles',
      type: 'emitter',
      x: CX,
      y: CY,
      particle: { type: 'ellipse', cx: 0, cy: 0, rx: 2.4, ry: 2.4, fill: null, stroke: { color: '#e6fdffcc', width: 1 } },
      rate: 0,
      max: 270,
      life: [0.6, 1.1],
      speed: [40, 120],
      angle: [0, 360],
      drag: 3,
      gravity: [0, -60],
      scaleOverLife: [0.5, 1.4],
      opacityOverLife: [0.9, 0],
    },
    group('shotBolt', [
      pathN('shotBoltShape', `M ${CX} ${CY - 30} L ${CX + 6} ${CY - 14} L ${CX + 2} ${CY - 14} L ${CX + 2} ${CY + 26} L ${CX - 2} ${CY + 26} L ${CX - 2} ${CY - 14} L ${CX - 6} ${CY - 14} Z`, {
        fill: linear(CX, CY - 30, CX, CY + 26, [[0, C.brassHi], [0.3, '#cfe0e5'], [1, '#6f878f']]),
      }),
    ], { origin: [CX, CY], opacity: 0, scaleX: 0.2, scaleY: 0.2 }),
    group('reticle', [
      circle('reticleRing', CX, CY, 16, { fill: null, stroke: { color: '#fff1cfcc', width: 1.8 } }),
      group('reticleTicks', [pathN('reticleTickPath', ticks.join(' '), { fill: null, stroke: { color: '#fff1cfcc', width: 2, cap: 'round' } })], { origin: [CX, CY] }),
      circle('reticleDot', CX, CY, 2.2, { fill: C.trail }),
    ], { origin: [CX, CY] }),
  ], { origin: [CX, CY] });
}

// the radial tool wheel, centre screen
function wheel() {
  const petals = TOOLS.map((_, i) => ({
    id: `petal${i}`,
    type: 'instance',
    of: 'petal',
    x: CX,
    y: CY,
    rotation: i * 90,
    inputs: { hot: `${WHEEL_OPEN} && ${SEC} == ${i}`, chosen: `round(tool) == ${i}` },
  }));
  const icons = TOOLS.map((_, i) => {
    const [x, y] = polar(CX, CY, 98, -90 + i * 90);
    return icon(i, `wheelIcon${i}`, x, y, C.cream, 1.15);
  });
  const names = TOOLS.map((name, i) => text(`hubName${i}`, name, CX, CY + 26, 11, { align: 'center', letterSpacing: 1.6, opacity: 0 }));
  return group('wheel', [
    circle('wheelShadow', CX, CY + 6, 150, { fill: radial(CX, CY + 6, 150, [[0.75, '#01080c88'], [1, '#01080c00']]) }),
    ...petals,
    ...icons,
    circle('hubRim', CX, CY, 50, { fill: brassV(CY - 50, CY + 50), stroke: { color: C.brassEdge, width: 1.6 } }),
    circle('hubGlass', CX, CY, 43, { fill: radial(CX, CY - 12, 50, [[0, '#14495a'], [1, '#04141b']]) }),
    circle('hubWell', CX, CY - 6, 15, { fill: null, stroke: { color: '#9af8ff33', width: 1.2 } }),
    circle('hubNub', CX, CY - 6, 6.5, { fill: C.o2Hi, shadow: { color: '#9af8ffaa', blur: 10 } }),
    ...names,
  ], { origin: [CX, CY], opacity: 0, scaleX: 0.72, scaleY: 0.72 });
}

// the "dive complete" plaque, hanging on two chains
function card() {
  const top = 150;
  const cw = 420;
  const ch = 236;
  const x = CX - cw / 2;
  const chain = (id, cx) => // chains hang between the vitals and ammo plates
    pathN(id, `M ${cx} -20 L ${cx} ${top + 6}`, { fill: null, stroke: { color: C.brassMid, width: 3, dash: [6, 3], cap: 'round' } });
  const pearls = [0, 1, 2].map((i) => ({
    id: `pearl${i + 1}`,
    type: 'instance',
    of: 'pearl',
    x: CX + (i - 1) * 78,
    y: top + 128,
    // pearl n lights from card stage rn onward, so the three award one after another
    inputs: { on: `pearls >= ${i + 1} && (${['r1', 'r2', 'r3'].slice(i).concat('hold').map((s) => `is('card', '${s}')`).join(' || ')})` },
  }));
  return group('card', [
    chain('chainL', CX - 104),
    chain('chainR', CX + 104),
    ...plate('cardPlate', x, top, cw, ch, 24),
    text('cardKickerL', 'REEF 3', CX - 12, top + 42, 10.5, { align: 'right', letterSpacing: 3, fill: '#9af8ffcc' }),
    circle('cardKickerDot', CX, top + 38, 2, { fill: C.brass }),
    text('cardKickerR', 'TIDEPOOL', CX + 14, top + 42, 10.5, { letterSpacing: 3, fill: '#9af8ffcc' }),
    group('cardTitle', [text('cardTitleText', 'DIVE COMPLETE', CX, top + 78, 30, { align: 'center', letterSpacing: 2.5 })], { origin: [CX, top + 68] }),
    pathN('cardRule', `M ${CX - 120} ${top + 92} L ${CX + 120} ${top + 92}`, { fill: null, stroke: { color: '#c9954266', width: 1 } }),
    ...pearls,
    text('cardCount', '${pearls:0} OF 3 PEARLS', CX, top + 190, 13, { align: 'center', letterSpacing: 1.8, fill: C.creamDim }),
    text('cardTap', 'TAP TO SURFACE', CX, top + 214, 9.5, { align: 'center', letterSpacing: 2.2, fill: '#9af8ffaa' }),
  ], { origin: [CX, -20], y: -470, opacity: 0 });
}

// ---------------------------------------------------------------------------
// clips
// ---------------------------------------------------------------------------
const clips = {
  sea: {
    duration: 4,
    loop: 'loop',
    note: 'always-on ambience: rays breathe, kelp sways (the top lags the base), fish loiter, sonar sweeps',
    osc: {
      'rays.rotation': { wave: 'sine', amp: 1.6, freq: 0.07 },
      // the shafts breathe gently: large soft areas, so small amplitudes (they also keep the GIF small)
      'ray0.opacity': { wave: 'sine', amp: 0.12, freq: 0.19, bias: -0.1 },
      'ray1.opacity': { wave: 'sine', amp: 0.14, freq: 0.13, phase: 0.4, bias: -0.1 },
      'ray2.opacity': { wave: 'sine', amp: 0.12, freq: 0.16, phase: 0.7, bias: -0.1 },
      'ray3.opacity': { wave: 'sine', amp: 0.14, freq: 0.11, phase: 0.2, bias: -0.1 },
      'ray4.opacity': { wave: 'sine', amp: 0.12, freq: 0.14, phase: 0.55, bias: -0.1 },
      'kelpA.rotation': { wave: 'sine', amp: 2.6, freq: 0.21 },
      'kelpATop.rotation': { wave: 'sine', amp: 5, freq: 0.21, phase: 0.85 },
      'kelpB.rotation': { wave: 'sine', amp: 2.2, freq: 0.18, phase: 0.3 },
      'kelpBTop.rotation': { wave: 'sine', amp: 4.6, freq: 0.18, phase: 0.15 },
      'kelpC.rotation': { wave: 'sine', amp: 2.4, freq: 0.16, phase: 0.6 },
      'kelpCTop.rotation': { wave: 'sine', amp: 5.5, freq: 0.16, phase: 0.45 },
      'kelpD.rotation': { wave: 'sine', amp: 2.8, freq: 0.23, phase: 0.85 },
      'kelpDTop.rotation': { wave: 'sine', amp: 5, freq: 0.23, phase: 0.7 },
      'kelpE.rotation': { wave: 'sine', amp: 2.4, freq: 0.2, phase: 0.45 },
      'kelpETop.rotation': { wave: 'sine', amp: 4.4, freq: 0.2, phase: 0.3 },
      'fanA.rotation': { wave: 'sine', amp: 1.2, freq: 0.17, phase: 0.2 },
      'fanB.rotation': { wave: 'sine', amp: 1.4, freq: 0.19, phase: 0.6 },
      'school.x': { wave: 'sine', amp: 26, freq: 0.05 },
      'school.y': { wave: 'sine', amp: 8, freq: 0.09, phase: 0.3 },
      'school.rotation': { wave: 'sine', amp: 2, freq: 0.09, phase: 0.55 },
      'fish1.y': { wave: 'sine', amp: 2, freq: 0.4 },
      'fish3.y': { wave: 'sine', amp: 2.4, freq: 0.33, phase: 0.5 },
      'fish5.y': { wave: 'sine', amp: 1.8, freq: 0.37, phase: 0.2 },
      'sweep.rotation': { wave: 'saw', amp: 180, freq: 0.32, phase: 0.5 },
      'blip0.opacity': { wave: 'sine', amp: 0.35, freq: 0.32, phase: 0.62, bias: 0.15 },
      'blip1.opacity': { wave: 'sine', amp: 0.35, freq: 0.32, phase: 0.1, bias: 0.15 },
      'blip2.opacity': { wave: 'sine', amp: 0.35, freq: 0.32, phase: 0.95, bias: 0.15 },
      'dialSel.opacity': { wave: 'sine', amp: 0.3, freq: 0.5, bias: -0.3 },
      'hubNub.opacity': { wave: 'sine', amp: 0.15, freq: 1.2, bias: -0.15 },
    },
  },
  lowPulse: {
    duration: 0.9,
    loop: 'loop',
    tracks: {
      'warn.opacity': 1,
      'warn.scale': [k(0, 1), k(0.12, 1.06, 'outQuad'), k(0.9, 1, 'inOutSine')],
      'lowVignette.opacity': [k(0, 0.35), k(0.14, 0.75, 'outQuad'), k(0.9, 0.35, 'inOutSine')],
      'o2Flash.opacity': [k(0, 0.08), k(0.14, 0.5, 'outQuad'), k(0.9, 0.08, 'inOutSine')],
      'o2Label.scale': [k(0, 1), k(0.12, 1.18, 'outQuad'), k(0.9, 1, 'inOutSine')],
      'o2Fill.fill.stops.0.color': '#ffb3a8',
      'o2Fill.fill.stops.1.color': '#ff6a55',
      'o2Fill.fill.stops.2.color': '#b52a22',
      'o2LabelText.fill': '#ffb3a8',
      'o2LabelRing.stroke.color': C.danger,
      'o2Bubbles.rate': 2,
    },
  },
  hit: {
    duration: 0.62,
    loop: 'once',
    tracks: {
      'hud.x': [k(0, 0), k(0.035, -10, 'outQuad'), k(0.09, 8, 'inOutSine'), k(0.15, -6, 'inOutSine'), k(0.22, 4, 'inOutSine'), k(0.31, -2, 'inOutSine'), k(0.42, 0, 'inOutSine')],
      'hud.y': [k(0, 0), k(0.035, 6, 'outQuad'), k(0.1, -5, 'inOutSine'), k(0.18, 3, 'inOutSine'), k(0.3, 0, 'inOutSine')],
      'hud.rotation': [k(0, 0), k(0.05, -0.8, 'outQuad'), k(0.16, 0.5), k(0.32, 0)],
      'hitFlash.opacity': [k(0, 0), k(0.05, 0.9, 'outQuad'), k(0.62, 0, 'outSine')],
      'hullFlash.opacity': [k(0, 0), k(0.05, 0.85, 'outQuad'), k(0.4, 0, 'outSine')],
      'hullLabel.scale': [k(0, 1), k(0.06, 1.25, 'outQuad'), k(0.3, 0.95), k(0.45, 1)],
      'hullLabel.rotation': [k(0, 0), k(0.06, -12, 'outQuad'), k(0.18, 8), k(0.3, -4), k(0.45, 0)],
    },
  },
  shot: {
    duration: 0.28,
    loop: 'once',
    tracks: {
      'reticle.scale': [k(0, 1), k(0.05, 1.3, 'outQuad'), k(0.28, 1, 'outSine')],
      'reticleRing.stroke.color': [k(0, '#fff1cfcc'), k(0.05, '#ffd27a', 'outQuad'), k(0.28, '#fff1cfcc')],
      // the bolt leaps out of the reticle toward the depth and shrinks away
      'shotBolt.opacity': [k(0, 0), k(0.06, 1, 'linear'), k(0.18, 0.7), k(0.28, 0, 'inQuad')],
      'shotBolt.scale': [k(0, 0.2), k(0.08, 1.2, 'linear'), k(0.28, 0.2, 'outQuad')],
      'shotBolt.y': [k(0, 0), k(0.08, 8, 'outQuad'), k(0.28, -10, 'outQuad')],
      'shotBubbles.rate': [k(0, 0), k(0.04, 240, 'linear'), k(0.12, 0, 'linear')],
      'ammoCount.scale': [k(0, 1), k(0.06, 1.2, 'outQuad'), k(0.28, 1, 'outBack')],
      'ammo.x': [k(0, 0), k(0.04, 3, 'outQuad'), k(0.28, 0, 'outSine')],
    },
  },
  dry: {
    duration: 0.5,
    loop: 'once',
    tracks: {
      'reticle.x': [k(0, 0), k(0.05, -5, 'outQuad'), k(0.12, 5), k(0.2, -3), k(0.3, 2), k(0.4, 0)],
      'ammoText.fill': [k(0, C.cream), k(0.05, C.danger, 'outQuad'), k(0.5, C.danger)],
      'ammoCount.x': [k(0, 0), k(0.05, -4, 'outQuad'), k(0.12, 4), k(0.2, -3), k(0.3, 2), k(0.4, 0)],
    },
  },
  unload: {
    duration: 0.3,
    loop: 'once',
    note: 'anticipation: the drum pulls back before it spins home',
    tracks: {
      'drumWrap.rotation': [k(0, 0), k(0.3, -34, 'outQuad')],
      'drumWrap.scale': [k(0, 1), k(0.3, 0.9, 'outQuad')],
      'ammoCaption.opacity': [k(0, 1), k(0.14, 0, 'outQuad')],
      'reloadCaption.opacity': [k(0, 0), k(0.14, 0), k(0.3, 1, 'outQuad')],
    },
  },
  refill: {
    duration: 0.9,
    loop: 'once',
    tracks: {
      'drumWrap.rotation': [k(0, -34), k(0.5, 10, 'outQuad'), k(0.9, 0, 'inOutSine')],
      'drumWrap.scale': [k(0, 0.9), k(0.18, 1.1, 'outQuad'), k(0.5, 1, 'inOutSine')],
      'ammoCaption.opacity': [k(0, 0), k(0.7, 0), k(0.9, 1, 'outQuad')],
      'reloadCaption.opacity': [k(0, 1), k(0.6, 1), k(0.8, 0, 'inQuad')],
      'ammoCount.scale': [k(0, 1), k(0.55, 1), k(0.64, 1.28, 'outQuad'), k(0.9, 1, 'outBack')],
    },
  },
  wheelIn: {
    duration: 0.42,
    loop: 'once',
    tracks: {
      'wheel.opacity': [k(0, 0), k(0.12, 1, 'outQuad')],
      'wheel.scale': [k(0, 0.72), k(0.2, 1.06, 'outQuad'), k(0.42, 1, 'inOutSine')],
      'wheel.rotation': [k(0, -14), k(0.24, 3, 'outQuad'), k(0.42, 0, 'inOutSine')],
      'wheelDim.opacity': [k(0, 0), k(0.25, 0.55, 'outQuad')],
      'aim.opacity': [k(0, 1), k(0.15, 0.15, 'outQuad')],
    },
  },
  wheelArm: {
    duration: 0.22,
    loop: 'once',
    note: 'press anticipation: the reticle tightens before the wheel opens',
    tracks: { 'reticle.scale': [k(0, 1), k(0.12, 0.8, 'outQuad'), k(0.22, 0.84, 'inOutSine')] },
  },
  sonarPing: {
    duration: 2.2,
    loop: 'loop',
    tracks: {
      'sonarRing0.scale': [k(0, 0.2), k(1.8, 5.2, 'outQuad'), k(2.2, 0.2, 'inOutSine')],
      'sonarRing0.opacity': [k(0, 0), k(0.08, 0.55, 'outQuad'), k(1.6, 0, 'inQuad'), k(2.2, 0)],
      'sonarRing1.scale': [k(0, 0.2), k(0.25, 0.2), k(2.05, 5.2, 'outQuad'), k(2.2, 0.2, 'inOutSine')],
      'sonarRing1.opacity': [k(0, 0), k(0.25, 0), k(0.33, 0.35, 'outQuad'), k(1.85, 0, 'inQuad'), k(2.2, 0)],
      'scopePing.scale': [k(0, 0.1), k(1.2, 1, 'outQuad'), k(2.2, 0.1, 'inOutSine')],
      'scopePing.opacity': [k(0, 0), k(0.08, 0.9, 'outQuad'), k(1.2, 0, 'inQuad'), k(2.2, 0)],
    },
  },
  cardDrop: {
    duration: 1.0,
    loop: 'once',
    note: 'peek, pull back, drop, swing to rest on its chains',
    tracks: {
      'card.y': [k(0, -470), k(0.18, -350, 'outQuad'), k(0.32, -378, 'inOutSine'), k(0.58, 14, 'inQuad'), k(0.74, -7, 'outSine'), k(0.88, 2, 'inOutSine'), k(1.0, 0, 'inOutSine')],
      'card.opacity': [k(0, 0), k(0.12, 1, 'outQuad')],
      'card.rotation': [k(0, 0), k(0.3, 1.5), k(0.58, -3.5, 'inQuad'), k(0.74, 2.6, 'outSine'), k(0.88, -1.2), k(1.0, 0)],
      'cardTitle.scale': [k(0, 0.8), k(0.58, 0.8), k(0.72, 1.1, 'outQuad'), k(0.86, 0.97), k(1.0, 1)],
      'cardDim.opacity': [k(0, 0), k(0.5, 0.55, 'outQuad')],
      'aim.opacity': [k(0, 1), k(0.3, 0, 'outQuad')],
    },
  },
  cardIdle: {
    duration: 3,
    loop: 'loop',
    tracks: { 'card.y': 0, 'card.opacity': 1, 'cardDim.opacity': 0.55, 'aim.opacity': 0 },
    oscEnvelope: { in: 0.6 },
    osc: {
      'card.rotation': { wave: 'sine', amp: 0.7, freq: 0.33 },
      'cardTap.opacity': { wave: 'sine', amp: 0.35, freq: 0.7, bias: -0.35 },
    },
  },
  cardLeave: {
    duration: 0.55,
    loop: 'once',
    tracks: {
      'card.y': [k(0, 0), k(0.14, 16, 'outQuad'), k(0.55, -470, 'inQuad')],
      'card.rotation': [k(0, 0), k(0.14, 1.5), k(0.55, -2, 'inQuad')],
      'card.opacity': [k(0, 1), k(0.4, 1), k(0.55, 0, 'inQuad')],
      'cardDim.opacity': [k(0, 0.55), k(0.55, 0, 'inOutSine')],
      'aim.opacity': [k(0, 0), k(0.55, 1, 'inQuad')],
    },
  },
};

// ---------------------------------------------------------------------------
// machine
// ---------------------------------------------------------------------------
const cardShown = ['r1', 'r2', 'r3', 'hold'].map((s) => `is('card', '${s}')`).join(' || ');

const machine = {
  inputs: {
    oxygen: { type: 'number', default: 82, min: 0, max: 100, note: 'percent; below 25 the HUD pulses red until it is back above 30' },
    hull: { type: 'number', default: 100, min: 0, max: 100, note: 'percent; drops leave a red trail; cracks creep into the glass below 35' },
    ammo: { type: 'number', default: 8, min: 0, max: 8, note: 'harpoon bolts loaded; firing spends one, reload refills to 8' },
    tool: { type: 'number', default: 0, min: 0, max: 3, note: '0 harpoon, 1 lantern, 2 sonar, 3 claw; also set by the tool wheel' },
    fire: { type: 'bool', default: false, note: 'trigger held: fires a bolt about every 0.3 s while ammo lasts' },
    pearls: { type: 'number', default: 3, min: 0, max: 3, note: 'pearls awarded on the dive-complete card' },
    hit: { type: 'trigger', note: 'damage taken: flash, shake' },
    reload: { type: 'trigger', note: 'reload the harpoon magazine to 8' },
    complete: { type: 'trigger', note: 'show the dive-complete card' },
    dismiss: { type: 'trigger', note: 'hide the dive-complete card (a tap on it does the same)' },
    px: { type: 'number', default: 480, note: 'internal: where the current press started' },
    py: { type: 'number', default: 270, note: 'internal: where the current press started' },
    pressFree: { type: 'bool', default: true, note: 'internal: the current press began with no card up, so it may open the wheel' },
  },
  layers: [
    { name: 'sea', initial: 'drift', states: { drift: { clip: 'sea' } } },
    {
      name: 'oxygen',
      initial: 'ok',
      states: { ok: {}, low: { clip: 'lowPulse', onEnter: [{ emit: 'lowOxygen' }] } },
      transitions: [
        { from: 'ok', to: 'low', when: 'oxygen < 25', duration: 0.35 },
        { from: 'low', to: 'ok', when: 'oxygen > 30', duration: 0.5 },
      ],
    },
    {
      name: 'damage',
      initial: 'calm',
      states: { calm: {}, hitA: { clip: 'hit' }, hitB: { clip: 'hit' } },
      transitions: [
        { from: ['calm', 'hitB'], to: 'hitA', when: 'hit', duration: 0.05 },
        { from: 'hitA', to: 'hitB', when: 'hit', duration: 0.05 },
        { from: ['hitA', 'hitB'], to: 'calm', onDone: true, duration: 0.12 },
      ],
    },
    {
      name: 'mag',
      initial: 'ready',
      states: {
        ready: {},
        unload: { clip: 'unload' },
        refill: { clip: 'refill', onEnter: [{ set: { ammo: AMMO_MAX } }], onExit: [{ emit: 'reloaded' }] },
      },
      transitions: [
        { from: 'ready', to: 'unload', when: 'reload', duration: 0.06 },
        { from: 'unload', to: 'refill', onDone: true, duration: 0.04 },
        { from: 'refill', to: 'ready', onDone: true, duration: 0.15 },
      ],
    },
    {
      name: 'gun',
      initial: 'idle',
      states: {
        idle: {},
        shot: { clip: 'shot', onEnter: [{ set: { ammo: 'max(ammo - 1, 0)' } }, { emit: 'shot' }] },
        dry: { clip: 'dry', onEnter: [{ emit: 'dry' }] },
      },
      transitions: [
        { from: 'idle', to: 'shot', when: `fire && ammo >= 1 && is('mag', 'ready') && is('wheel', 'closed')`, duration: 0.03 },
        { from: 'idle', to: 'dry', when: `fire && ammo < 1 && is('mag', 'ready')`, duration: 0.04 },
        { from: 'shot', to: 'idle', onDone: true, duration: 0.06 },
        { from: 'dry', to: 'idle', onDone: true, when: '!fire || ammo >= 1', duration: 0.2 },
      ],
    },
    {
      name: 'wheel',
      initial: 'closed',
      states: { closed: {}, armed: { clip: 'wheelArm' }, open: { clip: 'wheelIn', onEnter: [{ emit: 'wheelOpen' }] } },
      transitions: [
        { from: 'closed', to: 'armed', when: `pointer.down && pressFree && is('card', 'hidden')`, duration: 0.06 },
        { from: 'armed', to: 'closed', when: '!pointer.down', duration: 0.18 },
        // state.time > 0: px/py written by the press are only readable from the next step
        { from: 'armed', to: 'open', when: 'state.time > 0 && (dist(px, py, pointer.x, pointer.y) > 12 || state.time > 0.22)', duration: 0.08 },
        { from: 'open', to: 'closed', when: '!pointer.down', duration: 0.26, ease: 'inQuad' },
      ],
    },
    {
      name: 'sonar',
      initial: 'off',
      states: { off: {}, on: { clip: 'sonarPing' } },
      transitions: [
        { from: 'off', to: 'on', when: 'round(tool) == 2', duration: 0.3 },
        { from: 'on', to: 'off', when: 'round(tool) != 2', duration: 0.4 },
      ],
    },
    {
      name: 'card',
      initial: 'hidden',
      states: {
        hidden: {},
        drop: { clip: 'cardDrop', onEnter: [{ emit: 'diveComplete' }] },
        r1: { clip: 'cardIdle' },
        r2: { clip: 'cardIdle' },
        r3: { clip: 'cardIdle' },
        hold: { clip: 'cardIdle' },
        leave: { clip: 'cardLeave', onEnter: [{ emit: 'surface' }] },
      },
      transitions: [
        { from: 'hidden', to: 'drop', when: 'complete', duration: 0.05 },
        { from: 'drop', to: 'r1', onDone: true, duration: 0.1 },
        { from: 'r1', to: 'r2', after: 0.36, duration: 0.1 },
        { from: 'r2', to: 'r3', after: 0.36, duration: 0.1 },
        { from: 'r3', to: 'hold', after: 0.5, duration: 0.1 },
        { from: ['r1', 'r2', 'r3', 'hold'], to: 'leave', when: 'dismiss', duration: 0.08 },
        { from: 'leave', to: 'hidden', onDone: true, duration: 0.1 },
      ],
    },
  ],
  listeners: [
    // remember where every press starts, and whether it started with the card down: a press that
    // dismisses the card must not open the wheel when the card finishes leaving under the finger.
    // pass so the card listener below still hears it
    { on: 'pointerdown', pass: true, do: [{ set: { px: 'pointer.x', py: 'pointer.y', pressFree: "is('card', 'hidden')" } }] },
    { on: 'pointerdown', when: cardShown, do: [{ fire: 'dismiss' }] },
    // release inside the artboard commits the hovered tool; a short drag, a cancel or a release
    // outside the artboard keeps the current one
    { on: 'pointerup', when: `${WHEEL_OPEN} && ${SEC} >= 0`, do: [{ set: { tool: SEC } }, { emit: 'tool' }] },
  ],
};

// ---------------------------------------------------------------------------
// bindings
// ---------------------------------------------------------------------------
// while a press drags the wheel the aim holds at the press point
const aimX = `pointer.present ? clamp(pointer.down ? px : pointer.x, 60, ${W - 60}) - ${CX} : 0`;
const aimY = `pointer.present ? clamp(pointer.down ? py : pointer.y, 80, ${H - 140}) - ${CY} : 0`;
const bindings = [
  // vitals: the fill follows fast, the trail behind it slowly, so a drop leaves a red wake
  { target: 'o2Fill.width', expr: `max(${TUBE_W} * oxygen / 100, 0)`, mode: 'set', spring: { stiffness: 260, damping: 26 } },
  { target: 'o2Fill.cx', expr: `${TUBE_X} + prop('o2Fill.width') / 2`, mode: 'set' },
  { target: 'o2Trail.width', expr: `max(${TUBE_W} * oxygen / 100, prop('o2Fill.width'))`, mode: 'set', spring: { smooth: 0.5 } },
  { target: 'o2Trail.cx', expr: `${TUBE_X} + prop('o2Trail.width') / 2`, mode: 'set' },
  { target: 'hullFill.width', expr: `max(${TUBE_W} * hull / 100, 0)`, mode: 'set', spring: { stiffness: 260, damping: 26 } },
  { target: 'hullFill.cx', expr: `${TUBE_X} + prop('hullFill.width') / 2`, mode: 'set' },
  { target: 'hullTrail.width', expr: `max(${TUBE_W} * hull / 100, prop('hullFill.width'))`, mode: 'set', spring: { smooth: 0.55 } },
  { target: 'hullTrail.cx', expr: `${TUBE_X} + prop('hullTrail.width') / 2`, mode: 'set' },
  { target: 'crack.opacity', expr: 'map(hull, 35, 10, 0, 1)', mode: 'set', spring: { smooth: 0.25 } },
  // ammo: the drum turns one chamber per bolt, overshooting like a ratchet; the count kicks
  { target: 'drum.rotation', expr: `(${AMMO_MAX} - ammo) * 45`, mode: 'add', spring: { stiffness: 200, damping: 13 } },
  { target: 'emptyCaption.opacity', expr: `ammo < 1 && is('mag', 'ready') ? 0.65 + 0.35 * sin(time * 9) : 0`, mode: 'set', spring: { smooth: 0.05 } },
  { target: 'ammoCaption.opacity', expr: `ammo < 1 && is('mag', 'ready') ? 0 : 1`, mode: 'mul', spring: { smooth: 0.06 } },
  // tool dial: the face turns the equipped tool under the notch, with a ratchet overshoot;
  // each icon counter-rotates so it stays upright
  { target: 'dialFace.rotation', expr: '-tool * 90', mode: 'set', spring: { stiffness: 160, damping: 11 } },
  ...TOOLS.map((_, i) => ({ target: `dialIconSpin${i}.rotation`, expr: "-prop('dialFace.rotation')", mode: 'set' })),
  ...TOOLS.map((_, i) => ({ target: `toolName${i}.opacity`, expr: `round(tool) == ${i} ? 1 : 0`, mode: 'set', spring: { smooth: 0.08 } })),
  // names roll: a higher tool rolls up from below, a lower one drops in from above, with a small overshoot
  ...TOOLS.map((_, i) => ({ target: `toolName${i}.y`, expr: `round(tool) == ${i} ? 0 : (${i} < tool ? -28 : 28)`, mode: 'set', spring: { stiffness: 260, damping: 19 } })),
  { target: 'toolHint.opacity', expr: `${WHEEL_OPEN} ? 0.3 : 1`, mode: 'mul', spring: { smooth: 0.1 } },
  // the wheel: a hovered petal's icon pops and leans out; the hub names it and the nub shows the drag
  ...TOOLS.map((_, i) => ({
    target: `wheelIcon${i}.scale`,
    expr: `${WHEEL_OPEN} && ${SEC} == ${i} ? 1.3 : (round(tool) == ${i} ? 1.08 : 1)`,
    mode: 'set',
    spring: { stiffness: 320, damping: 16 },
  })),
  ...TOOLS.map((_, i) => {
    const [dx, dy] = polar(0, 0, 9, -90 + i * 90);
    return [
      { target: `wheelIcon${i}.x`, expr: `${WHEEL_OPEN} && ${SEC} == ${i} ? ${dx} : 0`, mode: 'set', spring: { stiffness: 320, damping: 18 } },
      { target: `wheelIcon${i}.y`, expr: `${WHEEL_OPEN} && ${SEC} == ${i} ? ${dy} : 0`, mode: 'set', spring: { stiffness: 320, damping: 18 } },
    ];
  }).flat(),
  ...TOOLS.map((_, i) => ({
    target: `hubName${i}.opacity`,
    expr: `(${SEC} == ${i}) || (${SEC} < 0 && round(tool) == ${i}) ? 1 : 0`,
    mode: 'set',
    spring: { smooth: 0.06 },
  })),
  { target: 'hubNub.x', expr: `pointer.down ? (pointer.x - px) * min(1, 11 / ${DRAG_LEN}) : 0`, mode: 'add', spring: { smooth: 0.05 } },
  { target: 'hubNub.y', expr: `pointer.down ? (pointer.y - py) * min(1, 11 / ${DRAG_LEN}) : 0`, mode: 'add', spring: { smooth: 0.05 } },
  // aim follows the pointer; it holds still while a press drags the wheel
  { target: 'aim.x', expr: aimX, mode: 'set', spring: { smooth: 0.1 } },
  { target: 'aim.y', expr: aimY, mode: 'set', spring: { smooth: 0.1 } },
  { target: 'reticleTicks.rotation', expr: 'round(tool) == 3 ? 45 : 0', mode: 'add', spring: { stiffness: 200, damping: 14 } },
  { target: 'reticleTicks.scale', expr: 'round(tool) == 3 ? 0.78 : 1', mode: 'mul', spring: { stiffness: 200, damping: 14 } },
  // lantern: a warm pool of light that trails the aim
  { target: 'lanternGlow.opacity', expr: 'round(tool) == 1 ? 1 : 0', mode: 'set', spring: { smooth: 0.18 } },
  // translate (not cx/cy) so the gradient, which lives in local space, travels with the disc
  { target: 'lanternGlow.x', expr: "prop('aim.x')", mode: 'set', spring: { smooth: 0.16 } },
  { target: 'lanternGlow.y', expr: "prop('aim.y')", mode: 'set', spring: { smooth: 0.16 } },
];

// ---------------------------------------------------------------------------
// document
// ---------------------------------------------------------------------------
const doc = {
  wisp: '0.1',
  name: 'tidepool',
  description:
    'Tidepool: the brass-and-glass HUD of a fictional deep-sea diving arcade game, over an animated reef backdrop (960x540). ' +
    'Host inputs: `oxygen` and `hull` (0..100, percent; drops leave a lagging red trail, oxygen below 25 pulses red until above 30, hull below 35 cracks the glass), ' +
    '`ammo` (0..8 harpoon bolts), `fire` (bool: while true a bolt fires about every 0.3 s and spends one; empty dry-fires), ' +
    '`tool` (0 harpoon, 1 lantern, 2 sonar, 3 claw), `pearls` (0..3, awarded on the card). ' +
    'Triggers: `hit` (flash and shake), `reload` (the drum pulls back, spins home and refills `ammo` to 8), `complete` (the dive-complete card drops in and awards the pearls one by one), `dismiss` (or tap the card) to raise it. ' +
    'Pointer: the reticle follows the pointer; press anywhere and drag to open the tool wheel, the drag direction picks a tool (up harpoon, right lantern, down sonar, left claw), release to equip it. ' +
    'A drag under 26 px, a cancelled press or a release outside the artboard keeps the current tool. ' +
    'Events: `shot`, `dry`, `reloaded`, `tool`, `wheelOpen`, `lowOxygen`, `diveComplete`, `surface`, and `pearl` from each pearl instance (`pearl1`..`pearl3`). ' +
    'Components: `petal` (wheel quarter), `bolt` (magazine chamber), `pearl` (award socket).',
  artboard: { width: W, height: H, background: '#051922' },
  fonts: { ui: { data: '' } },
  components: { petal: petalComponent, bolt: boltComponent, pearl: pearlComponent },
  nodes: [
    backdrop(),
    aim(),
    group('hud', [vitals(), ammo(), toolDial(), scope(), warning()], { origin: [CX, CY] }),
    rect('lowVignette', 0, 0, W, H, { fill: radial(CX, CY, 560, [[0.5, '#ff2a1f00'], [1, '#ff2a1f99']]), opacity: 0 }),
    rect('hitFlash', 0, 0, W, H, { fill: radial(CX, CY, 560, [[0.5, '#ff3a2a00'], [0.82, '#ff3a2a40'], [1, '#ff6a4ad0']]), opacity: 0 }),
    rect('wheelDim', 0, 0, W, H, { fill: '#020b10', opacity: 0 }),
    wheel(),
    rect('cardDim', 0, 0, W, H, { fill: '#020b10', opacity: 0 }),
    card(),
  ],
  clips,
  machine,
  bindings,
};

fs.writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n');
execFileSync(process.execPath, [WISP, 'font', 'embed', OUT, '--name', 'ui', '--file', FONT_FILE, '--from-doc'], { cwd: ROOT, stdio: 'inherit' });
console.log(`wrote ${path.relative(ROOT, OUT)}`);
