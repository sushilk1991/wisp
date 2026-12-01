// Builds synth.wisp.json — "Hum-8", a pocket synth you can play — and its sim scripts in sim/.
// Run from the repository root: node examples/synth/build.mjs
// (writes the document and the scripts, then embeds the font with the CLI)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const OUT = path.join(here, 'synth.wisp.json');
const SIM = path.join(here, 'sim');

const f = (v) => +(+v).toFixed(2);

// ---------------------------------------------------------------------------
// Palette: warm cream plastic, ink controls, one tangerine accent for everything that is "on".
// ---------------------------------------------------------------------------
const C = {
  bg: '#D5DCE2',
  body: '#F3EBDC',
  bodyLo: '#E3D6BF',
  edge: '#CBBC9F',
  sand: '#D7C9AF',
  ink: '#2A2C31',
  ink2: '#3D4048',
  key: '#FDFAF4',
  accent: '#FF6A3D',
  hot: '#FF4B2B',
  glass: '#172022',
  muted: '#9C907B',
};
const W = 640;
const H = 420;

const lin = (x1, y1, x2, y2, stops) => ({ type: 'linear', x1, y1, x2, y2, stops: stops.map(([offset, color]) => ({ offset, color })) });
const rad = (cx, cy, r, stops, fx, fy) => ({ type: 'radial', cx, cy, r, ...(fx !== undefined ? { fx, fy } : {}), stops: stops.map(([offset, color]) => ({ offset, color })) });
const text = (id, s, x, y, size, fill, extra = {}) => ({ id, type: 'text', text: s, font: 'ui', size, at: [x, y], align: 'center', fill, ...extra });
const circle = (id, cx, cy, r, extra = {}) => ({ id, type: 'ellipse', cx, cy, rx: r, ry: r, ...extra });
const polar = (c, r, deg) => [f(c[0] + r * Math.sin((deg * Math.PI) / 180)), f(c[1] - r * Math.cos((deg * Math.PI) / 180))];
// a rectangle whose bottom corners only are rounded (keys sit under the well's top edge)
const keyPath = (x0, x1, y0, y1, r) =>
  `M ${f(x0)} ${f(y0)} H ${f(x1)} V ${f(y1 - r)} Q ${f(x1)} ${f(y1)} ${f(x1 - r)} ${f(y1)} H ${f(x0 + r)} Q ${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - r)} Z`;

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
const SPK = [112, 152]; // speaker centre
const MET = { x: 190, bottom: 203, n: 8, pitch: 13, h: 9 }; // level meter column
const SCR = { cx: 322, cy: 150, w: 210, h: 110 }; // screen glass
const SX0 = SCR.cx - SCR.w / 2; // 217
const MIDY = 162; // wave centre line
const KN = [532, 150]; // knob centre
const LED_R = 62;
const DEMO = { cx: 548, cy: 47, w: 88, h: 28 };

// keybed
const KX0 = 53.5;
const KW = 67;
const KY0 = 234;
const KLIP = 362; // white face bottom / lip start
const KY1 = 376; // white key bottom
const BW = 38;
const BY1 = 320; // black key bottom
const BLIP = 310;

const WHITE = [
  { id: 'C4', semi: 0, input: 'c4', midi: 60 },
  { id: 'D4', semi: 2, input: 'd4', midi: 62 },
  { id: 'E4', semi: 4, input: 'e4', midi: 64 },
  { id: 'F4', semi: 5, input: 'f4', midi: 65 },
  { id: 'G4', semi: 7, input: 'g4', midi: 67 },
  { id: 'A4', semi: 9, input: 'a4', midi: 69 },
  { id: 'B4', semi: 11, input: 'b4', midi: 71 },
  { id: 'C5', semi: 12, input: 'c5', midi: 72 },
];
const BLACK = [
  { id: 'Cs4', name: 'C#4', semi: 1, input: 'cs4', midi: 61, b: 1 },
  { id: 'Ds4', name: 'D#4', semi: 3, input: 'ds4', midi: 63, b: 2 },
  { id: 'Fs4', name: 'F#4', semi: 6, input: 'fs4', midi: 66, b: 4 },
  { id: 'Gs4', name: 'G#4', semi: 8, input: 'gs4', midi: 68, b: 5 },
  { id: 'As4', name: 'A#4', semi: 10, input: 'as4', midi: 70, b: 6 },
];
WHITE.forEach((k, i) => {
  k.name = k.id;
  k.x0 = KX0 + KW * i;
  k.x1 = k.x0 + KW - 3;
  k.cx = (k.x0 + k.x1) / 2;
});
BLACK.forEach((k) => {
  k.cx = KX0 + KW * k.b - 1.5;
  k.x0 = k.cx - BW / 2;
  k.x1 = k.cx + BW / 2;
});
const KEYS = [...WHITE, ...BLACK].sort((a, b) => a.semi - b.semi);

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------
// The semitone (0..12) under the pointer, or -1 off the keybed. Black keys win in their upper band.
const U = `((pointer.x - ${KX0}) / ${KW})`;
const BB = `round(${U})`;
const WI = `floor(${U})`;
const IN_BED = `(pointer.x >= ${KX0} && pointer.x < ${KX0 + KW * 8} && pointer.y >= ${KY0} && pointer.y <= ${KY1})`;
const IS_BLACK = `(pointer.y <= ${BY1} && abs(${U} - ${BB}) < ${f(BW / 2 / KW)} && (${BB} == 1 || ${BB} == 2 || ${BB} == 4 || ${BB} == 5 || ${BB} == 6))`;
const SEMI_BLACK = `(${BB} <= 2 ? 2 * ${BB} - 1 : 2 * ${BB} - 2)`;
const SEMI_WHITE = `(2 * ${WI} - (${WI} >= 3) - (${WI} >= 7))`;
const KEY_AT = `(${IN_BED} ? (${IS_BLACK} ? ${SEMI_BLACK} : ${SEMI_WHITE}) : -1)`;
const POINTER_PLAYS = 'pointer.down && pointer.present && bed';
const held = (k) => `(${POINTER_PLAYS} && ${KEY_AT} == ${k.semi}) || ${k.input} || dk == ${k.semi}`;
const ANY = KEYS.map((k) => `is("${k.id}", "down")`).join(' || ');

// Knob: the pointer's angle around the knob, clockwise from 12 o'clock (-180..180], and the drag delta
// wrapped to -180..180 so crossing 6 o'clock (or 12) never jumps.
const ANG = `deg(atan2(pointer.x - ${KN[0]}, ${KN[1]} - pointer.y))`;
const DELTA = `((${ANG} - pa + 540) % 360 - 180)`;
const RAW = `clamp(knobRaw + ${DELTA} / 270, 0, 1)`;
const ON_KNOB = `dist(pointer.x, pointer.y, ${KN[0]}, ${KN[1]}) <= 58`;
const ON_DEMO = `(abs(pointer.x - ${DEMO.cx}) <= ${DEMO.w / 2} && abs(pointer.y - ${DEMO.cy}) <= ${DEMO.h / 2 + 2})`;
const knobAngle = '-135 + 270 * tone';

// ---------------------------------------------------------------------------
// Waveforms: sine, triangle and saw sampled at the same x positions, so every path has the same
// segment sequence (M then L…) and the 1D blend on `tone` morphs between them point by point.
// One period starts at 0 rising for all three; the saw's reset sits at half a period between two
// close samples, so it reads as a sharp edge.
// ---------------------------------------------------------------------------
const PERIOD = 92;
const PERIODS = 6;
const AMP = { loud: 30, quiet: 9 };
const fractions = [];
for (let k = 0; k < 24; k++) if (k !== 12) fractions.push(k / 24);
fractions.splice(12, 0, 0.4875, 0.5125);
const waves = {
  sine: (u) => Math.sin(2 * Math.PI * u),
  tri: (u) => (u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4),
  saw: (u) => (u < 0.5 ? 2 * u : 2 * u - 2),
};
const wavePath = (fn, amp) => {
  const pts = [];
  for (let p = 0; p < PERIODS; p++) for (const u of fractions) pts.push([SX0 + PERIOD * (p + u), MIDY - amp * fn(u)]);
  pts.push([SX0 + PERIOD * PERIODS, MIDY - amp * fn(0)]);
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${f(x)} ${f(y)}`).join(' ');
};

// ---------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------
const nodes = [];

// ground shadow, body
nodes.push(
  { id: 'groundShadow', type: 'ellipse', cx: 320, cy: 396, rx: 286, ry: 11, fill: 'rgba(38,44,58,0.30)', shadow: { color: 'rgba(38,44,58,0.35)', blur: 16 } },
  { id: 'bodyBase', type: 'rect', cx: 320, cy: 213, width: 584, height: 370, radius: 30, fill: lin(0, 28, 0, 398, [[0, '#D9CBB0'], [1, '#BFAE8F']]) },
  { id: 'body', type: 'rect', cx: 320, cy: 207, width: 584, height: 370, radius: 30,
    fill: lin(0, 22, 0, 392, [[0, '#F7F1E5'], [0.55, C.body], [1, '#E6DAC5']]), stroke: { color: C.edge, width: 1.2 } },
  { id: 'bodySheen', type: 'path', d: 'M 58 25 H 582', stroke: { color: 'rgba(255,255,255,0.85)', width: 2, cap: 'round' } },
);

// top strip: power light, wordmark
nodes.push(
  circle('powerHousing', 56, 47, 7.5, { fill: C.ink2 }),
  circle('powerGlow', 56, 47, 9, { fill: C.accent, opacity: 0.32, shadow: { color: C.accent, blur: 12 } }),
  circle('powerLed', 56, 47, 4.4, { fill: rad(56, 47, 4.4, [[0, '#FFC2A6'], [0.55, C.accent], [1, '#E2512A']], 55, 45.6) }),
  circle('powerSpec', 54.7, 45.5, 1.3, { fill: 'rgba(255,255,255,0.85)' }),
  text('wordmark', 'HUM-8', 72, 52.5, 15, C.ink, { align: 'left', letterSpacing: 2.4 }),
  text('subtitle', 'POCKET SYNTH', 140, 52, 8.5, C.muted, { align: 'left', letterSpacing: 2.2 }),
);

// demo button
const DX0 = DEMO.cx - DEMO.w / 2;
const playIcon = `M ${DX0 + 19} ${DEMO.cy - 6} L ${DX0 + 29} ${DEMO.cy} L ${DX0 + 19} ${DEMO.cy + 6} L ${DX0 + 19} ${DEMO.cy + 6} Z`;
const stopIcon = `M ${DX0 + 19} ${DEMO.cy - 5} L ${DX0 + 29} ${DEMO.cy - 5} L ${DX0 + 29} ${DEMO.cy + 5} L ${DX0 + 19} ${DEMO.cy + 5} Z`;
nodes.push(
  { id: 'demoWell', type: 'rect', cx: DEMO.cx, cy: DEMO.cy + 3, width: DEMO.w + 2, height: DEMO.h + 2, radius: 15, fill: '#C9B999' },
  { id: 'demoFace', type: 'group', origin: [DEMO.cx, DEMO.cy], children: [
    { id: 'demoCap', type: 'rect', cx: DEMO.cx, cy: DEMO.cy, width: DEMO.w, height: DEMO.h, radius: 14,
      fill: lin(0, DEMO.cy - 14, 0, DEMO.cy + 14, [[0, '#4A4D56'], [1, C.ink]]) },
    { id: 'demoSheen', type: 'path', d: `M ${DX0 + 14} ${DEMO.cy - 12.5} H ${DX0 + DEMO.w - 14}`, stroke: { color: 'rgba(255,255,255,0.16)', width: 1.4, cap: 'round' } },
    { id: 'demoIcon', type: 'path', d: playIcon, fill: C.body, stroke: { color: C.body, width: 2, join: 'round' } },
    text('demoLabel', 'DEMO', DEMO.cx + 10, DEMO.cy + 4.2, 11, C.body, { letterSpacing: 2.2 }),
  ] },
);

// speaker: sound rings (behind), rim, cavity, cone with dust cap, grille bars in front
nodes.push(
  circle('ring1', SPK[0], SPK[1], 64, { fill: null, stroke: { color: C.accent, width: 2 }, opacity: 0, origin: SPK }),
  circle('ring2', SPK[0], SPK[1], 64, { fill: null, stroke: { color: C.accent, width: 1.5 }, opacity: 0, origin: SPK }),
  circle('speakerRim', SPK[0], SPK[1], 64, { fill: rad(SPK[0], SPK[1], 64, [[0.8, '#D3C4A8'], [1, '#EADFCB']]), stroke: { color: C.edge, width: 1 } }),
  circle('speakerHole', SPK[0], SPK[1], 57, { fill: C.ink }),
  { id: 'cone', type: 'group', origin: SPK, children: [
    circle('coneBody', SPK[0], SPK[1], 52, { fill: rad(SPK[0], SPK[1], 52, [[0, '#5B606B'], [0.5, '#363940'], [1, '#202227']], SPK[0] - 12, SPK[1] - 14) }),
    circle('coneRing1', SPK[0], SPK[1], 41, { fill: null, stroke: { color: 'rgba(255,255,255,0.07)', width: 1.5 } }),
    circle('coneRing2', SPK[0], SPK[1], 29, { fill: null, stroke: { color: 'rgba(255,255,255,0.06)', width: 1.5 } }),
    { id: 'dustCap', type: 'group', origin: SPK, children: [
      circle('dustCapBody', SPK[0], SPK[1], 17, { fill: rad(SPK[0], SPK[1], 17, [[0, '#6E7380'], [1, '#2F3238']], SPK[0] - 5, SPK[1] - 6) }),
      { id: 'dustCapSpec', type: 'ellipse', cx: SPK[0] - 6, cy: SPK[1] - 7, rx: 5.5, ry: 3.5, fill: 'rgba(255,255,255,0.22)' },
    ] },
  ] },
  { id: 'grille', type: 'group', clip: 'speakerHole', children: [-2, -1, 0, 1, 2].map((k) => ({
    id: `grilleBar${k + 2}`, type: 'rect', cx: SPK[0], cy: SPK[1] + 21 * k, width: 120, height: 6, radius: 3,
    fill: lin(0, SPK[1] + 21 * k - 3, 0, SPK[1] + 21 * k + 3, [[0, '#F4ECDD'], [1, '#CFC0A3']]),
    shadow: { color: 'rgba(0,0,0,0.35)', blur: 3, y: 2 },
  })) },
);

// level meter: dim segments, lit copies revealed from the bottom by an invisible mask rect
const segs = [];
const lit = [];
for (let k = 0; k < MET.n; k++) {
  const cy = MET.bottom - MET.h / 2 - 0.5 - k * MET.pitch;
  segs.push({ id: `meterSeg${k}`, type: 'rect', cx: MET.x, cy: f(cy), width: 12, height: MET.h, radius: 2.5, fill: C.sand });
  lit.push({ id: `meterLit${k}`, type: 'rect', cx: MET.x, cy: f(cy), width: 12, height: MET.h, radius: 2.5, fill: k >= 6 ? C.hot : C.accent });
}
const MET_TOP = MET.bottom - (MET.n - 1) * MET.pitch - MET.h - 1;
nodes.push(
  { id: 'meterDim', type: 'group', children: segs },
  { id: 'meterMask', type: 'rect', cx: MET.x, cy: f((MET.bottom + MET_TOP) / 2), width: 16, height: MET.bottom - MET_TOP, opacity: 0, scaleY: 0.001, origin: [MET.x, MET.bottom] },
  { id: 'meterLit', type: 'group', clip: 'meterMask', children: lit },
);

// screen
const gridLines = [];
for (let x = SX0 + 30; x < SX0 + SCR.w; x += 30) gridLines.push(`M ${x} ${SCR.cy - SCR.h / 2} V ${SCR.cy + SCR.h / 2}`);
nodes.push(
  { id: 'bezel', type: 'rect', cx: SCR.cx, cy: SCR.cy, width: SCR.w + 22, height: SCR.h + 22, radius: 17,
    fill: lin(0, SCR.cy - 66, 0, SCR.cy + 66, [[0, '#3A3D45'], [1, '#24262B']]) },
  { id: 'glass', type: 'rect', cx: SCR.cx, cy: SCR.cy, width: SCR.w, height: SCR.h, radius: 9,
    fill: lin(0, SCR.cy - 55, 0, SCR.cy + 55, [[0, '#1E2A2B'], [1, '#111718']]) },
  { id: 'screen', type: 'group', clip: 'glass', children: [
    { id: 'gridV', type: 'path', d: gridLines.join(' '), stroke: { color: 'rgba(124,200,180,0.07)', width: 1 } },
    { id: 'gridMid', type: 'path', d: `M ${SX0} ${MIDY} H ${SX0 + SCR.w}`, stroke: { color: 'rgba(124,200,180,0.12)', width: 1, dash: [3, 4] } },
    { id: 'waveAmp', type: 'group', origin: [SX0, MIDY], children: [
      { id: 'waveGlow', type: 'path', d: wavePath(waves.sine, AMP.quiet), fill: null, opacity: 0.2,
        stroke: { color: C.accent, width: 7, cap: 'round', join: 'round' } },
      { id: 'waveLine', type: 'path', d: wavePath(waves.sine, AMP.quiet), fill: null,
        stroke: { color: '#FF8A5E', width: 2.4, cap: 'round', join: 'round' } },
    ] },
    text('nameSine', 'SINE', SX0 + 12, 114, 10, C.accent, { align: 'left', letterSpacing: 2 }),
    text('nameTri', 'TRIANGLE', SX0 + 12, 114, 10, C.accent, { align: 'left', letterSpacing: 2, opacity: 0 }),
    text('nameSaw', 'SAW', SX0 + 12, 114, 10, C.accent, { align: 'left', letterSpacing: 2, opacity: 0 }),
    text('noteNone', '- -', SX0 + SCR.w - 12, 114, 10, C.accent, { align: 'right', letterSpacing: 2, opacity: 0.45 }),
    ...KEYS.map((k) => text(`note${k.id}`, k.name, SX0 + SCR.w - 12, 114, 10, C.accent, { align: 'right', letterSpacing: 2, opacity: 0 })),
    { id: 'glare', type: 'path', d: `M ${SX0} ${SCR.cy - 55} H ${SX0 + 96} L ${SX0 + 46} ${SCR.cy + 55} H ${SX0} Z`, fill: 'rgba(255,255,255,0.035)' },
  ] },
);

// knob: LED ring, labels, shadow, body (skirt, knurl, cap, pointer)
const leds = [];
for (let j = 0; j <= 10; j++) {
  const [x, y] = polar(KN, LED_R, -135 + 27 * j);
  leds.push(circle(`ledBase${j}`, x, y, 3.8, { fill: '#D5C7AD', stroke: { color: '#BFAF92', width: 0.8 } }));
  leds.push(circle(`led${j}`, x, y, 3.6, { fill: j >= 9 ? C.hot : C.accent, opacity: j <= 2 ? 1 : 0, shadow: { color: C.accent, blur: 7 } }));
}
const knurl = [];
for (let a = 0; a < 360; a += 10) {
  const [x0, y0] = polar(KN, 40.5, a);
  const [x1, y1] = polar(KN, 45.5, a);
  knurl.push(`M ${x0} ${y0} L ${x1} ${y1}`);
}
const [slx, sly] = polar(KN, LED_R, -135);
const [srx, sry] = polar(KN, LED_R, 135);
nodes.push(
  { id: 'leds', type: 'group', children: leds },
  text('labelSine', 'SINE', slx - 4, sly + 18, 7.5, C.muted, { letterSpacing: 1.4 }),
  text('labelSaw', 'SAW', srx + 4, sry + 18, 7.5, C.muted, { letterSpacing: 1.4 }),
  circle('knobHalo', KN[0], KN[1], 51, { fill: null, stroke: { color: C.accent, width: 2 }, opacity: 0 }),
  circle('knobShadow', KN[0] + 2, KN[1] + 7, 46, { origin: KN, fill: 'rgba(70,52,28,0.30)', shadow: { color: 'rgba(70,52,28,0.35)', blur: 10 } }),
  { id: 'knobBody', type: 'group', origin: KN, children: [
    circle('knobSkirt', KN[0], KN[1], 46, { fill: rad(KN[0], KN[1], 46, [[0, '#3F424A'], [1, '#1E2024']], KN[0] - 10, KN[1] - 14) }),
    { id: 'knobKnurl', type: 'group', origin: KN, rotation: -81, children: [
      { id: 'knurlLines', type: 'path', d: knurl.join(' '), stroke: { color: '#50545E', width: 1.6, cap: 'round' } },
    ] },
    circle('knobCap', KN[0], KN[1], 35, { fill: rad(KN[0], KN[1], 35, [[0, '#5A5F69'], [1, '#2C2F35']], KN[0] - 9, KN[1] - 12), stroke: { color: '#1C1E22', width: 1 } }),
    { id: 'knobTurn', type: 'group', origin: KN, rotation: -81, children: [
      circle('tickFlash', KN[0], KN[1] - 30, 7, { fill: C.accent, opacity: 0, shadow: { color: C.accent, blur: 10 } }),
      { id: 'knobPointer', type: 'path', d: `M ${KN[0]} ${KN[1] - 13} L ${KN[0]} ${KN[1] - 30}`, stroke: { color: C.accent, width: 4.5, cap: 'round' } },
    ] },
    { id: 'knobSheen', type: 'ellipse', cx: KN[0] - 10, cy: KN[1] - 14, rx: 15, ry: 9, fill: 'rgba(255,255,255,0.08)', rotation: -30, origin: [KN[0] - 10, KN[1] - 14] },
  ] },
);

// keybed: well, white keys, black keys
const keyNodes = [];
for (const k of WHITE) {
  keyNodes.push({ id: `key${k.id}`, type: 'group', children: [
    { id: `lip${k.id}`, type: 'path', d: keyPath(k.x0, k.x1, KLIP - 2, KY1, 6), origin: [k.cx, KY1],
      fill: lin(0, KLIP, 0, KY1, [[0, '#E2D6C0'], [1, '#C9B999']]) },
    { id: `face${k.id}`, type: 'group', children: [
      { id: `top${k.id}`, type: 'path', d: keyPath(k.x0, k.x1, KY0, KLIP, 5), fill: lin(0, KY0, 0, KLIP, [[0, '#F3EDE1'], [0.18, C.key], [1, '#F1EADC']]) },
      { id: `shade${k.id}`, type: 'rect', cx: k.cx, cy: KY0 + 9, width: k.x1 - k.x0, height: 18, opacity: 0,
        fill: lin(0, KY0, 0, KY0 + 18, [[0, 'rgba(42,44,49,0.30)'], [1, 'rgba(42,44,49,0)']]) },
      text(`label${k.id}`, k.id[0], k.cx, 344, 11, '#B2A68F', { letterSpacing: 0.5 }),
      { id: `glow${k.id}`, type: 'rect', cx: k.cx, cy: 353, width: 34, height: 4, radius: 2, fill: C.accent, opacity: 0, shadow: { color: C.accent, blur: 6 } },
    ] },
  ] });
}
for (const k of BLACK) {
  keyNodes.push({ id: `key${k.id}`, type: 'group', children: [
    { id: `lip${k.id}`, type: 'path', d: keyPath(k.x0, k.x1, BLIP - 2, BY1, 4), origin: [k.cx, BY1], fill: '#15161A',
      shadow: { color: 'rgba(40,30,15,0.40)', blur: 7, y: 4 } },
    { id: `face${k.id}`, type: 'group', children: [
      { id: `top${k.id}`, type: 'path', d: keyPath(k.x0, k.x1, KY0, BLIP, 4), fill: lin(0, KY0, 0, BLIP, [[0, '#1C1D21'], [0.75, '#34373E'], [0.92, '#41444C'], [1, '#2A2C31']]), stroke: { color: '#121316', width: 1 } },
      { id: `sheen${k.id}`, type: 'path', d: `M ${f(k.x0 + 6)} ${KY0 + 6} V ${BLIP - 12}`, stroke: { color: 'rgba(255,255,255,0.10)', width: 3, cap: 'round' } },
      { id: `shade${k.id}`, type: 'rect', cx: k.cx, cy: KY0 + 7, width: BW, height: 14, opacity: 0,
        fill: lin(0, KY0, 0, KY0 + 14, [[0, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]) },
      { id: `glow${k.id}`, type: 'rect', cx: k.cx, cy: 302, width: 18, height: 3, radius: 1.5, fill: C.accent, opacity: 0, shadow: { color: C.accent, blur: 6 } },
    ] },
  ] });
}
nodes.push(
  { id: 'well', type: 'rect', cx: 320, cy: 306, width: 550, height: 156, radius: 16,
    fill: lin(0, 228, 0, 384, [[0, '#1F2125'], [1, '#2E3036']]), stroke: { color: '#BFAF92', width: 1 } },
  { id: 'keys', type: 'group', children: keyNodes },
  { id: 'wellLip', type: 'path', d: `M 54 230.5 H 586`, stroke: { color: 'rgba(0,0,0,0.55)', width: 3, cap: 'round' } },
);

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------
const clips = {};
for (const k of KEYS) {
  const black = k.semi !== undefined && BLACK.includes(k);
  const depth = black ? 3 : 4;
  clips[`press${k.id}`] = {
    duration: 0.09, loop: 'once',
    tracks: {
      [`face${k.id}.y`]: [{ t: 0, v: 0 }, { t: 0.05, v: depth + 0.7, ease: 'outQuad' }, { t: 0.09, v: depth }],
      [`shade${k.id}.opacity`]: [{ t: 0, v: 0 }, { t: 0.05, v: 1, ease: 'outQuad' }],
      [`glow${k.id}.opacity`]: [{ t: 0, v: 0 }, { t: 0.04, v: 1, ease: 'outQuad' }],
    },
  };
  clips[`release${k.id}`] = {
    duration: 0.32, loop: 'once',
    tracks: {
      [`face${k.id}.y`]: [{ t: 0, v: depth }, { t: 0.09, v: -1.3, ease: 'outQuad' }, { t: 0.2, v: 0.35 }, { t: 0.32, v: 0 }],
      [`shade${k.id}.opacity`]: [{ t: 0, v: 1 }, { t: 0.12, v: 0, ease: 'outQuad' }],
      [`glow${k.id}.opacity`]: [{ t: 0, v: 1 }, { t: 0.24, v: 0, ease: 'outQuad' }],
    },
  };
}
// the voice: meter level while a note sounds, a faint cone tremble, and the release tail
clips.sing = {
  duration: 1, loop: 'loop',
  tracks: { 'meterMask.scaleY': 0.68, 'powerGlow.opacity': 0.5 },
  osc: {
    'meterMask.scaleY': [{ wave: 'sine', amp: 0.05, freq: 5.3 }, { wave: 'sine', amp: 0.03, freq: 8.7, phase: 0.3 }],
    'cone.scale': { wave: 'sine', amp: 0.006, freq: 12 },
  },
};
clips.fade = {
  duration: 0.34, loop: 'once',
  tracks: { 'meterMask.scaleY': [{ t: 0, v: 0.68 }, { t: 0.34, v: 0.001, ease: 'outQuad' }], 'powerGlow.opacity': [{ t: 0, v: 0.5 }, { t: 0.34, v: 0.32 }] },
};
// a note's attack: cone and dust cap kick out, two rings leave the speaker, the meter jumps (add layer)
clips.thump = {
  duration: 0.55, loop: 'once',
  tracks: {
    'cone.scale': [{ t: 0, v: 0 }, { t: 0.04, v: 0.07, ease: 'outQuad' }, { t: 0.15, v: -0.025 }, { t: 0.3, v: 0.008 }, { t: 0.55, v: 0 }],
    'dustCap.scale': [{ t: 0, v: 0 }, { t: 0.05, v: 0.13, ease: 'outQuad' }, { t: 0.17, v: -0.04 }, { t: 0.33, v: 0.012 }, { t: 0.55, v: 0 }],
    'ring1.scale': [{ t: 0, v: 0 }, { t: 0.55, v: 0.3, ease: 'outCubic' }],
    'ring1.opacity': [{ t: 0, v: 0 }, { t: 0.04, v: 0.7, ease: 'outQuad' }, { t: 0.55, v: 0, ease: 'inOutSine' }],
    'ring2.scale': [{ t: 0, v: 0 }, { t: 0.1, v: 0 }, { t: 0.55, v: 0.2, ease: 'outCubic' }],
    'ring2.opacity': [{ t: 0, v: 0 }, { t: 0.1, v: 0 }, { t: 0.14, v: 0.45 }, { t: 0.55, v: 0 }],
    'meterMask.scaleY': [{ t: 0, v: 0 }, { t: 0.04, v: 0.24, ease: 'outQuad' }, { t: 0.32, v: 0, ease: 'outQuad' }],
    'powerGlow.opacity': [{ t: 0, v: 0 }, { t: 0.04, v: 0.35 }, { t: 0.3, v: 0 }],
  },
};
// a detent click: the knob gives a hair and the pointer tip flashes (add layer)
clips.tick = {
  duration: 0.18, loop: 'once',
  tracks: {
    'knobBody.scale': [{ t: 0, v: 0 }, { t: 0.04, v: -0.014, ease: 'outQuad' }, { t: 0.18, v: 0, ease: 'outQuad' }],
    'tickFlash.opacity': [{ t: 0, v: 0 }, { t: 0.04, v: 0.85, ease: 'outQuad' }, { t: 0.18, v: 0 }],
  },
};
// the screen: six constant clips, three shapes at two amplitudes, for two blended states
for (const [name, fn] of Object.entries(waves)) {
  for (const [lvl, amp] of Object.entries(AMP)) {
    const d = wavePath(fn, amp);
    clips[`${name}${lvl === 'loud' ? 'Loud' : 'Quiet'}`] = { duration: 0.05, loop: 'once', tracks: { 'waveLine.d': d, 'waveGlow.d': d, 'waveGlow.opacity': lvl === 'loud' ? 0.32 : 0.2 } };
  }
}

const poses = {
  knobHeld: { 'knobBody.scale': 0.965, 'knobHalo.opacity': 0.6, 'knobShadow.scale': 0.97 },
  demoOn: { 'demoIcon.d': stopIcon, 'demoIcon.fill': C.accent, 'demoIcon.stroke.color': C.accent, 'demoLabel.fill': C.accent },
};

// ---------------------------------------------------------------------------
// The demo phrase (original): semitone above C4, seconds. Each note is held, then a short gap so a
// repeated key visibly lifts and re-strikes.
// ---------------------------------------------------------------------------
const PHRASE = [
  [7, 0.22], [9, 0.22], [12, 0.44], [9, 0.22], [7, 0.22], [4, 0.4],
  [3, 0.1], [4, 0.22], [2, 0.22], [0, 0.22], [2, 0.22], [4, 0.44],
  [7, 0.22], [10, 0.1], [11, 0.22], [12, 0.66],
];
const GAP = 0.05;
const demoStates = {
  off: {},
  count: { onEnter: [{ set: { dk: -1 } }, { emit: 'demoStarted' }] },
  stop: { onEnter: [{ set: { dk: -1, demo: false } }, { emit: 'demoStopped' }] },
};
const demoTransitions = [{ from: 'off', to: 'count', when: 'demo', duration: 0 }];
const playing = ['count'];
PHRASE.forEach(([semi, dur], i) => {
  demoStates[`n${i}`] = { onEnter: [{ set: { dk: semi } }] };
  demoStates[`g${i}`] = { onEnter: [{ set: { dk: -1 } }] };
  playing.push(`n${i}`, `g${i}`);
});
demoTransitions.push({ from: playing, to: 'stop', when: '!demo', duration: 0 });
demoTransitions.push({ from: 'count', to: 'n0', after: 0.12, duration: 0 });
PHRASE.forEach(([, dur], i) => {
  demoTransitions.push({ from: `n${i}`, to: `g${i}`, after: f(dur - GAP), duration: 0 });
  demoTransitions.push({ from: `g${i}`, to: i + 1 < PHRASE.length ? `n${i + 1}` : 'stop', after: GAP, duration: 0 });
});
demoTransitions.push({ from: 'stop', to: 'off', after: 0.05, duration: 0 });

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------
const inputs = {
  tone: { type: 'number', default: 0.2, min: 0, max: 1, smooth: 0.05, note: 'waveform 0 sine .. 0.5 triangle .. 1 saw; the knob sets it in steps of 0.1' },
  demo: { type: 'bool', default: false, note: 'true plays the demo phrase; false stops it (the Demo button toggles it)' },
};
for (const k of KEYS) inputs[k.input] = { type: 'bool', default: false, note: `hold the ${k.name} key down` };
Object.assign(inputs, {
  bed: { type: 'bool', default: false, note: 'internal: the current press started on the keys' },
  turning: { type: 'bool', default: false, note: 'internal: the current press grabbed the knob' },
  pa: { type: 'number', default: 0, note: 'internal: pointer angle around the knob at the last move' },
  knobRaw: { type: 'number', default: 0.2, note: 'internal: unquantised knob position during a drag' },
  detent: { type: 'number', default: 2, note: 'internal: the knob detent (0..10) last set by a drag' },
  ticks: { type: 'number', default: 0, note: 'internal: detent clicks so far (parity drives the tick layer)' },
  hits: { type: 'number', default: 0, note: 'internal: notes struck so far (parity drives the thump layer)' },
  lastKey: { type: 'number', default: -1, note: 'internal: semitone of the last key struck (screen readout)' },
  dk: { type: 'number', default: -1, note: 'internal: the semitone the demo is holding, -1 none' },
  demoPress: { type: 'bool', default: false, note: 'internal: the current press started on the Demo button' },
});

const layers = [];
for (const k of KEYS) {
  const data = { key: k.name, midi: k.midi, semitone: k.semi };
  layers.push({
    name: k.id, initial: 'rest',
    states: {
      rest: {},
      down: { clip: `press${k.id}`, onEnter: [{ set: { lastKey: k.semi, hits: 'hits + 1' } }, { emit: 'noteOn', data }], onExit: [{ emit: 'noteOff', data }] },
      up: { clip: `release${k.id}` },
    },
    transitions: [
      { from: ['rest', 'up'], to: 'down', when: held(k), duration: 0.03 },
      { from: 'down', to: 'up', when: `!(${held(k)})`, duration: 0.03 },
      { from: 'up', to: 'rest', onDone: true, duration: 0 },
    ],
  });
}
layers.push(
  { name: 'voice', initial: 'quiet',
    states: { quiet: {}, sounding: { clip: 'sing' }, release: { clip: 'fade' } },
    transitions: [
      { from: ['quiet', 'release'], to: 'sounding', when: ANY, duration: 0.05 },
      { from: 'sounding', to: 'release', when: `!(${ANY})`, duration: 0.04 },
      { from: 'release', to: 'quiet', onDone: true, duration: 0 },
    ] },
  { name: 'screen', initial: 'quiet',
    states: {
      quiet: { blend: { input: 'tone', clips: [{ clip: 'sineQuiet', at: 0 }, { clip: 'triQuiet', at: 0.5 }, { clip: 'sawQuiet', at: 1 }] } },
      loud: { blend: { input: 'tone', clips: [{ clip: 'sineLoud', at: 0 }, { clip: 'triLoud', at: 0.5 }, { clip: 'sawLoud', at: 1 }] } },
    },
    transitions: [
      { from: 'quiet', to: 'loud', when: 'is("voice", "sounding")', duration: 0.16, ease: 'outBack' },
      { from: 'loud', to: 'quiet', when: '!is("voice", "sounding")', duration: 0.38 },
    ] },
  { name: 'thump', mode: 'add', initial: 'still',
    states: { still: {}, a: { clip: 'thump' }, b: { clip: 'thump' } },
    transitions: [
      { from: ['still', 'b'], to: 'a', when: 'hits % 2 == 1', duration: 0.03 },
      { from: 'a', to: 'b', when: 'hits % 2 == 0', duration: 0.03 },
    ] },
  { name: 'knob', initial: 'free',
    states: { free: { onEnter: [{ set: { turning: false } }] }, held: { pose: 'knobHeld' } },
    transitions: [
      { from: 'free', to: 'held', when: 'turning && pointer.down', duration: 0.08 },
      { from: 'held', to: 'free', when: '!(turning && pointer.down)', duration: 0.2 },
    ] },
  { name: 'tick', mode: 'add', initial: 'still',
    states: { still: {}, a: { clip: 'tick' }, b: { clip: 'tick' } },
    transitions: [
      { from: ['still', 'b'], to: 'a', when: 'ticks % 2 == 1', duration: 0.02 },
      { from: 'a', to: 'b', when: 'ticks % 2 == 0', duration: 0.02 },
    ] },
  { name: 'demoLook', initial: 'off',
    states: { off: {}, on: { pose: 'demoOn' } },
    transitions: [
      { from: 'off', to: 'on', when: 'demo', duration: 0.16 },
      { from: 'on', to: 'off', when: '!demo', duration: 0.22 },
    ] },
  { name: 'demo', initial: 'off', states: demoStates, transitions: demoTransitions },
);

const listeners = [
  // every press: decide what it grabbed (keys, knob, Demo button) from the geometry
  { on: 'pointerdown', do: [{ set: {
    bed: `${KEY_AT} >= 0`, turning: ON_KNOB, pa: ANG, knobRaw: 'tone', detent: 'round(tone * 10)', demoPress: ON_DEMO,
  } }] },
  // knob drag: a detent change sets tone and clicks, then the raw position follows the pointer angle
  { on: 'pointermove', when: `turning && pointer.down && round(${RAW} * 10) != detent`, pass: true,
    do: [{ set: { tone: `round(${RAW} * 10) / 10`, detent: `round(${RAW} * 10)`, ticks: 'ticks + 1' } }, { emit: 'toneChanged' }] },
  { on: 'pointermove', when: 'turning && pointer.down', do: [{ set: { knobRaw: RAW, pa: ANG } }] },
  { on: 'click', target: 'demoWell', do: [{ toggle: 'demo' }] },
  { on: 'pointerup', do: [{ set: { turning: false, demoPress: false } }] },
  // leaving the artboard ends whatever the press was doing; nothing stays held
  { on: 'pointerleave', do: [{ set: { bed: false, turning: false, demoPress: false } }] },
];

const smooth = (T) => ({ smooth: T });
const bindings = [
  { target: 'knobKnurl.rotation', expr: knobAngle, mode: 'set', spring: { stiffness: 520, damping: 30 } },
  { target: 'knobTurn.rotation', expr: knobAngle, mode: 'set', spring: { stiffness: 520, damping: 30 } },
  ...Array.from({ length: 11 }, (_, j) => ({ target: `led${j}.opacity`, expr: `smoothstep(${f(j / 10 - 0.06)}, ${f(j / 10 - 0.01)}, tone)`, mode: 'set', spring: smooth(0.06) })),
  { target: 'waveAmp.scaleX', expr: 'pow(2, -max(lastKey, 0) / 24)', mode: 'set', spring: smooth(0.08) },
  { target: 'nameSine.opacity', expr: '1 - smoothstep(0.205, 0.245, tone)', mode: 'set', spring: smooth(0.04) },
  { target: 'nameTri.opacity', expr: 'smoothstep(0.255, 0.295, tone) * (1 - smoothstep(0.705, 0.745, tone))', mode: 'set', spring: smooth(0.06) },
  { target: 'nameSaw.opacity', expr: 'smoothstep(0.755, 0.795, tone)', mode: 'set', spring: smooth(0.06) },
  { target: 'noteNone.opacity', expr: 'lastKey < 0 ? 0.45 : 0', mode: 'set', spring: smooth(0.04) },
  ...KEYS.map((k) => ({ target: `note${k.id}.opacity`, expr: `lastKey == ${k.semi} ? (is("voice", "quiet") ? 0.45 : 1) : 0`, mode: 'set', spring: smooth(0.04) })),
  { target: 'demoFace.y', expr: 'demoPress && pointer.down ? 2.5 : 0', mode: 'set', spring: smooth(0.025) },
];

const description =
  'Hum-8, a pocket synth seen from the front (640x420): thirteen keys (C4 to C5), a big tone knob with an LED ring, ' +
  'a scope screen, a speaker, a level meter, a power light and a Demo button. It makes no sound itself: a host plays ' +
  'notes from its events. ' +
  'Pointer: press a key and it goes down and stays down while held; slide across the keys to play a run; it comes back ' +
  'with a small bounce on release, on leaving the artboard and on pointerCancel. Drag around the knob (it follows the ' +
  'angle of the drag, relative to where you grabbed it) to turn it through 11 detents, 7:30 to 4:30 o\'clock. ' +
  'Click Demo to play a short phrase on the keys; click again to stop it. ' +
  'Inputs: tone (number 0..1, default 0.2: 0 sine, 0.5 triangle, 1 saw; the screen morphs between them; the knob ' +
  'sets it in steps of 0.1), demo (bool: true plays the phrase, false stops it; it turns itself off at the end), and ' +
  'one bool per key that holds it down from the host: c4 cs4 d4 ds4 e4 f4 fs4 g4 gs4 a4 as4 b4 c5. ' +
  'Events: noteOn and noteOff with data {key, midi, semitone} (e.g. {"key":"E4","midi":64,"semitone":4}) for every ' +
  'key from any source (pointer, host input or demo), so a host plays sound from these two alone; toneChanged when a ' +
  'drag moves the knob to a new detent (read the value with getInput("tone")); demoStarted and demoStopped. ' +
  'Inputs bed, turning, pa, knobRaw, detent, ticks, hits, lastKey, dk and demoPress are internal. ' +
  'Settles (stops drawing) when no key is held and the demo is off.';

const doc = {
  wisp: '0.1',
  name: 'hum-8-synth',
  description,
  artboard: { width: W, height: H, background: C.bg },
  nodes,
  poses,
  clips,
  machine: { inputs, layers, listeners },
  bindings,
};

fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + '\n');
execFileSync(
  process.execPath,
  [path.join(root, 'bin/wisp.mjs'), 'font', 'embed', OUT, '--name', 'ui', '--file', path.join(root, 'test/fixtures/fonts/WispTestSans-Regular.ttf'), '--from-doc'],
  { cwd: root, stdio: 'inherit' },
);

// ---------------------------------------------------------------------------
// Sim scripts
// ---------------------------------------------------------------------------
export const geometry = { KN, WHITE, BLACK, DEMO, KEYS };
const whiteAt = (id) => {
  const k = WHITE.find((w) => w.id === id);
  return [f(k.cx), 345];
};
const blackAt = (id) => {
  const k = BLACK.find((w) => w.id === id);
  return [f(k.cx), 280];
};
const keyAt = (id) => (id.includes('s') ? blackAt(id) : whiteAt(id));
const r3 = (v) => +v.toFixed(3);
// A drag around the knob from angle a0 to a1 (clockwise degrees from 12 o'clock) at radius r.
function knobDrag(steps, t0, a0, a1, dur, { r = 40, up = true, fps = 30 } = {}) {
  steps.push({ at: r3(t0), pointer: polar(KN, r, a0) });
  steps.push({ at: r3(t0 + 0.05), down: polar(KN, r, a0) });
  const n = Math.max(2, Math.round(dur * fps));
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; // ease in-out, like a hand
    steps.push({ at: r3(t0 + 0.1 + dur * u), pointer: polar(KN, r, a0 + (a1 - a0) * e) });
  }
  if (up) steps.push({ at: r3(t0 + 0.15 + dur), up: polar(KN, r, a1) });
  return t0 + 0.15 + dur;
}
function tap(steps, t, id, hold = 0.2) {
  const p = keyAt(id);
  steps.push({ at: r3(t - 0.08), pointer: p });
  steps.push({ at: r3(t), down: p });
  steps.push({ at: r3(t + hold), up: p });
}
function glide(steps, t0, from, to, dur, y = 345, fps = 30) {
  steps.push({ at: r3(t0), pointer: [from, y] });
  steps.push({ at: r3(t0 + 0.04), down: [from, y] });
  const n = Math.round(dur * fps);
  for (let i = 1; i <= n; i++) steps.push({ at: r3(t0 + 0.04 + (dur * i) / n), pointer: [f(from + ((to - from) * i) / n), y] });
  steps.push({ at: r3(t0 + 0.08 + dur), up: [to, y] });
  return t0 + 0.08 + dur;
}
const sortSteps = (steps) => steps.sort((a, b) => a.at - b.at);
// For the recorded tour: glide the pointer between targets instead of teleporting (ease in-out, 30 fps).
function smoothPointer(steps) {
  const out = [];
  let last = null;
  for (const st of steps) {
    const p = st.pointer || st.down || st.up || st.click;
    if (p && last && st.at - last.at > 0.12) {
      const d = Math.hypot(p[0] - last.p[0], p[1] - last.p[1]);
      if (d > 8) {
        const t0 = last.at + 0.02;
        const dur = Math.min(st.at - 0.04 - t0, 0.25 + d / 900);
        const start = st.at - 0.04 - dur;
        const n = Math.max(2, Math.round(dur * 30));
        for (let i = 1; i <= n; i++) {
          const u = i / n;
          const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
          out.push({ at: r3(start + dur * u), pointer: [f(last.p[0] + (p[0] - last.p[0]) * e), f(last.p[1] + (p[1] - last.p[1]) * e)] });
        }
      }
    }
    out.push(st);
    if (p) last = { at: st.at, p };
  }
  return out;
}
const write = (name, script) => fs.writeFileSync(path.join(SIM, name), JSON.stringify(script, null, 1) + '\n');
fs.mkdirSync(SIM, { recursive: true });

// keys: three notes with their events, the pressed look inside 0.1 s, a slide, cancel, leave, host keys
{
  const s = [];
  s.push({ at: 0.1, pointer: [320, 200] });
  tap(s, 0.4, 'C4', 0.3);
  s.push({ at: 0.48, expect: { states: { C4: 'down', voice: 'sounding' }, values: { 'faceC4.y': { gt: 3.5 }, 'glowC4.opacity': { gt: 0.9 } }, events: ['noteOn'] } });
  s.push({ at: 0.85, expect: { states: { C4: 'up' }, events: ['noteOff'] } });
  tap(s, 1.0, 'E4', 0.25);
  s.push({ at: 1.08, expect: { states: { E4: 'down', C4: 'rest' }, values: { lastKey: { eq: 4 }, 'faceE4.y': { gt: 3 } }, events: ['noteOn'] } });
  tap(s, 1.5, 'Fs4', 0.25);
  s.push({ at: 1.58, expect: { states: { Fs4: 'down', F4: 'rest', G4: 'rest' }, values: { lastKey: { eq: 6 } }, events: ['noteOff', 'noteOn'] } });
  s.push({ at: 1.9, expect: { states: { Fs4: 'up' }, events: ['noteOff'] } });
  // slide from C4 to C5 along the white keys: every white key plays in turn
  glide(s, 2.2, 85, 555, 0.9);
  s.push({ at: 2.75, expect: { states: { C4: 'rest' }, values: { lastKey: { gte: 7 } } } });
  s.push({ at: 3.2, expect: { states: { C5: 'up' }, values: { hits: { eq: 11 } } } });
  // a press cancelled by the system releases the key
  s.push({ at: 3.6, pointer: whiteAt('G4') });
  s.push({ at: 3.65, down: whiteAt('G4') });
  s.push({ at: 3.75, expect: { states: { G4: 'down' } } });
  s.push({ at: 3.8, cancel: true });
  s.push({ at: 3.86, expect: { states: { G4: 'up' }, events: ['noteOff'] } });
  // a press that leaves the artboard releases the key; coming back with the button still down plays nothing
  s.push({ at: 4.2, pointer: whiteAt('A4') });
  s.push({ at: 4.25, down: whiteAt('A4') });
  s.push({ at: 4.35, expect: { states: { A4: 'down' } } });
  s.push({ at: 4.4, pointer: null });
  s.push({ at: 4.46, expect: { states: { A4: 'up' }, events: ['noteOff'] } });
  s.push({ at: 4.7, pointer: whiteAt('A4') });
  s.push({ at: 4.8, pointer: whiteAt('B4') });
  s.push({ at: 4.9, expect: { states: { A4: 'rest', B4: 'rest' } } });
  s.push({ at: 5.0, up: whiteAt('B4') });
  // dragging off the keybed onto the body releases, sliding back on plays again
  s.push({ at: 5.3, pointer: whiteAt('D4') });
  s.push({ at: 5.35, down: whiteAt('D4') });
  s.push({ at: 5.5, pointer: [whiteAt('D4')[0], 200] });
  s.push({ at: 5.56, expect: { states: { D4: 'up' } } });
  s.push({ at: 5.7, pointer: whiteAt('D4') });
  s.push({ at: 5.76, expect: { states: { D4: 'down' } } });
  s.push({ at: 5.9, up: whiteAt('D4') });
  // host-held keys (a chord), with the pointer resting elsewhere
  s.push({ at: 6.2, set: { c4: true, e4: true, g4: true } });
  s.push({ at: 6.3, expect: { states: { C4: 'down', E4: 'down', G4: 'down', voice: 'sounding' }, events: ['noteOn'] } });
  s.push({ at: 6.7, set: { c4: false, e4: false, g4: false } });
  s.push({ at: 6.76, expect: { states: { C4: 'up', E4: 'up', G4: 'up' }, events: ['noteOff'] } });
  s.push({ at: 7.6, expect: { settled: true, states: { voice: 'quiet' }, values: { 'meterMask.scaleY': { lt: 0.01 } } } });
  write('synth-keys.sim.json', { seed: 1, until: 7.7, steps: sortSteps(s) });
}

// knob: turn it up across the top, past the end, back down across the top, host-set tone
{
  const s = [];
  s.push({ at: 0.1, pointer: [400, 300] });
  // grab at 10 o'clock (-60) and turn clockwise across 12 to 3 o'clock (+90): +150 deg = +0.556
  let t = knobDrag(s, 0.3, -60, 90, 0.9, { up: false });
  s.push({ at: r3(t - 0.05), expect: { states: { knob: 'held' }, values: { tone: { near: 0.8, tol: 0.001 }, detent: { eq: 8 } }, events: ['toneChanged'] } });
  s.push({ at: r3(t), up: polar(KN, 40, 90) });
  s.push({ at: r3(t + 0.3), expect: { states: { knob: 'free', screen: 'quiet' }, values: { 'led8.opacity': { gt: 0.95 }, 'led9.opacity': { lt: 0.05 }, 'nameSaw.opacity': { gt: 0.9 }, 'knobTurn.rotation': { near: 81, tol: 2 } } } });
  // grab at 6 o'clock-ish (+170) and keep turning clockwise past the bottom (-170): clamps at 1, no jump
  t = knobDrag(s, 1.8, 150, 230, 0.6, { up: false });
  s.push({ at: r3(t - 0.05), expect: { values: { tone: { eq: 1 }, knobRaw: { eq: 1 } } } });
  s.push({ at: r3(t), up: polar(KN, 40, 230) });
  // now turn back counter-clockwise across the top to 9 o'clock: 1 - (90+90... ) = from +60 to -90 is -150 deg
  t = knobDrag(s, 3.0, 60, -90, 1.0, { up: false });
  s.push({ at: r3(t - 0.05), expect: { values: { tone: { near: 0.4, tol: 0.001 } }, events: ['toneChanged'] } });
  s.push({ at: r3(t), up: polar(KN, 40, -90) });
  s.push({ at: r3(t + 0.4), expect: { states: { knob: 'free' }, values: { 'led4.opacity': { gt: 0.95 }, 'led5.opacity': { lt: 0.05 }, 'nameTri.opacity': { gt: 0.9 } } } });
  // a drag that starts off the knob does not turn it
  s.push({ at: 4.9, pointer: [440, 150] });
  s.push({ at: 4.95, down: [440, 150] });
  s.push({ at: 5.1, pointer: [440, 100] });
  s.push({ at: 5.2, pointer: [470, 60] });
  s.push({ at: 5.25, up: [470, 60] });
  s.push({ at: 5.35, expect: { values: { tone: { near: 0.4, tol: 0.001 } } } });
  // host sets tone; a new grab starts from it (sine at 0)
  s.push({ at: 5.5, set: { tone: 0 } });
  s.push({ at: 6.0, expect: { values: { 'led0.opacity': { gt: 0.95 }, 'led1.opacity': { lt: 0.05 }, 'nameSine.opacity': { gt: 0.95 }, 'knobTurn.rotation': { near: -135, tol: 2 } } } });
  t = knobDrag(s, 6.2, 0, 30, 0.4);
  s.push({ at: r3(t + 0.1), expect: { values: { tone: { near: 0.1, tol: 0.001 } } } });
  // turning while a key is held: the screen is loud and morphs
  s.push({ at: 7.2, set: { a4: true } });
  s.push({ at: 7.5, expect: { states: { screen: 'loud', A4: 'down' } } });
  t = knobDrag(s, 7.6, 0, 135, 0.8);
  s.push({ at: r3(t), set: { a4: false } });
  s.push({ at: r3(t + 0.05), expect: { values: { tone: { near: 0.6, tol: 0.001 } } } });
  // leaving the artboard mid-drag lets go; circling back with the button still down turns nothing
  t = knobDrag(s, 9.0, -90, -30, 0.3, { up: false }); // 0.6 + 60/270 = 0.82 -> 0.8
  s.push({ at: r3(t), expect: { states: { knob: 'held' }, values: { tone: { near: 0.8, tol: 0.001 } } } });
  s.push({ at: r3(t + 0.05), pointer: null });
  s.push({ at: r3(t + 0.12), expect: { states: { knob: 'free' } } });
  for (let i = 0; i <= 10; i++) s.push({ at: r3(t + 0.2 + i * 0.03), pointer: polar(KN, 40, -30 - 12 * i) });
  s.push({ at: r3(t + 0.6), expect: { states: { knob: 'free' }, values: { tone: { near: 0.8, tol: 0.001 } } } });
  s.push({ at: r3(t + 0.65), up: polar(KN, 40, -150) });
  // a cancelled press lets go too
  t = knobDrag(s, t + 0.9, 100, 70, 0.25, { up: false }); // 0.8 - 30/270 = 0.69 -> 0.7
  s.push({ at: r3(t), expect: { values: { tone: { near: 0.7, tol: 0.001 } } } });
  s.push({ at: r3(t + 0.05), cancel: true });
  s.push({ at: r3(t + 0.12), expect: { states: { knob: 'free' } } });
  s.push({ at: r3(t + 0.2), pointer: polar(KN, 40, 0) });
  s.push({ at: r3(t + 0.3), expect: { values: { tone: { near: 0.7, tol: 0.001 } } } });
  // a fresh grab at a very different angle moves tone by exactly the new drag, not to where it grabbed
  t = knobDrag(s, t + 0.5, 170, 197, 0.3); // +27 deg = +0.1 -> 0.8
  s.push({ at: r3(t + 0.1), expect: { values: { tone: { near: 0.8, tol: 0.001 } } } });
  s.push({ at: r3(t + 1.0), expect: { settled: true } });
  write('synth-knob.sim.json', { seed: 1, until: r3(t + 1.1), steps: sortSteps(s) });
}

// demo: start with the button, keys go down in order, stop it mid-phrase; then let a host run it to the end
{
  const s = [];
  const [bx, by] = [DEMO.cx, DEMO.cy];
  s.push({ at: 0.1, pointer: [bx, by] });
  s.push({ at: 0.3, down: [bx, by] });
  s.push({ at: 0.36, expect: { values: { 'demoFace.y': { gt: 1.5 } } } });
  s.push({ at: 0.4, up: [bx, by] });
  s.push({ at: 0.5, expect: { states: { demo: 'count', demoLook: 'on' }, values: { demo: { eq: true } }, events: ['demoStarted'] } });
  s.push({ at: 0.65, expect: { states: { G4: 'down' }, events: ['noteOn'] } });
  s.push({ at: 0.9, expect: { states: { A4: 'down', G4: 'up' }, events: ['noteOff', 'noteOn'] } });
  s.push({ at: 1.08, expect: { states: { C5: 'down' } } });
  s.push({ at: 1.12, down: [bx, by] });
  s.push({ at: 1.17, up: [bx, by] });
  s.push({ at: 1.3, expect: { states: { demo: 'off', C5: 'up' }, values: { demo: { eq: false }, dk: { eq: -1 } }, events: ['noteOff', 'demoStopped'] } });
  s.push({ at: 1.5, expect: { states: { demoLook: 'off', A4: 'rest' } } });
  s.push({ at: 2.5, expect: { settled: true } });
  // the host turns it on and lets it finish by itself
  s.push({ at: 2.6, set: { demo: true } });
  s.push({ at: 2.7, expect: { events: ['demoStarted'] } });
  const total = PHRASE.reduce((a, [, d]) => a + d, 0);
  s.push({ at: r3(2.6 + 0.15 + total + 0.2), expect: { states: { demo: 'off' }, values: { demo: { eq: false }, hits: { gte: 19 } }, events: ['demoStopped'] } });
  s.push({ at: r3(2.6 + total + 1.4), expect: { settled: true } });
  write('synth-demo.sim.json', { seed: 1, until: r3(2.6 + total + 1.5), steps: sortSteps(s) });
}

// tour: the GIF. Three notes, a run, the knob up to saw and a few notes, back to triangle, the demo.
{
  const s = [];
  s.push({ at: 0, pointer: [330, 405] });
  s.push({ at: 0.3, pointer: [200, 380] });
  tap(s, 0.7, 'C4', 0.22);
  tap(s, 1.1, 'E4', 0.22);
  tap(s, 1.5, 'G4', 0.4);
  s.push({ at: 1.65, expect: { states: { G4: 'down', screen: 'loud' }, events: ['noteOn'] } });
  let t = glide(s, 2.3, 85, 555, 0.85);
  s.push({ at: r3(t + 0.3), pointer: [500, 230] });
  t = knobDrag(s, t + 0.6, -150, 150, 1.6, { r: 38 });
  s.push({ at: r3(t + 0.1), expect: { values: { tone: { eq: 1 } } } });
  s.push({ at: r3(t + 0.35), pointer: [420, 330] });
  tap(s, t + 0.6, 'A4', 0.3);
  tap(s, t + 1.0, 'C5', 0.5);
  t = t + 1.6;
  s.push({ at: r3(t + 0.2), pointer: [560, 230] });
  t = knobDrag(s, t + 0.45, 120, -10, 1.0, { r: 38 });
  tap(s, t + 0.45, 'Fs4', 0.35);
  s.push({ at: r3(t + 0.62), expect: { states: { Fs4: 'down' }, events: ['noteOn'] } });
  s.push({ at: r3(t + 0.95), pointer: [520, 110] });
  s.push({ at: r3(t + 1.3), pointer: [DEMO.cx - 6, DEMO.cy + 2] });
  s.push({ at: r3(t + 1.5), click: [DEMO.cx - 6, DEMO.cy + 2] });
  s.push({ at: r3(t + 1.6), expect: { states: { demoLook: 'on' }, events: ['demoStarted'] } });
  const total = PHRASE.reduce((a, [, d]) => a + d, 0);
  s.push({ at: r3(t + 2.2), pointer: [500, 120] });
  // stop it with the button during the last, long note: the phrase is heard almost whole
  const lastNote = 0.12 + total - PHRASE.at(-1)[1];
  const stopAt = t + 1.5 + lastNote + 0.3;
  s.push({ at: r3(stopAt - 0.5), pointer: [DEMO.cx - 6, DEMO.cy + 2] });
  s.push({ at: r3(stopAt - 0.04), expect: { states: { C5: 'down', demoLook: 'on' } } });
  s.push({ at: r3(stopAt), click: [DEMO.cx - 6, DEMO.cy + 2] });
  const end = stopAt + 0.3;
  s.push({ at: r3(end), expect: { states: { demo: 'off', C5: 'up' }, events: ['noteOff', 'demoStopped'] } });
  s.push({ at: r3(end + 0.2), pointer: [430, 140] });
  s.push({ at: r3(end + 0.9), expect: { settled: true } });
  write('synth-tour.sim.json', { seed: 1, until: r3(end + 1.0), steps: smoothPointer(sortSteps(s)) });
}
console.log('wrote', path.relative(root, OUT), 'and sim/*.sim.json');
