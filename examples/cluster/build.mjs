// Builds cluster.wisp.json — "Sparrow", the instrument cluster of a fictional electric cargo scooter.
// Run: node examples/cluster/build.mjs   (writes the document, then embeds the font with the CLI)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const OUT = path.join(here, 'cluster.wisp.json');

// ---------------------------------------------------------------------------
// Theme. Every themed colour is written as "@role"; a post-pass swaps in the day colour and records the
// night colour in the `night` pose, so the night layer is the single owner of every paper/ink colour.
// ---------------------------------------------------------------------------
const ROLES = {
  paper: ['#ECE3D1', '#161311'],
  face: ['#F6F0E4', '#201C19'],
  ink: ['#2A241F', '#F0E6D4'],
  muted: ['#8A7D6E', '#8F8477'],
  faint: ['#DCD0BC', '#36302A'],
  hair: ['#C4B59D', '#4C433A'],
  coral: ['#EC6A45', '#FF7B54'],
  onInk: ['#F6F0E4', '#1A1715'], // text sitting on an ink pill
};
const r = (role) => `@${role}`;

function themePass(nodes, pose) {
  const fix = (n, key, poseKey) => {
    const v = key.split('.').reduce((o, k) => o?.[k], n);
    if (typeof v !== 'string' || !v.startsWith('@')) return;
    const [day, night] = ROLES[v.slice(1)];
    const parts = key.split('.');
    let o = n;
    for (const k of parts.slice(0, -1)) o = o[k];
    o[parts.at(-1)] = day;
    if (pose && n.id) pose[`${n.id}.${poseKey}`] = night;
  };
  for (const n of nodes) {
    fix(n, 'fill', 'fill');
    fix(n, 'stroke.color', 'stroke.color');
    if (n.fill && typeof n.fill === 'object' && n.fill.stops) {
      n.fill.stops.forEach((s, i) => {
        if (typeof s.color === 'string' && s.color.startsWith('@')) {
          const [day, night] = ROLES[s.color.slice(1)];
          s.color = day;
          if (pose) pose[`${n.id}.fill.stops.${i}.color`] = night;
        }
      });
    }
    if (n.particle) themePass([n.particle], null);
    if (n.children) themePass(n.children, pose);
  }
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------
const f = (v) => +v.toFixed(2);
const C = [480, 262]; // dial centre
const pt = (c, rad, deg) => [f(c[0] + rad * Math.sin((deg * Math.PI) / 180)), f(c[1] - rad * Math.cos((deg * Math.PI) / 180))];
const arc = (c, rad, a0, a1) => {
  const p0 = pt(c, rad, a0);
  const p1 = pt(c, rad, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M ${p0[0]} ${p0[1]} A ${rad} ${rad} 0 ${large} ${sweep} ${p1[0]} ${p1[1]}`;
};
const MAX = 60; // km/h at full scale
const ang = (kmh) => -120 + (240 * kmh) / MAX;
const radial = (c, r0, r1, deg) => {
  const a = pt(c, r0, deg);
  const b = pt(c, r1, deg);
  return `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`;
};

const text = (id, s, x, y, size, fill, extra = {}) => ({ id, type: 'text', text: s, font: 'ui', size, at: [x, y], align: 'center', fill, ...extra });

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

// Mode chip: label from a string input; colour from `active` × `night`; squish on press.
function chipComponent() {
  const W = 74;
  const H = 28;
  const looks = {
    offDay: { 'chipOutline.opacity': 1, 'chipLabel.fill': ROLES.muted[0], 'chipOutline.stroke.color': ROLES.hair[0] },
    onDay: { 'chipOutline.opacity': 0, 'chipLabel.fill': ROLES.onInk[0], 'chipOutline.stroke.color': ROLES.hair[0] },
    offNight: { 'chipOutline.opacity': 1, 'chipLabel.fill': ROLES.muted[1], 'chipOutline.stroke.color': ROLES.hair[1] },
    onNight: { 'chipOutline.opacity': 0, 'chipLabel.fill': ROLES.onInk[1], 'chipOutline.stroke.color': ROLES.hair[1] },
  };
  const cond = { offDay: '!active && !night', onDay: 'active && !night', offNight: '!active && night', onNight: 'active && night' };
  return {
    nodes: [
      {
        id: 'chipBody',
        type: 'group',
        origin: [0, 0],
        children: [
          { id: 'chipHit', type: 'rect', cx: 0, cy: 0, width: W + 6, height: H + 8, radius: 16, fill: ROLES.paper[0], opacity: 0.01 },
          { id: 'chipOutline', type: 'rect', cx: 0, cy: 0, width: W, height: H, radius: H / 2, fill: null, stroke: { color: ROLES.hair[0], width: 1.25 } },
          { id: 'chipLabel', type: 'text', text: '${label}', font: 'ui', size: 12, at: [0, 4.4], align: 'center', letterSpacing: 2.2, fill: ROLES.muted[0] },
        ],
      },
    ],
    poses: looks,
    clips: {
      pop: {
        duration: 0.42,
        loop: 'once',
        tracks: {
          'chipBody.scaleX': [{ t: 0, v: 1 }, { t: 0.08, v: 0.9, ease: 'outQuad' }, { t: 0.24, v: 1.06, ease: 'outQuad' }, { t: 0.42, v: 1, ease: 'inOutSine' }],
          'chipBody.scaleY': [{ t: 0, v: 1 }, { t: 0.08, v: 0.86, ease: 'outQuad' }, { t: 0.24, v: 1.05, ease: 'outQuad' }, { t: 0.42, v: 1, ease: 'inOutSine' }],
        },
      },
    },
    machine: {
      inputs: {
        active: { type: 'bool', default: false, note: 'this chip is the current mode' },
        night: { type: 'bool', default: false },
        label: { type: 'string', default: 'MODE', maxLength: 8 },
        tap: { type: 'trigger' },
      },
      layers: [
        {
          name: 'look',
          initial: 'offDay',
          states: Object.fromEntries(Object.keys(looks).map((k) => [k, { pose: k }])),
          transitions: Object.keys(looks).map((k) => ({ from: '*', to: k, when: cond[k], duration: 0.18 })),
        },
        {
          name: 'press',
          initial: 'rest',
          states: { rest: {}, pop: { clip: 'pop' } },
          transitions: [
            { from: 'rest', to: 'pop', when: 'tap', duration: 0.05 },
            { from: 'pop', to: 'rest', onDone: true, duration: 0.1 },
          ],
        },
      ],
      listeners: [{ on: 'click', target: 'chipBody', pass: true, do: [{ fire: 'tap' }] }],
    },
  };
}

// Turn signal: outline arrow; a coral arrow that ticks while `on`.
function signalComponent() {
  const d = 'M -11 -5 L 0 -5 L 0 -11.5 L 12 0 L 0 11.5 L 0 5 L -11 5 Z';
  return {
    nodes: [
      {
        id: 'arrow',
        type: 'group',
        origin: [0, 0],
        children: [
          { id: 'arrowOff', type: 'path', d, fill: null, stroke: { color: ROLES.hair[0], width: 1.5, join: 'round' } },
          { id: 'arrowLit', type: 'path', d, fill: ROLES.coral[0], stroke: { color: ROLES.coral[0], width: 1.5, join: 'round' }, opacity: 0, shadow: { color: '#EC6A4599', blur: 10 } },
        ],
      },
    ],
    clips: {
      tick: {
        duration: 0.72,
        loop: 'loop',
        note: 'about 83 ticks a minute: light fast, hold, fade slower, dark',
        tracks: {
          'arrowLit.opacity': [{ t: 0, v: 0 }, { t: 0.07, v: 1, ease: 'outQuad' }, { t: 0.36, v: 1 }, { t: 0.5, v: 0, ease: 'inQuad' }, { t: 0.72, v: 0 }],
          'arrow.scale': [{ t: 0, v: 1 }, { t: 0.07, v: 1.12, ease: 'outQuad' }, { t: 0.22, v: 1, ease: 'inOutSine' }, { t: 0.72, v: 1 }],
        },
      },
    },
    poses: { night: { 'arrowOff.stroke.color': ROLES.hair[1] } },
    machine: {
      inputs: { on: { type: 'bool', default: false }, night: { type: 'bool', default: false } },
      layers: [
        {
          name: 'blink',
          initial: 'off',
          states: { off: {}, on: { clip: 'tick' } },
          transitions: [
            { from: 'off', to: 'on', when: 'on', duration: 0.05 },
            { from: 'on', to: 'off', when: '!on', duration: 0.16 },
          ],
        },
        {
          name: 'theme',
          initial: 'day',
          states: { day: {}, night: { pose: 'night' } },
          transitions: [
            { from: 'day', to: 'night', when: 'night', duration: 0.8 },
            { from: 'night', to: 'day', when: '!night', duration: 0.8 },
          ],
        },
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// Root nodes
// ---------------------------------------------------------------------------
const nodes = [];

nodes.push({ id: 'bg', type: 'rect', cx: 480, cy: 240, width: 960, height: 480, fill: r('paper') });
nodes.push({ id: 'frame', type: 'rect', cx: 480, cy: 240, width: 932, height: 452, radius: 28, fill: null, stroke: { color: r('faint'), width: 1.5 } });

// --- Dial -----------------------------------------------------------------
const dial = [];
dial.push({ id: 'face', type: 'ellipse', cx: C[0], cy: C[1], rx: 199, ry: 199, fill: r('face'), shadow: { color: '#5C3B1F1A', blur: 26, y: 6 } });
dial.push({ id: 'faceRing', type: 'ellipse', cx: C[0], cy: C[1], rx: 199, ry: 199, fill: null, stroke: { color: r('faint'), width: 1 } });

// outer mode band (permitted range) and its cap marker
dial.push({ id: 'bandTrack', type: 'path', d: arc(C, 188, -120, 120), fill: null, stroke: { color: r('faint'), width: 1.25 } });
dial.push({ id: 'redline', type: 'path', d: arc(C, 150, ang(50), ang(60)), fill: null, stroke: { color: r('coral'), width: 14, cap: 'butt' }, opacity: 0 });
dial.push({ id: 'band', type: 'path', d: arc(C, 188, -120, 120), fill: null, stroke: { color: r('muted'), width: 2, cap: 'round', trimEnd: 0.75 } });
{
  const tip = pt(C, 181, 0);
  dial.push({
    id: 'capMarker',
    type: 'group',
    origin: C,
    rotation: 60,
    children: [{ id: 'capTri', type: 'path', d: `M ${tip[0]} ${tip[1]} L ${tip[0] - 5} ${tip[1] - 8} L ${tip[0] + 5} ${tip[1] - 8} Z`, fill: r('ink') }],
  });
}

// ticks
let minor = '';
let mid = '';
let major = '';
for (let k = 0; k <= MAX * 2; k++) {
  const kmh = k / 2;
  const a = ang(kmh);
  if (kmh % 10 === 0) major += radial(C, 139, 156, a) + ' ';
  else if (kmh % 5 === 0) mid += radial(C, 144, 156, a) + ' ';
  else minor += radial(C, 149, 156, a) + ' ';
}
dial.push({ id: 'ticksMinor', type: 'path', d: minor.trim(), fill: null, stroke: { color: r('hair'), width: 1.25, cap: 'round' } });
dial.push({ id: 'ticksMid', type: 'path', d: mid.trim(), fill: null, stroke: { color: r('muted'), width: 1.75, cap: 'round' } });
dial.push({ id: 'ticksMajor', type: 'path', d: major.trim(), fill: null, stroke: { color: r('ink'), width: 2.75, cap: 'round' } });
for (let kmh = 0; kmh <= MAX; kmh += 10) {
  const p = pt(C, 118, ang(kmh));
  dial.push(text(`lab${kmh}`, String(kmh), p[0], f(p[1] + 5.5), 15, r('muted')));
}

// speed arc (track + coral fill) — the fill end is tied to the needle so they never disagree
dial.push({ id: 'speedTrack', type: 'path', d: arc(C, 168, -120, 120), fill: null, stroke: { color: r('faint'), width: 10, cap: 'round' } });
dial.push({ id: 'speedArc', type: 'path', d: arc(C, 168, -120, 120), fill: null, stroke: { color: r('coral'), width: 10, cap: 'round', trimEnd: 0 } });

// needle: a floating pointer bar, so the big digits keep the centre
{
  const [cx, cy] = C;
  dial.push({
    id: 'needle',
    type: 'group',
    origin: C,
    rotation: -120,
    children: [
      { id: 'needleBar', type: 'path', d: `M ${cx - 2.6} ${cy - 128} L ${cx + 2.6} ${cy - 128} L ${cx + 1.2} ${cy - 181} L ${cx - 1.2} ${cy - 181} Z`, fill: r('ink'), stroke: { color: r('ink'), width: 1, join: 'round' }, shadow: { color: '#2A1A0E33', blur: 6, y: 2 } },
      { id: 'needleTip', type: 'path', d: `M ${cx - 1.9} ${cy - 158} L ${cx + 1.9} ${cy - 158} L ${cx + 1.2} ${cy - 181} L ${cx - 1.2} ${cy - 181} Z`, fill: r('coral'), opacity: 0 },
    ],
  });
}

// centre readout
dial.push(text('modeEco', 'ECO', C[0], 196, 13, r('muted'), { letterSpacing: 3.5, opacity: 0 }));
dial.push(text('modeCity', 'CITY', C[0], 196, 13, r('muted'), { letterSpacing: 3.5 }));
dial.push(text('modeBoost', 'BOOST', C[0], 196, 13, r('coral'), { letterSpacing: 3.5, opacity: 0 }));
dial.push({ id: 'speedRoll', type: 'group', children: [] });
nodes.push({ id: 'regenRoll', type: 'group', children: [] });
nodes.push({ id: 'chargeRoll', type: 'group', children: [] });
nodes.push({ id: 'rangeRoll', type: 'group', children: [] });
dial.push(text('speedText', '${max(0, prop("speedRoll.x")):0}', C[0], 296, 104, r('ink'), { letterSpacing: -2 }));
dial.push(text('unitText', 'km/h', C[0], 326, 14, r('muted'), { letterSpacing: 1.5 }));

nodes.push({ id: 'dial', type: 'group', children: dial });

// --- Telltales (top row) ---------------------------------------------------
nodes.push({ id: 'sigL', type: 'instance', of: 'signal', x: 300, y: 40, scaleX: -1, inputs: { on: 'turn < -0.5', night: 'night' } });
nodes.push({ id: 'sigR', type: 'instance', of: 'signal', x: 660, y: 40, inputs: { on: 'turn > 0.5', night: 'night' } });

{
  // low-beam lamp: a D facing left with three beams
  const lampD = 'M 456 29 C 446 29 440.5 32.5 440.5 38 C 440.5 43.5 446 47 456 47 C 458 43 458 33 456 29 Z';
  const beams = 'M 434 31 L 425 33 M 434 38 L 425 40 M 434 45 L 425 47';
  nodes.push({
    id: 'lamp',
    type: 'group',
    children: [
      { id: 'lampOff', type: 'path', d: lampD, fill: null, stroke: { color: r('hair'), width: 1.5, join: 'round' } },
      { id: 'lampBeamsOff', type: 'path', d: beams, fill: null, stroke: { color: r('faint'), width: 1.5, cap: 'round' } },
      { id: 'lampOn', type: 'path', d: lampD, fill: r('ink'), stroke: { color: r('ink'), width: 1.5, join: 'round' }, opacity: 0 },
      { id: 'lampBeams', type: 'path', d: beams, fill: null, stroke: { color: r('ink'), width: 2, cap: 'round', trimEnd: 0 } },
    ],
  });
}
{
  const tri = 'M 512 27 L 523 46 L 501 46 Z';
  nodes.push({
    id: 'warnIcon',
    type: 'group',
    origin: [512, 39],
    children: [
      { id: 'warnOff', type: 'path', d: tri, fill: null, stroke: { color: r('hair'), width: 1.5, join: 'round' } },
      { id: 'warnLit', type: 'path', d: tri, fill: r('coral'), stroke: { color: r('coral'), width: 3, join: 'round' }, opacity: 0, shadow: { color: '#EC6A4580', blur: 12 } },
      { id: 'warnMark', type: 'text', text: '!', font: 'ui', size: 13, at: [512, 44.5], align: 'center', fill: '#FFF6EA', opacity: 0 },
    ],
  });
}

// --- Left panel: charge ring + range bar ------------------------------------
const L = [170, 212];
nodes.push({ id: 'chargeTrack', type: 'path', d: arc(L, 58, -135, 135), fill: null, stroke: { color: r('faint'), width: 8, cap: 'round' } });
nodes.push({ id: 'chargeArc', type: 'path', d: arc(L, 58, -135, 135), fill: null, stroke: { color: r('ink'), width: 8, cap: 'round', trimEnd: 0.82 } });
nodes.push({ id: 'chargeLow', type: 'path', d: arc(L, 58, -135, 135), fill: null, stroke: { color: r('coral'), width: 8, cap: 'round', trimEnd: 0.82 }, opacity: 0 });
nodes.push(text('chargeText', '${max(0, prop("chargeRoll.x") * 100):0}', L[0] - 4, 224, 36, r('ink'), { letterSpacing: -0.5 }));
nodes.push({ id: 'chargePct', type: 'text', text: '%', font: 'ui', size: 13, at: [L[0] + 27, 211], align: 'left', fill: r('muted') });
nodes.push(text('chargeLabel', 'CHARGE', L[0], 266, 10, r('muted'), { letterSpacing: 2.4 }));

const RB = [102, 238, 352]; // range bar x0, x1, y
nodes.push({ id: 'rangeLabel', type: 'text', text: 'RANGE', font: 'ui', size: 10, at: [RB[0], 334], align: 'left', letterSpacing: 2.4, fill: r('muted') });
nodes.push({ id: 'rangeText', type: 'text', text: '${max(0, prop("rangeRoll.x") * 120):0} km', font: 'ui', size: 18, at: [RB[1], 336], align: 'right', fill: r('ink') });
nodes.push({ id: 'rangeTrack', type: 'path', d: `M ${RB[0]} ${RB[2]} L ${RB[1]} ${RB[2]}`, fill: null, stroke: { color: r('faint'), width: 6, cap: 'round' } });
nodes.push({ id: 'rangeBar', type: 'path', d: `M ${RB[0]} ${RB[2]} L ${RB[1]} ${RB[2]}`, fill: null, stroke: { color: r('ink'), width: 6, cap: 'round', trimEnd: 0.5 } });
{
  let d = '';
  for (let km = 0; km <= 120; km += 30) {
    const x = f(RB[0] + ((RB[1] - RB[0]) * km) / 120);
    d += `M ${x} ${RB[2] + 8} L ${x} ${RB[2] + 12} `;
  }
  nodes.push({ id: 'rangeTicks', type: 'path', d: d.trim(), fill: null, stroke: { color: r('hair'), width: 1.25, cap: 'round' } });
}

// --- Right panel: regen ring with sparks + status line ---------------------
const R = [790, 212];
{
  let d = '';
  for (let i = 0; i <= 12; i++) d += radial(R, 67, 71, 135 - (270 * i) / 12) + ' ';
  nodes.push({ id: 'regenTicks', type: 'path', d: d.trim(), fill: null, stroke: { color: r('hair'), width: 1.25, cap: 'round' } });
}
nodes.push({ id: 'regenTrack', type: 'path', d: arc(R, 58, 135, -135), fill: null, stroke: { color: r('faint'), width: 8, cap: 'round' } });
nodes.push({ id: 'regenArc', type: 'path', d: arc(R, 58, 135, -135), fill: null, stroke: { color: r('ink'), width: 8, cap: 'round', trimEnd: 0 } });
nodes.push({
  id: 'sparkArm',
  type: 'group',
  origin: R,
  rotation: 135,
  children: [
    {
      id: 'sparks',
      type: 'emitter',
      x: R[0],
      y: R[1] - 58,
      particle: { type: 'rect', cx: 0, cy: 0, width: 2.6, height: 9, radius: 1.3, fill: '#EC6A45' },
      colors: ['#EC6A45', '#F39A5B', '#FFC98A'],
      rate: 0,
      max: 60,
      life: [0.35, 0.75],
      speed: [60, 150],
      angle: [215, 325],
      spawnX: [-4, 4],
      gravity: [0, 60],
      drag: 2.2,
      spin: [-200, 200],
      scaleOverLife: [1, 0.3],
      opacityOverLife: [1, 0],
    },
  ],
});
nodes.push(text('regenText', '${max(0, prop("regenRoll.x") * 3):1}', R[0], 224, 34, r('ink'), { letterSpacing: -0.5 }));
nodes.push(text('regenUnit', 'kW', R[0], 243, 11, r('muted'), { letterSpacing: 1.2 }));
nodes.push(text('regenLabel', 'REGEN', R[0], 266, 10, r('muted'), { letterSpacing: 2.4 }));

const SB = [722, 858, 352];
nodes.push({ id: 'statusLabel', type: 'text', text: 'STATUS', font: 'ui', size: 10, at: [SB[0], 334], align: 'left', letterSpacing: 2.4, fill: r('muted') });
nodes.push({ id: 'statusOk', type: 'text', text: 'all clear', font: 'ui', size: 15, at: [SB[1], 336], align: 'right', fill: r('muted') });
nodes.push({ id: 'statusWarn', type: 'text', text: 'check tyres', font: 'ui', size: 15, at: [SB[1], 336], align: 'right', fill: r('coral'), opacity: 0 });
nodes.push({ id: 'statusTrack', type: 'path', d: `M ${SB[0]} ${SB[2]} L ${SB[1]} ${SB[2]}`, fill: null, stroke: { color: r('faint'), width: 6, cap: 'round' } });
nodes.push({ id: 'statusBar', type: 'path', d: `M ${SB[0]} ${SB[2]} L ${SB[1]} ${SB[2]}`, fill: null, stroke: { color: r('coral'), width: 6, cap: 'round', trimEnd: 0 } });

nodes.push({ id: 'wordmark', type: 'text', text: 'SPARROW', font: 'ui', size: 11, at: [RB[0], 432], align: 'left', letterSpacing: 4.5, fill: r('hair') });

// --- Throttle grip (right edge) ---------------------------------------------
const TX = 900;
const T0 = 362; // grip centre at 0 km/h
const TRAVEL = 220; // px of travel to MAX
nodes.push({ id: 'throttleHit', type: 'rect', cx: TX, cy: 250, width: 84, height: 330, radius: 20, fill: r('paper'), opacity: 0.01 });
nodes.push({ id: 'throttleRail', type: 'path', d: `M ${TX} ${T0} L ${TX} ${T0 - TRAVEL}`, fill: null, stroke: { color: r('faint'), width: 6, cap: 'round' } });
nodes.push({ id: 'throttleFill', type: 'path', d: `M ${TX} ${T0} L ${TX} ${T0 - TRAVEL}`, fill: null, stroke: { color: r('coral'), width: 6, cap: 'round', trimEnd: 0 } });
{
  let d = '';
  for (let i = 0; i <= 6; i++) {
    const y = T0 - (TRAVEL * i) / 6;
    d += `M ${TX - 30} ${y} L ${TX - 25} ${y} `;
  }
  nodes.push({ id: 'throttleTicks', type: 'path', d: d.trim(), fill: null, stroke: { color: r('hair'), width: 1.25, cap: 'round' } });
}
{
  let knurl = '';
  for (let i = -2; i <= 2; i++) knurl += `M ${TX - 11} ${T0 + i * 7} L ${TX + 11} ${T0 + i * 7} `;
  nodes.push({
    id: 'grip',
    type: 'group',
    origin: [TX, T0],
    children: [
      { id: 'gripBody', type: 'rect', cx: TX, cy: T0, width: 42, height: 56, radius: 13, fill: r('ink'), shadow: { color: '#2A1A0E40', blur: 10, y: 3 } },
      { id: 'gripHot', type: 'rect', cx: TX, cy: T0, width: 42, height: 56, radius: 13, fill: r('coral'), opacity: 0 },
      { id: 'gripKnurl', type: 'path', d: knurl.trim(), fill: null, stroke: { color: r('onInk'), width: 1.75, cap: 'round' }, opacity: 0.55 },
    ],
  });
}
nodes.push(text('throttleLabel', 'THROTTLE', TX, 404, 9, r('muted'), { letterSpacing: 1.8 }));

// --- Mode chips -------------------------------------------------------------
const CHIP_Y = 430;
const CHIP_DX = 84;
nodes.push({
  id: 'pill',
  type: 'group',
  origin: [C[0], CHIP_Y],
  children: [
    { id: 'pillInk', type: 'rect', cx: C[0], cy: CHIP_Y, width: 74, height: 28, radius: 14, fill: r('ink') },
    { id: 'pillCoral', type: 'rect', cx: C[0], cy: CHIP_Y, width: 74, height: 28, radius: 14, fill: r('coral'), opacity: 0 },
  ],
});
['ECO', 'CITY', 'BOOST'].forEach((label, i) => {
  nodes.push({
    id: ['chipEco', 'chipCity', 'chipBoost'][i],
    type: 'instance',
    of: 'chip',
    x: C[0] + (i - 1) * CHIP_DX,
    y: CHIP_Y,
    inputs: { label, active: ['mode < 0.5', 'mode >= 0.5 && mode < 1.5', 'mode >= 1.5'][i], night: 'night' },
  });
});

// ---------------------------------------------------------------------------
// Theme pass (root) and components
// ---------------------------------------------------------------------------
const nightPose = {};
themePass(nodes, nightPose);

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------
const pulses = [];
const clips = {
  alert: {
    duration: 3.4,
    loop: 'once',
    note: 'three pulses of the warning lamp, the status line types in, then everything eases back',
    tracks: {
      'warnLit.opacity': [
        { t: 0, v: 0 }, { t: 0.1, v: 1, ease: 'outQuad' }, { t: 0.5, v: 0.35, ease: 'inOutSine' },
        { t: 0.7, v: 1, ease: 'outQuad' }, { t: 1.1, v: 0.35, ease: 'inOutSine' },
        { t: 1.3, v: 1, ease: 'outQuad' }, { t: 2.7, v: 1 }, { t: 3.3, v: 0, ease: 'inOutSine' },
      ],
      'warnMark.opacity': [{ t: 0, v: 0 }, { t: 0.1, v: 1, ease: 'outQuad' }, { t: 2.7, v: 1 }, { t: 3.3, v: 0, ease: 'inOutSine' }],
      'warnIcon.scale': [
        { t: 0, v: 1 }, { t: 0.1, v: 1.28, ease: 'outQuad' }, { t: 0.5, v: 1, ease: 'inOutSine' },
        { t: 0.7, v: 1.2, ease: 'outQuad' }, { t: 1.1, v: 1, ease: 'inOutSine' },
        { t: 1.3, v: 1.14, ease: 'outQuad' }, { t: 1.7, v: 1, ease: 'inOutSine' },
      ],
      'statusOk.opacity': [{ t: 0, v: 1 }, { t: 0.2, v: 0, ease: 'inQuad' }, { t: 3.0, v: 0 }, { t: 3.4, v: 1, ease: 'outQuad' }],
      'statusWarn.opacity': [{ t: 0, v: 0 }, { t: 0.15, v: 0 }, { t: 0.4, v: 1, ease: 'outQuad' }, { t: 2.8, v: 1 }, { t: 3.1, v: 0, ease: 'inQuad' }],
      'statusWarn.x': [{ t: 0, v: 8 }, { t: 0.15, v: 8 }, { t: 0.45, v: 0, ease: 'outCubic' }, { t: 2.8, v: 0 }, { t: 3.1, v: -6, ease: 'inQuad' }],
      'statusBar.stroke.trimEnd': [{ t: 0, v: 0 }, { t: 0.15, v: 0 }, { t: 0.8, v: 1, ease: 'outCubic' }],
      'statusBar.stroke.trimStart': [{ t: 0, v: 0 }, { t: 2.7, v: 0 }, { t: 3.3, v: 1, ease: 'inOutSine' }],
    },
    events: [{ t: 0, name: 'warning' }],
  },
};
void pulses;

// ---------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------
const poses = {
  night: nightPose,
  eco: { 'modeEco.opacity': 1, 'modeCity.opacity': 0, 'modeBoost.opacity': 0, 'modeEco.y': 0, 'modeCity.y': 7, 'modeBoost.y': 7, 'redline.opacity': 0, 'pillCoral.opacity': 0, 'needleTip.opacity': 0 },
  city: { 'modeEco.opacity': 0, 'modeCity.opacity': 1, 'modeBoost.opacity': 0, 'modeEco.y': 7, 'modeCity.y': 0, 'modeBoost.y': 7, 'redline.opacity': 0, 'pillCoral.opacity': 0, 'needleTip.opacity': 0 },
  boost: { 'modeEco.opacity': 0, 'modeCity.opacity': 0, 'modeBoost.opacity': 1, 'modeEco.y': 7, 'modeCity.y': 7, 'modeBoost.y': 0, 'redline.opacity': 0.3, 'pillCoral.opacity': 1, 'needleTip.opacity': 1 },
  lampOn: { 'lampOn.opacity': 1, 'lampOff.opacity': 0, 'lampBeams.stroke.trimEnd': 1, 'lampBeamsOff.opacity': 0 },
  low: { 'chargeLow.opacity': 1 },
  held: { 'grip.scaleX': 1.08, 'grip.scaleY': 0.95, 'gripHot.opacity': 1 },
};

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------
const speedFromPointer = `clamp((${T0} - pointer.y) / ${TRAVEL} * ${MAX}, 0, ${MAX})`;
const machine = {
  inputs: {
    speed: { type: 'number', default: 0, min: 0, max: MAX, note: 'km/h, 0..60; the throttle grip also sets it' },
    charge: { type: 'number', default: 82, min: 0, max: 100, note: 'battery %, below 20 the ring turns coral' },
    range: { type: 'number', default: 64, min: 0, max: 120, note: 'km left' },
    regen: { type: 'number', default: 0, min: 0, max: 1, note: 'regenerative braking 0..1 (shown as 0..3 kW); sparks above 0.04 while moving' },
    mode: { type: 'number', default: 1, min: 0, max: 2, note: '0 eco, 1 city, 2 boost; the chips set it too' },
    turn: { type: 'number', default: 0, min: -1, max: 1, note: '-1 left, 0 off, 1 right' },
    lights: { type: 'bool', default: false, note: 'low-beam telltale' },
    night: { type: 'bool', default: false, note: 'paper by day, ink by night' },
    warn: { type: 'trigger', note: 'pulse the warning lamp and show the status message' },
    dragging: { type: 'bool', default: false, note: 'internal: the throttle grip is held' },
  },
  layers: [
    {
      name: 'theme',
      initial: 'day',
      states: { day: {}, night: { pose: 'night' } },
      transitions: [
        { from: 'day', to: 'night', when: 'night', duration: 0.9 },
        { from: 'night', to: 'day', when: '!night', duration: 0.9 },
      ],
    },
    {
      name: 'mode',
      initial: 'city',
      states: {
        eco: { pose: 'eco', onEnter: [{ emit: 'mode', data: 'eco' }] },
        city: { pose: 'city', onEnter: [{ emit: 'mode', data: 'city' }] },
        boost: { pose: 'boost', onEnter: [{ emit: 'mode', data: 'boost' }] },
      },
      transitions: [
        { from: '*', to: 'eco', when: 'mode < 0.5', duration: 0.35 },
        { from: '*', to: 'city', when: 'mode >= 0.5 && mode < 1.5', duration: 0.35 },
        { from: '*', to: 'boost', when: 'mode >= 1.5', duration: 0.35 },
      ],
    },
    {
      name: 'lights',
      initial: 'off',
      states: { off: {}, on: { pose: 'lampOn' } },
      transitions: [
        { from: 'off', to: 'on', when: 'lights', duration: 0.35, ease: 'outCubic' },
        { from: 'on', to: 'off', when: '!lights', duration: 0.3 },
      ],
    },
    {
      name: 'warning',
      initial: 'idle',
      states: { idle: {}, alert: { clip: 'alert' } },
      transitions: [
        { from: 'idle', to: 'alert', when: 'warn', duration: 0.05 },
        { from: 'alert', to: 'idle', onDone: true, duration: 0.1 },
      ],
    },
    {
      name: 'battery',
      initial: 'ok',
      states: { ok: {}, low: { pose: 'low', onEnter: [{ emit: 'lowBattery' }] } },
      transitions: [
        // routed on the displayed (sprung) charge so the ring turns coral as the digits pass 19, not before
        { from: 'ok', to: 'low', when: 'prop("chargeRoll.x") < 0.195', duration: 0.5 },
        { from: 'low', to: 'ok', when: 'prop("chargeRoll.x") >= 0.215', duration: 0.5 },
      ],
    },
    {
      name: 'grip',
      initial: 'free',
      // a cancelled touch never sends pointerup: letting go of the press also releases the grip
      states: { free: { onEnter: [{ set: { dragging: false } }] }, held: { pose: 'held' } },
      transitions: [
        { from: 'free', to: 'held', when: 'dragging && pointer.down', duration: 0.12, ease: 'outQuad' },
        { from: 'held', to: 'free', when: '!dragging || !pointer.down', duration: 0.25 },
      ],
    },
  ],
  listeners: [
    { on: 'click', target: 'chipEco', do: [{ set: { mode: 0 } }] },
    { on: 'click', target: 'chipCity', do: [{ set: { mode: 1 } }] },
    { on: 'click', target: 'chipBoost', do: [{ set: { mode: 2 } }] },
    { on: 'pointerdown', target: 'grip', do: [{ set: { dragging: true, speed: speedFromPointer } }, { emit: 'throttle' }] },
    { on: 'pointerdown', target: 'throttleHit', do: [{ set: { dragging: true, speed: speedFromPointer } }, { emit: 'throttle' }] },
    { on: 'pointermove', when: 'dragging && pointer.down', do: [{ set: { speed: speedFromPointer } }] },
    { on: 'pointerup', when: 'dragging', do: [{ set: { dragging: false } }] },
  ],
};

// ---------------------------------------------------------------------------
// Bindings
// ---------------------------------------------------------------------------
const modeSel = (a, b, c) => `(mode < 0.5 ? ${a} : (mode < 1.5 ? ${b} : ${c}))`;
const bindings = [
  // needle: slightly underdamped, so it overshoots a hair and settles like a real movement
  { target: 'needle.rotation', expr: `-120 + 240 * clamp(speed, 0, ${MAX}) / ${MAX}`, mode: 'set', spring: { stiffness: 150, damping: 16 } },
  // below 0.002 the arc is blanked: a spring only approaches 0, and a round cap on a residue draws a dot
  { target: 'speedArc.stroke.trimEnd', expr: 'prop("needle.rotation") < -119.5 ? 0 : clamp((prop("needle.rotation") + 120) / 240, 0, 1)', mode: 'set' },
  // digits: critically damped, so they count through every number and never overshoot
  { target: 'speedRoll.x', expr: `clamp(speed, 0, ${MAX})`, mode: 'set', spring: { smooth: 0.16 } },
  // mode cap marker swings to 25 / 45 / 60 km/h; the band ends where the marker is
  { target: 'capMarker.rotation', expr: modeSel(ang(25), ang(45), ang(60)), mode: 'set', spring: { stiffness: 110, damping: 13 } },
  { target: 'band.stroke.trimEnd', expr: 'clamp((prop("capMarker.rotation") + 120) / 240, 0, 1)', mode: 'set' },
  // chip pill slides with a stretch proportional to how far it still has to go
  { target: 'pill.x', expr: modeSel(-CHIP_DX, 0, CHIP_DX), mode: 'set', spring: { stiffness: 240, damping: 21 } },
  { target: 'pill.scaleX', expr: `1 + clamp(abs(${modeSel(-CHIP_DX, 0, CHIP_DX)} - prop("pill.x")) * 0.006, 0, 0.35)`, mode: 'set', spring: { smooth: 0.05 } },
  { target: 'pill.scaleY', expr: `1 - clamp(abs(${modeSel(-CHIP_DX, 0, CHIP_DX)} - prop("pill.x")) * 0.002, 0, 0.12)`, mode: 'set', spring: { smooth: 0.05 } },
  // gauges
  { target: 'chargeRoll.x', expr: 'clamp(charge / 100, 0, 1)', mode: 'set', spring: { smooth: 0.32 } },
  { target: 'chargeArc.stroke.trimEnd', expr: 'prop("chargeRoll.x") < 0.002 ? 0 : prop("chargeRoll.x")', mode: 'set' },
  { target: 'chargeLow.stroke.trimEnd', expr: 'prop("chargeArc.stroke.trimEnd")', mode: 'set' },
  // the % sign tracks the digit count (1, 2 or 3 digits of a centred number)
  { target: 'chargePct.x', expr: '(prop("chargeRoll.x") >= 0.995 ? 10.5 : (prop("chargeRoll.x") < 0.095 ? -10.5 : 0))', mode: 'set', spring: { smooth: 0.06 } },
  { target: 'rangeRoll.x', expr: 'clamp(range / 120, 0, 1)', mode: 'set', spring: { smooth: 0.32 } },
  { target: 'rangeBar.stroke.trimEnd', expr: 'prop("rangeRoll.x") < 0.002 ? 0 : prop("rangeRoll.x")', mode: 'set' },
  { target: 'regenRoll.x', expr: 'clamp(regen, 0, 1)', mode: 'set', spring: { smooth: 0.18 } },
  { target: 'regenArc.stroke.trimEnd', expr: 'prop("regenRoll.x") < 0.002 ? 0 : prop("regenRoll.x")', mode: 'set' },
  { target: 'sparkArm.rotation', expr: '135 - 270 * prop("regenRoll.x")', mode: 'set' },
  { target: 'sparks.rate', expr: 'regen > 0.04 && speed > 1 ? 16 + 50 * regen : 0', mode: 'set' },
  // throttle grip follows speed (host-driven or dragged)
  { target: 'grip.y', expr: `-${TRAVEL} * clamp(speed, 0, ${MAX}) / ${MAX}`, mode: 'set', spring: { stiffness: 320, damping: 30 } },
  { target: 'throttleFill.stroke.trimEnd', expr: `-prop("grip.y") < 0.4 ? 0 : clamp(-prop("grip.y") / ${TRAVEL}, 0, 1)`, mode: 'set' },
];

// ---------------------------------------------------------------------------
// Components (theme pass with literal colours already applied inside)
// ---------------------------------------------------------------------------
const components = { chip: chipComponent(), signal: signalComponent() };

const doc = {
  wisp: '0.1',
  name: 'sparrow-cluster',
  description:
    'Sparrow: the instrument cluster of a fictional electric cargo scooter, 960x480. Warm paper dial with one coral accent; ink at night. ' +
    'Host inputs: speed (km/h 0..60), charge (% 0..100, coral below 20), range (km 0..120), regen (0..1, shown as 0..3 kW, sparks fly off the meter tip while moving), ' +
    'mode (0 eco, 1 city, 2 boost: moves the speed-cap marker, the chip pill and the mode label; boost adds a coral redline), turn (-1 left, 0 off, 1 right: the arrow ticks), ' +
    'lights (bool, low-beam telltale draws on), night (bool, inverts paper to ink), warn (trigger: the warning lamp pulses three times and the status line reads "check tyres" for ~3 s). ' +
    'Pointer: drag the throttle grip on the right edge up and down to set speed; click a mode chip to set mode. ' +
    'Needle overshoots slightly and settles; digits count through every value (they never jump); arcs ease. ' +
    'Events: mode (data eco|city|boost), throttle (grip pressed), warning, lowBattery. At rest with turn off the document settles (no idle loop).',
  artboard: { width: 960, height: 480, background: ROLES.paper[0] },
  nodes,
  components,
  poses,
  clips,
  machine,
  bindings,
};

fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + '\n');
execFileSync(
  process.execPath,
  [path.join(root, 'bin/wisp.mjs'), 'font', 'embed', OUT, '--name', 'ui', '--file', path.join(root, 'test/fixtures/fonts/WispTestSans-Regular.ttf'), '--range', 'ascii'],
  { cwd: root, stdio: 'inherit' },
);
