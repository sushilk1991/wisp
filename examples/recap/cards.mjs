// The five cards of the Orbit recap. Each is a component (SPEC §21) placed once in the deck by
// build.mjs; they share `digits`, `stat`, `orbit`, `ring`, `stack`/`slab` and `bar` from
// components.mjs. A card knows nothing about navigation: the root tells it `show` (play the
// entrance) and `gone` (it is fully covered or collapsed, so reset), plus the numbers.
import { themed, ell, rect, txt, path, grp, inst, k, Enter, enterLayer } from './lib.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

const T = 'tp'; // every card passes its (smoothed) theme axis straight to its children
const cardInputs = (pal) => ({
  show: { type: 'bool', default: false, note: 'true while this card should be on screen: plays the entrance' },
  gone: { type: 'bool', default: false, note: 'true when the card is fully covered or collapsed: resets it for the next visit' },
  tp: { type: 'number', default: 3 * pal, min: 0, max: 14, smooth: 0.24, note: 'theme + 3 * card palette' },
});

function finish(pal, E, parts, { showWhen = 'show', extraLayers = [], listeners = [], inputs = {}, countAfter = 0.5 } = {}) {
  return themed({
    nodes: parts.nodes,
    bindings: parts.bindings || [],
    clips: { ...E.clip('enter'), ...(parts.clips || {}) },
    poses: { hidden: E.pose() },
    machine: {
      inputs: { ...cardInputs(pal), ...inputs },
      layers: [
        enterLayer(E, { showWhen, goneWhen: 'gone' }),
        // `go` is "the entrance has had its beat": counters start here, so numbers do not run
        // while their hero is still fading in. `after` is the beat, in seconds.
        {
          name: 'go', initial: 'off',
          states: { off: {}, wait: {}, on: {} },
          transitions: [
            { from: 'off', to: 'wait', when: 'is("enter", "in")', duration: 0 },
            { from: 'wait', to: 'on', after: countAfter, when: 'is("enter", "in")', duration: 0 },
            { from: ['wait', 'on'], to: 'off', when: '!is("enter", "in")', duration: 0 },
          ],
        },
        ...extraLayers,
      ],
      listeners,
    },
  }, { pals: [pal] });
}

// ── card 0 · books read ───────────────────────────────────────────────────────────────
export function card0() {
  const E = new Enter()
    .pop('halo', { from: 0.55, dur: 1.0, ease: 'outCubic', fade: 0.5 })
    .rise('hiA', { at: 0.12, dy: 20 })
    .rise('hiB', { at: 0.2, dy: 34, dur: 0.6 })
    .pop('orbBack', { at: 0.2, from: 0.45, dur: 0.95, ease: 'outBack' })
    .pop('orbFront', { at: 0.2, from: 0.45, dur: 0.95, ease: 'outBack' })
    .rise('hero', { at: 0.26, dy: 40, dur: 0.75, base: 560 })
    .pop('pill', { at: 1.2, from: 0.5, dur: 0.6 });
  const orbit = (id, front, rx, ry, tilt, speed, phase, kind, s) =>
    inst(id, 'orbit', { rx: String(rx), ry: String(ry), speed: String(speed), phase: String(phase), kind: String(kind), s: String(s), front: front ? '1' : '0', tp: T }, { x: 195, y: 468, rotation: tilt });
  const rings = [[196, 78, -15, 0.8, 0, 0, 1.45], [172, 62, 24, -0.62, 2.3, 1, 1.5], [150, 46, -4, 1.05, 4.2, 2, 1.5]];
  const nodes = [
    rect('bg', 195, 422, 390, 844, { fill: '@bg' }),
    grp('halo', [195, 468], [
      ell('d1', 195, 468, 196, 196, { fill: '@bg2/45' }),
      ell('d2', 195, 468, 150, 150, { fill: '@bg2/70' }),
      ell('d3', 195, 468, 104, 104, { fill: '@bg2' }),
    ]),
    txt('hiA', 'This year, ${name},', [28, 176], 19, { font: 'ui', fill: '@ink/78', maxWidth: 334 }),
    txt('hiB', 'you read', [28, 226], 46, { font: 'display', fill: '@ink' }),
    grp('orbBack', [195, 468], rings.map(([rx, ry, t, sp, ph, kd, sz], i) => orbit(`ob${i}`, false, rx, ry, t, sp, ph, kd, sz))),
    inst('hero', 'stat', { value: 'books', p: 'is("go", "on") ? books : 0', w: 330, cap: 232, gap: 58, lsize: 28, label: 'books', tp: T }, { x: 195, y: 560 }),
    grp('orbFront', [195, 468], rings.map(([rx, ry, t, sp, ph, kd, sz], i) => orbit(`of${i}`, true, rx, ry, t, sp, ph, kd, sz))),
    grp('pill', [195, 702], [
      rect('pillBg', 195, 702, 280, 54, { radius: 27, fill: '@acc' }),
      txt('pillText', 'one every ${365 / max(books, 1):1} days', [195, 709], 19, { font: 'display', align: 'center', fill: '@on' }),
    ]),
  ];
  const bindings = [
    { target: 'halo.scale', expr: '0.014 * sin(time * 0.9)', mode: 'add' },
    { target: 'hero.y', expr: '2.4 * sin(time * 1.3)', mode: 'add' },
  ];
  return finish(0, E, { nodes, bindings }, {
    inputs: {
      name: { type: 'string', default: 'Reader', maxLength: 40 },
      books: { type: 'number', default: 0, min: 0, max: 999 },
    },
    countAfter: 0.55,
  });
}

// ── card 1 · pages as a growing stack ────────────────────────────────────────────────────
export function card1() {
  const E = new Enter()
    .rise('hiA', { at: 0.12, dy: 20 })
    .rise('hero', { at: 0.22, dy: 34, dur: 0.7, base: 284 })
    .fade('stackG', { at: 0.1, dur: 0.4 })
    .pop('moon', { at: 0.1, from: 0.4, dur: 1.0, ease: 'outCubic', fade: 0.5 });
  const gate = 'is("go", "on") ? pages : 0';
  const nodes = [
    rect('bg', 195, 422, 390, 844, { fill: '@bg' }),
    grp('moon', [330, 190], [ell('moonA', 330, 190, 120, 120, { fill: '@bg2/60' }), ell('moonB', 330, 190, 74, 74, { fill: '@bg2' })]),
    grp('stackG', [195, 764], [inst('tower', 'stack', { value: 'pages', p: gate, tp: T }, { x: 195, y: 764 })]),
    txt('hiA', 'You turned', [28, 176], 19, { font: 'ui', fill: '@ink/78' }),
    inst('hero', 'stat', { value: 'pages', p: gate, w: 334, cap: 108, gap: 40, lsize: 26, label: 'pages', tp: T }, { x: 195, y: 284 }),
  ];
  return finish(1, E, { nodes, bindings: [] }, {
    inputs: {
      pages: { type: 'number', default: 0, min: 0, max: 999999 },
    },
    countAfter: 0.5,
  });
}

// ── card 2 · twelve-month bar chart ──────────────────────────────────────────────────────
export function card2() {
  const E = new Enter()
    .rise('hiA', { at: 0.1, dy: 18 })
    .rise('big', { at: 0.18, dy: 40, dur: 0.65 })
    .rise('sub', { at: 0.3, dy: 18 })
    .fade('grid', { at: 0.1, dur: 0.6 });
  const mNames = Array.from({ length: 12 }, (_, i) => `m${i}`);
  const MX = `max(1, ${mNames.join(', ')})`;
  const peakIdx = mNames.reduceRight((acc, m, i) => `${m} >= ${MX} ? ${i} : ${acc}`, '12');
  const BASE = 690;
  const PITCH = 27;
  const X0 = 195 - 5.5 * PITCH;
  const nodes = [
    rect('bg', 195, 422, 390, 844, { fill: '@bg' }),
    ell('blobA', 390, 120, 170, 170, { fill: '@bg2/55' }),
    ell('blobB', 20, 640, 120, 120, { fill: '@bg2/35' }),
    txt('hiA', 'YOUR BEST MONTH', [28, 168], 14, { font: 'display', fill: '@acc', letterSpacing: 2.6 }),
    grp('big', [28, 252], [
      ...MONTHS.map((m, i) => txt(`mn${i}`, m, [28, 244], 62, { font: 'display', fill: '@ink', opacity: 0 })),
      txt('mnNone', '—', [28, 244], 62, { font: 'display', fill: '@ink', opacity: 0 }),
    ]),
    txt('sub', '${max(' + mNames.join(', ') + '):0} books in a single month', [28, 290], 19, { font: 'ui', fill: '@ink/78' }),
    grp('grid', [195, BASE], [
      rect('base', 195, BASE + 1, 336, 2, { radius: 1, fill: '@ink/34' }),
      path('g1', `M 28 ${BASE - 150} H 362`, { fill: null, stroke: { color: '@ink/13', width: 1.5, dash: [4, 7] } }),
      path('g2', `M 28 ${BASE - 300} H 362`, { fill: null, stroke: { color: '@ink/13', width: 1.5, dash: [4, 7] } }),
    ]),
    ...mNames.map((m, i) => inst(`b${i}`, 'bar', { value: m, mx: MX, peak: `${m} >= ${MX} && ${m} > 0 ? 1 : 0`, go: 'go', delay: String(0.3 + i * 0.055), label: INITIALS[i], tp: T }, { x: X0 + i * PITCH, y: BASE })),
    txt('foot', 'books finished per month', [195, 764], 14, { font: 'ui', align: 'center', fill: '@ink/50' }),
  ];
  const bindings = [];
  for (let i = 0; i < 12; i++) {
    bindings.push(
      { target: `mn${i}.opacity`, expr: `(${peakIdx}) == ${i} ? 1 : 0`, mode: 'set', spring: { smooth: 0.1 } },
      { target: `mn${i}.y`, expr: `(${peakIdx}) == ${i} ? 0 : 22`, mode: 'set', spring: { smooth: 0.12 } },
    );
  }
  bindings.push(
    { target: 'mnNone.opacity', expr: `(${peakIdx}) == 12 ? 1 : 0`, mode: 'set', spring: { smooth: 0.1 } },
  );
  return finish(2, E, { nodes, bindings }, {
    inputs: {
      go: { type: 'bool', default: false, note: 'raise the bars (staggered)' },
      ...Object.fromEntries(mNames.map((m, i) => [m, { type: 'number', default: 0, min: 0, max: 999, note: `${MONTHS[i]}` }])),
    },
  });
}

// ── card 3 · longest streak ring ─────────────────────────────────────────────────────────
// Streak milestones: the ring fills toward the next mark above the streak.
export const GOAL = 'streak <= 7 ? 7 : streak <= 14 ? 14 : streak <= 30 ? 30 : streak <= 60 ? 60 : streak <= 100 ? 100 : streak <= 180 ? 180 : streak <= 365 ? 365 : 1000';
export function card3() {
  const E = new Enter()
    .rise('hiA', { at: 0.08, dy: 18 })
    .rise('hiB', { at: 0.16, dy: 28 })
    .rise('hiC', { at: 0.24, dy: 28 })
    .pop('dial', { at: 0.1, from: 0.7, dur: 0.9, ease: 'outCubic', fade: 0.5 })
    .pop('flame', { at: 0.5, from: 0.2, dur: 0.6, rot: -14 })
    .rise('hero', { at: 0.5, dy: 30, dur: 0.7, base: 540 })
    .rise('mile', { at: 1.1, dy: 18 });
  const FLAME = 'M0 -19 C5 -11 12 -6 12 4 C12 12.5 6.5 18.5 0 18.5 C-6.5 18.5 -12 12.5 -12 4 C-12 -1.5 -9 -5 -5.5 -8.5 C-5 -4.5 -3 -2.5 -0.8 -1.4 C-2.4 -8 -1.6 -13.5 0 -19 Z';
  const nodes = [
    rect('bg', 195, 422, 390, 844, { fill: '@bg' }),
    ell('blobA', 0, 700, 190, 190, { fill: '@bg2/50' }),
    txt('hiA', 'LONGEST STREAK', [28, 168], 14, { font: 'display', fill: '@acc', letterSpacing: 2.6 }),
    txt('hiB', 'Nothing', [28, 224], 50, { font: 'display', fill: '@ink' }),
    txt('hiC', 'stopped you.', [28, 278], 50, { font: 'display', fill: '@ink' }),
    grp('dial', [195, 506], [
      ell('ticks', 195, 506, 182, 182, { fill: null, stroke: { color: '@ink/20', width: 3, dash: [1.5, 10.2], cap: 'round' } }),
    ]),
    inst('streakRing', 'ring', { f: `min(streak / (${GOAL}), 1)`, fs: `is("go", "on") ? min(streak / (${GOAL}), 1) : 0`, tp: T }, { x: 195, y: 506, scaleX: 1.34, scaleY: 1.34 }),
    grp('flame', [195, 430], [
      path('flameA', FLAME, { fill: '@acc', x: 195, y: 430 }),
      path('flameB', 'M0 -4 C3 0 6 2.5 6 7 C6 11 3 14 0 14 C-3 14 -6 11 -6 7 C-6 4 -3 2 0 -4 Z', { fill: '@acc2', x: 195, y: 430 }),
    ]),
    inst('hero', 'stat', { value: 'streak', p: 'is("go", "on") ? streak : 0', w: 150, cap: 92, gap: 34, lsize: 21, label: 'days in a row', tp: T }, { x: 195, y: 540 }),
    grp('mile', [195, 722], [
      rect('mileBg', 195, 722, 300, 50, { radius: 25, fill: '@bg2' }),
      txt('mileNext', 'next stop · ${' + GOAL + '} days', [195, 728], 17, { font: 'display', align: 'center', fill: '@ink' }),
      txt('mileHit', '${' + GOAL + '}-day mark reached', [195, 728], 17, { font: 'display', align: 'center', fill: '@hi' }),
    ]),
  ];
  const bindings = [
    { target: 'ticks.rotation', expr: 'time * 3', mode: 'set' },
    { target: 'flame.scale', expr: '0.05 * sin(time * 4.1)', mode: 'add' },
    { target: 'mileNext.opacity', expr: 'streak >= (' + GOAL + ') ? 0 : 1', mode: 'set', spring: { smooth: 0.1 } },
    { target: 'mileHit.opacity', expr: 'streak >= (' + GOAL + ') ? 1 : 0', mode: 'set', spring: { smooth: 0.1 } },
  ];
  return finish(3, E, { nodes, bindings }, {
    inputs: {
      streak: { type: 'number', default: 0, min: 0, max: 9999 },
    },
    countAfter: 0.8,
  });
}

// ── card 4 · the closing card ────────────────────────────────────────────────────────────
export function card4() {
  const E = new Enter()
    .rise('kick', { at: 0.15, dy: 16 })
    .rise('h1', { at: 0.22, dy: 44, dur: 0.6 })
    .rise('h2', { at: 0.3, dy: 44, dur: 0.6 })
    .pop('tag', { at: 0.5, from: 0.7, dur: 0.7, rot: -7 })
    .rise('plate', { at: 0.72, dy: 34 })
    .rise('trio', { at: 0.95, dy: 30 })
    .pop('replay', { at: 1.35, from: 0.6, dur: 0.5 })
    .fade('swatches', { at: 1.5, dur: 0.4 });
  // visible is stepped: the buttons cannot be hit while the card is hidden
  E.track('confetti.rate', [k(0, 0), k(0.5, 0), k(0.56, 80), k(1.2, 80), k(1.26, 0)]);
  E.track('replay.visible', [k(0, false), k(0.05, true, 'hold')]);
  E.track('swatches.visible', [k(0, false), k(0.05, true, 'hold')]);
  const CONF = ['#FF7A59', '#FFD36B', '#7FE0C8', '#B7A4FF', '#FF8FB8', '#FFFFFF'];
  const miniRing = (id, x, f, fs) => inst(id, 'ring', { f, fs, tp: T }, { x, y: 628, scaleX: 0.4, scaleY: 0.4 });
  const stat = (id, x, value, p, label) =>
    inst(id, 'stat', { value, p, w: 56, cap: 27, gap: 62, lsize: 14, label, tp: T }, { x, y: 636 });
  const SW = [['#241A5C', 'Dusk'], ['#F7EBDA', 'Paper'], ['#FFD23F', 'Citrus']];
  const nodes = [
    rect('bg', 195, 422, 390, 844, { fill: '@bg' }),
    ell('blobA', 340, 80, 160, 160, { fill: '@bg2/55' }),
    ell('blobB', 30, 560, 150, 150, { fill: '@bg2/35' }),
    txt('kick', 'THAT’S A WRAP', [28, 166], 14, { font: 'display', fill: '@hi', letterSpacing: 3 }),
    txt('h1', 'What a', [28, 236], 70, { font: 'display', fill: '@ink' }),
    txt('h2', 'year.', [28, 304], 70, { font: 'display', fill: '@acc' }),
    grp('tag', [195, 380], [
      rect('tagBg', 195, 380, 334, 74, { radius: 22, fill: '@acc' }),
      txt('tagLabel', 'A READER NAMED', [195, 361], 10.5, { font: 'display', align: 'center', fill: '@on/70', letterSpacing: 2.2 }),
      txt('tagName', '${name}', [195, 394], 26, { font: 'display', align: 'center', fill: '@on', maxWidth: 298 }),
    ], { rotation: -2 }),
    grp('plate', [195, 480], [
      rect('plateBg', 195, 480, 334, 84, { radius: 20, fill: '@bg2' }),
      rect('plateBook', 62, 480, 30, 46, { radius: 5, fill: '@acc2' }),
      rect('plateSpine', 52, 480, 5, 46, { fill: '@bg/30' }),
      txt('plateLabel', 'BOOK OF THE YEAR', [88, 466], 10.5, { font: 'display', fill: '@hi', letterSpacing: 2 }),
      txt('plateTitle', '${title}', [88, 492], 16, { font: 'display', fill: '@ink', maxWidth: 254 }),
    ]),
    grp('trio', [195, 628], [
      miniRing('r0', 72, 'min(books / 24, 1)', 'is("go", "on") ? min(books / 24, 1) : 0'),
      miniRing('r1', 195, 'min(pages / 10000, 1)', 'is("go", "on") ? min(pages / 10000, 1) : 0'),
      miniRing('r2', 318, `min(streak / (${GOAL}), 1)`, `is("go", "on") ? min(streak / (${GOAL}), 1) : 0`),
      stat('t0', 72, 'books', 'is("go", "on") ? books : 0', 'books'),
      stat('t1', 195, 'pages', 'is("go", "on") ? pages : 0', 'pages'),
      stat('t2', 318, 'streak', 'is("go", "on") ? streak : 0', 'day streak'),
    ]),
    grp('replay', [195, 748], [
      rect('replayBg', 195, 748, 176, 50, { radius: 25, fill: '@acc' }),
      path('replayIcon', 'M-8 -2 A8 8 0 1 1 -3.5 5.5', { fill: null, stroke: { color: '@on', width: 2.6, cap: 'round' }, x: 150, y: 748 }),
      path('replayHead', 'M-12.5 -4.5 L-7.5 -0.5 L-3 -6 Z', { fill: '@on', x: 150, y: 748 }),
      txt('replayText', 'Replay', [204, 754], 18, { font: 'display', align: 'center', fill: '@on' }),
    ]),
    grp('swatches', [195, 802], [
      txt('swLabel', 'Theme', [96, 807], 14, { font: 'ui', align: 'center', fill: '@ink/58' }),
      ...SW.map(([c], i) => ell(`sw${i}`, 168 + i * 40, 802, 12.5, 12.5, { fill: c, stroke: { color: '@ink/45', width: 1.5 } })),
      ell('swPick', 168, 802, 17, 17, { fill: null, stroke: { color: '@ink', width: 2.4 } }),
    ]),
    { id: 'confetti', type: 'emitter', x: 195, y: 40,
      particle: { type: 'rect', cx: 0, cy: 0, width: 7, height: 11, radius: 2, fill: '#FF7A59' },
      colors: CONF, rate: 0, max: 200, life: [1.4, 2.2], speed: [80, 260], angle: [60, 120], spawnX: [-190, 190],
      gravity: [0, 300], drag: 0.6, spin: [-300, 300], scaleOverLife: [1, 0.8], opacityOverLife: [1, 0] },
  ];
  const bindings = [
    { target: 'swPick.x', expr: '40 * theme', mode: 'set', spring: { smooth: 0.1 } },
  ];
  // The buttons answer only while the card is the visible one (`live`): its invisible copy under a
  // collapsing or still-opening wipe must never swallow a tap meant for the card showing.
  const listeners = [
    { on: 'pointerdown', target: 'replay', when: 'live', pass: true, do: [] },
    { on: 'pointerup', target: 'replay', when: 'live', do: [{ emit: 'replay' }] },
    ...[0, 1, 2].flatMap((i) => [
      { on: 'pointerdown', target: `sw${i}`, when: 'live', pass: true, do: [] },
      { on: 'pointerup', target: `sw${i}`, when: 'live', do: [{ emit: `theme${i}` }] },
    ]),
  ];
  return finish(4, E, { nodes, bindings }, {
    inputs: {
      name: { type: 'string', default: 'Reader', maxLength: 40 },
      title: { type: 'string', default: '', maxLength: 48 },
      theme: { type: 'number', default: 0, min: 0, max: 2 },
      live: { type: 'bool', default: false, note: 'true while this is the visible card and its bloom has mostly opened: the buttons answer only then' },
      books: { type: 'number', default: 0, min: 0, max: 999 },
      pages: { type: 'number', default: 0, min: 0, max: 999999 },
      streak: { type: 'number', default: 0, min: 0, max: 9999 },
    },
    listeners,
    countAfter: 1.05,
  });
}
