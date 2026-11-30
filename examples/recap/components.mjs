// Reusable components for the Orbit recap. Each returns a plain component definition (SPEC §21);
// `themed()` adds the `tp` input and the colour blend. Colours are "@role" strings.
import { themed, ell, rect, txt, path, grp, inst, k, num, Enter, enterLayer } from './lib.mjs';

// Inter Bold digit advance / comma advance, in em (measured from the embedded subset).
export const DIGIT_EM = 0.665;
export const COMMA_EM = 0.264;
const COMMA_CELLS = COMMA_EM / DIGIT_EM; // a comma takes 0.4 of a digit cell

// ── digits: a tabular odometer ─────────────────────────────────────────────────────
// Every digit sits in its own fixed-pitch cell, so a "1" never narrows the number and the digits
// never jump as it counts. Cells are laid out from the *target's* digit count `D`, so size and
// position are stable during a count-up and spring to the new layout when the target changes.
// Baseline centre is the instance origin.
export function digitsComponent() {
  const N = 6;
  const nodes = [];
  const bindings = [];
  const cw = `min(cap * ${DIGIT_EM}, w / (D + (D > 3 ? ${COMMA_CELLS} : 0)))`;
  const half = `((D + (D > 3 ? ${COMMA_CELLS} : 0)) * (${cw}) / 2)`;
  for (let i = 0; i < N; i++) {
    nodes.push(txt(`d${i}`, `\${floor(n / ${10 ** i}) % 10}`, [0, 0], 120, { font: 'display', align: 'center', fill: '@ink' }));
    const xi = `${half} - ${i + 0.5} * (${cw}) - ${i >= 3 ? `${COMMA_CELLS} * (${cw})` : '0'}`;
    // places the count has not reached yet stay on the dial as faint zeros, like a mechanical counter
    const vis = i === 0 ? `(D > 0 ? 1 : 0)` : `(D > ${i} ? (n >= ${10 ** i} ? 1 : 0.2) : 0)`;
    bindings.push(
      { target: `d${i}.x`, expr: xi, mode: 'set', spring: { smooth: 0.14 } },
      { target: `d${i}.size`, expr: `(${cw}) / ${DIGIT_EM}`, mode: 'set', spring: { smooth: 0.14 } },
      { target: `d${i}.opacity`, expr: vis, mode: 'set', spring: { smooth: 0.07 } },
      { target: `d${i}.scale`, expr: `0.85 + 0.15 * ${vis}`, mode: 'set', spring: { smooth: 0.09 } },
    );
  }
  nodes.push(txt('comma', ',', [0, 0], 120, { font: 'display', align: 'center', fill: '@ink' }));
  bindings.push(
    { target: 'comma.x', expr: `${half} - 3 * (${cw}) - ${COMMA_CELLS / 2} * (${cw})`, mode: 'set', spring: { smooth: 0.14 } },
    { target: 'comma.size', expr: `(${cw}) / ${DIGIT_EM}`, mode: 'set', spring: { smooth: 0.14 } },
    { target: 'comma.opacity', expr: `(D > 3 ? (n >= 1000 ? 1 : 0.2) : 0)`, mode: 'set', spring: { smooth: 0.07 } },
  );
  return themed({
    nodes,
    bindings,
    machine: {
      inputs: {
        n: { type: 'number', default: 0, min: 0, max: 999999, note: 'the integer to show' },
        D: { type: 'number', default: 1, min: 1, max: 6, note: 'digit count of the final value; fixes the layout' },
        w: { type: 'number', default: 300, min: 40, max: 390, note: 'px available for the number' },
        cap: { type: 'number', default: 200, min: 12, max: 320, note: 'largest font size in px' },
      },
      layers: [],
    },
  }, { pals: [0, 1, 2, 3, 4] });
}

// ── stat: count-up number with a caption ───────────────────────────────────────────
// `value` is the target; `p` is the same number on a smoothed input that the card feeds with
// `value` while its entrance has played and 0 otherwise, so the count-up is a critically damped glide
// that lands exactly: within 0.4% of the target the display snaps to it. The stack and the ring
// declare the same smoothing, so given the same target they trace the same curve.
export function statComponent() {
  const D = `(value >= 100000 ? 6 : value >= 10000 ? 5 : value >= 1000 ? 4 : value >= 100 ? 3 : value >= 10 ? 2 : 1)`;
  return themed({
    nodes: [
      inst('num', 'digits', {
        n: 'abs(value - p) < max(0.5, value * 0.004) ? value : round(p)',
        D,
        w: 'w',
        cap: 'cap',
        tp: 'tp',
      }),
      txt('lab', '${label}', [0, 0], 18, { font: 'ui', align: 'center', fill: '@ink/72' }),
    ],
    bindings: [
      { target: 'lab.y', expr: 'gap', mode: 'set' },
      { target: 'lab.size', expr: 'lsize', mode: 'set' },
    ],
    machine: {
      inputs: {
        value: { type: 'number', default: 0, min: 0, max: 999999 },
        p: { type: 'number', default: 0, min: 0, max: 999999, smooth: 0.34, note: 'the same number; the engine smooths it, so it glides' },
        w: { type: 'number', default: 300, min: 40, max: 390 },
        cap: { type: 'number', default: 200, min: 12, max: 320 },
        gap: { type: 'number', default: 40 },
        lsize: { type: 'number', default: 18 },
        label: { type: 'string', default: '', maxLength: 28 },
      },
      layers: [{
        // the number gives a small settle bump the moment the count lands (and again after a restage)
        name: 'settle', initial: 'counting',
        states: { counting: {}, landed: { clip: 'pop' } },
        transitions: [
          { from: 'counting', to: 'landed', when: 'value > 0 && abs(value - p) < max(0.5, value * 0.004)', duration: 0 },
          { from: 'landed', to: 'counting', when: 'value == 0 || abs(value - p) >= max(0.5, value * 0.004)', duration: 0.2 },
        ],
      }],
    },
    clips: {
      pop: {
        duration: 0.5, loop: 'once',
        tracks: {
          'num.scaleX': [k(0, 1), k(0.1, 1.055, 'outQuad'), k(0.5, 1, 'outBack')],
          'num.scaleY': [k(0, 1), k(0.1, 1.055, 'outQuad'), k(0.5, 1, 'outBack')],
        },
      },
    },
  }, { pals: [0, 1, 2, 3, 4] });
}

const ALL_PALS = { pals: [0, 1, 2, 3, 4] };
const TAU = 6.2832;

// ── orbit: a tilted ring with one satellite, drawn as a back half and a front half ─────
// Place it twice with the same rx/ry/speed/phase: once behind the hero number (`front: 0`, draws
// the ring and the satellite while it is on the far side) and once in front (`front: 1`, draws the
// satellite only while it is on the near side). Tilt with the instance's `rotation`.
export function orbitComponent() {
  const a = '(time * speed + phase)';
  const s = `sin${a}`;
  return themed({
    nodes: [
      ell('ring', 0, 0, 100, 30, { fill: null, stroke: { color: '@ink/26', width: 1.6, dash: [2, 7], cap: 'round' } }),
      grp('sat', [0, 0], [
        grp('book', [0, 0], [
          rect('bk', 0, 0, 22, 29, { radius: 4.5, fill: '@acc' }),
          rect('bkp', 3.5, 0, 12, 23, { radius: 2, fill: '@paper' }),
          rect('bks', -8, 0, 3, 29, { fill: '@ink/30' }),
        ]),
        path('star', 'M0 -13 C1.6 -4 4 -1.6 13 0 C4 1.6 1.6 4 0 13 C-1.6 4 -4 1.6 -13 0 C-4 -1.6 -1.6 -4 0 -13 Z', { fill: '@acc2' }),
        grp('dot', [0, 0], [ell('dotA', 0, 0, 6.5, 6.5, { fill: '@acc3' }), ell('dotB', -1.8, -1.8, 2, 2, { fill: '@paper/70' })]),
      ]),
    ],
    bindings: [
      { target: 'ring.rx', expr: 'rx', mode: 'set' },
      { target: 'ring.ry', expr: 'ry', mode: 'set' },
      { target: 'ring.opacity', expr: 'front ? 0 : 1', mode: 'set' },
      { target: 'sat.x', expr: `rx * cos${a}`, mode: 'set' },
      { target: 'sat.y', expr: `ry * ${s}`, mode: 'set' },
      { target: 'sat.opacity', expr: `front ? smoothstep(-0.1, 0.22, ${s}) : 1 - smoothstep(-0.22, 0.1, ${s})`, mode: 'set' },
      { target: 'sat.scale', expr: `s * (0.84 + 0.24 * ${s})`, mode: 'set' },
      { target: 'sat.rotation', expr: `18 * ${s} + 8 * cos${a}`, mode: 'set' },
      { target: 'book.opacity', expr: 'kind == 0 ? 1 : 0', mode: 'set' },
      { target: 'star.opacity', expr: 'kind == 1 ? 1 : 0', mode: 'set' },
      { target: 'dot.opacity', expr: 'kind == 2 ? 1 : 0', mode: 'set' },
    ],
    machine: {
      inputs: {
        rx: { type: 'number', default: 100, min: 10, max: 400 },
        ry: { type: 'number', default: 30, min: 4, max: 300 },
        speed: { type: 'number', default: 1, min: -6, max: 6, note: 'radians per second; negative orbits the other way' },
        phase: { type: 'number', default: 0 },
        s: { type: 'number', default: 1, min: 0.3, max: 3, note: 'satellite size' },
        kind: { type: 'number', default: 0, min: 0, max: 2, note: '0 book, 1 sparkle, 2 dot' },
        front: { type: 'bool', default: false },
      },
      layers: [],
    },
  }, ALL_PALS);
}

// ── ring: a progress ring with a comet riding its head ───────────────────────────────
// `f` is the target (0..1) and `fs` the same number on a smoothed input (same time constant as a
// stat's count); the arc trim, the comet and the sparks all read `fs`, so they never disagree. Radius 100, stroke 22, centred on
// the origin; scale the instance to size it (a stroke scales with it).
export function ringComponent() {
  const R = 100;
  const SW = 22;
  const hx = `${R} * sin(${TAU} * fs)`;
  const hy = `${-R} * cos(${TAU} * fs)`;
  return themed({
    nodes: [
      ell('track', 0, 0, R, R, { fill: null, stroke: { color: '@ink/16', width: SW } }),
      path('arc', `M 0 ${-R} A ${R} ${R} 0 1 1 -0.01 ${-R} Z`, { fill: null, stroke: { color: '@acc', width: SW, cap: 'round', trimEnd: 0 } }),
      ell('glow', 0, 0, 30, 30, { fill: { type: 'radial', cx: 0, cy: 0, r: 30, stops: [{ offset: 0, color: '@acc2/60' }, { offset: 1, color: '@acc2/0' }] } }),
      ell('head', 0, 0, 7.5, 7.5, { fill: '@acc2' }),
      { id: 'sparks', type: 'emitter', x: 0, y: 0,
        particle: { type: 'ellipse', cx: 0, cy: 0, rx: 2.6, ry: 2.6, fill: '#FFE9A8' },
        rate: 0, max: 36, life: [0.35, 0.8], speed: [14, 46], angle: [0, 360], gravity: [0, 0], drag: 1.4,
        scaleOverLife: [1, 0.2], opacityOverLife: [1, 0] },
    ],
    bindings: [
      { target: 'arc.stroke.trimEnd', expr: 'clamp(fs, 0, 1)', mode: 'set' },
      { target: 'arc.opacity', expr: 'smoothstep(0, 0.012, fs)', mode: 'set' },
      { target: 'head.x', expr: hx, mode: 'set' }, { target: 'head.y', expr: hy, mode: 'set' },
      { target: 'glow.x', expr: hx, mode: 'set' }, { target: 'glow.y', expr: hy, mode: 'set' },
      { target: 'head.opacity', expr: 'smoothstep(0.004, 0.03, fs)', mode: 'set' },
      { target: 'glow.opacity', expr: 'smoothstep(0.004, 0.03, fs)', mode: 'set' },
      { target: 'sparks.x', expr: hx, mode: 'set' }, { target: 'sparks.y', expr: hy, mode: 'set' },
      { target: 'sparks.rate', expr: 'f - fs > 0.006 && fs > 0.01 ? 30 : 0', mode: 'set' },
    ],
    machine: {
      inputs: {
        f: { type: 'number', default: 0, min: 0, max: 1, note: 'target fraction' },
        fs: { type: 'number', default: 0, min: 0, max: 1, smooth: 0.34, note: 'the same fraction; the engine smooths it, so it glides' },
      },
      layers: [],
    },
  }, ALL_PALS);
}

// ── slab: one book lying flat in the page stack ───────────────────────────────────────
// Authored 260 wide and 40 tall with its base on y = 0. `on` drops it in (fall, squash, settle);
// `tone` picks one of four cover colours.
export function slabComponent() {
  const land = {
    duration: 0.72, loop: 'once',
    tracks: {
      'sq.y': [k(0, -430), k(0.3, 0, 'inCubic'), k(0.42, -9, 'outQuad'), k(0.54, 0, 'inQuad')],
      'sq.scaleY': [k(0, 1.1), k(0.3, 1.1), k(0.345, 0.76, 'outQuad'), k(0.46, 1.06, 'outBack'), k(0.6, 1, 'inOutSine')],
      'sq.scaleX': [k(0, 0.94), k(0.3, 0.94), k(0.345, 1.1, 'outQuad'), k(0.46, 0.98, 'outBack'), k(0.6, 1, 'inOutSine')],
      'sq.opacity': [k(0, 0), k(0.07, 1, 'outSine')],
    },
  };
  return themed({
    nodes: [
      grp('sq', [0, 0], [
        rect('c0', 0, -20, 260, 40, { radius: 7, fill: '@acc' }),
        rect('c1', 0, -20, 260, 40, { radius: 7, fill: '@acc2' }),
        rect('c2', 0, -20, 260, 40, { radius: 7, fill: '@acc3' }),
        rect('c3', 0, -20, 260, 40, { radius: 7, fill: '@ink/88' }),
        rect('spine', -112, -20, 8, 40, { fill: '@bg/28' }),
        rect('band', -26, -20, 104, 11, { radius: 4, fill: '@bg/34' }),
        rect('edge', 108, -20, 34, 28, { radius: 4, fill: '@paper' }),
        rect('edgeL1', 108, -26, 24, 2, { radius: 1, fill: '@bg/30' }),
        rect('edgeL2', 108, -19, 24, 2, { radius: 1, fill: '@bg/30' }),
        rect('edgeL3', 108, -12, 24, 2, { radius: 1, fill: '@bg/30' }),
      ]),
    ],
    bindings: [0, 1, 2, 3].map((i) => ({ target: `c${i}.opacity`, expr: `tone == ${i} ? 1 : 0`, mode: 'set' })),
    poses: { off: { 'sq.y': -430, 'sq.scaleY': 1.1, 'sq.scaleX': 0.94, 'sq.opacity': 0 } },
    clips: { land },
    machine: {
      inputs: {
        on: { type: 'bool', default: false },
        tone: { type: 'number', default: 0, min: 0, max: 3 },
      },
      layers: [{
        name: 'drop', initial: 'off',
        states: { off: { pose: 'off' }, on: { clip: 'land' } },
        transitions: [
          { from: 'off', to: 'on', when: 'on', duration: 0 },
          { from: 'on', to: 'off', when: '!on', duration: 0.3 },
        ],
      }],
    },
  }, { pals: [1] });
}

// ── stack: the page tower ──────────────────────────────────────────────────────────────
// One slab per ~600 pages (1..18). Slab k drops when the displayed page count `c` passes
// k+1 / n of the target, so the tower grows in step with the number. Slab height shrinks as the
// count rises, so the tower always fits its 380 px of room. Origin: centre of the shelf top.
export function stackComponent() {
  const MAX = 18;
  const LANDED = '(abs(value - p) < max(0.5, value * 0.004) ? value : round(p))';
  const n = 'clamp(round(value / 600), 1, 18)';
  const h = `clamp(372 / ${n}, 20, 56)`;
  const nodes = [
    ell('shadow', 0, 10, 176, 13, { fill: '#00000030' }),
    rect('shelf', 0, 7, 312, 14, { radius: 7, fill: '@ink/34' }),
  ];
  const tower = [];
  const bindings = [];
  const inputs = {};
  for (let i = 0; i < MAX; i++) {
    const jit = ((i * 37) % 23) - 11; // deterministic hand-stacked wobble
    const rot = (((i * 53) % 31) - 15) / 10;
    const sx = 0.86 + ((i * 29) % 21) / 100;
    tower.push(inst(`s${i}`, 'slab', { on: `${i} < ${n} && ${LANDED} >= ${i + 1} / ${n} * value ? 1 : 0`, tone: String((i * 3 + 1) % 4), tp: 'tp' }, { x: jit, rotation: rot, scaleX: sx }));
    bindings.push(
      { target: `s${i}.y`, expr: `${-i} * (${h})`, mode: 'set', spring: { smooth: 0.28 } },
      { target: `s${i}.scaleY`, expr: `(${h}) / 40`, mode: 'set', spring: { smooth: 0.28 } },
    );
  }
  nodes.push(grp('tower', [0, 0], tower));
  bindings.push({ target: 'tower.rotation', expr: `0.55 * sin(time * 0.9) * clamp(value / 8000, 0.25, 1)`, mode: 'set' });
  return themed({
    nodes, bindings,
    machine: {
      inputs: {
        value: { type: 'number', default: 0, min: 0, max: 999999, note: 'target page count' },
        p: { type: 'number', default: 0, min: 0, max: 999999, smooth: 0.34, note: 'the same page count on a smoothed input (feed it exactly like the stat)' },
      },
      layers: [],
    },
  }, { pals: [1] });
}

// ── bar: one month of the chart ──────────────────────────────────────────────────────────
// Bottom-anchored, 16 px wide, up to 300 px tall. The height is a spring with a little overshoot;
// `delay` staggers the rise after `go` turns true.
export function barComponent() {
  const HMAX = 300;
  const T = `(is("grow", "up") ? max(value / max(mx, 1) * ${HMAX}, 9) : 9)`;
  const spring = { stiffness: 170, damping: 14 };
  return themed({
    nodes: [
      rect('body', 0, -4.5, 16, 9, { radius: 8, fill: '@acc' }),
      rect('hot', 0, -4.5, 16, 9, { radius: 8, fill: '@acc2', opacity: 0 }),
      txt('val', '${value:0}', [0, 0], 12.5, { font: 'display', align: 'center', fill: '@ink', opacity: 0 }),
      txt('mon', '${label}', [0, 27], 13, { font: 'ui', align: 'center', fill: '@ink/70' }),
      { id: 'crown', type: 'emitter', x: 0, y: -300,
        particle: { type: 'path', d: 'M0 -5 C0.8 -1.8 1.8 -0.8 5 0 C1.8 0.8 0.8 1.8 0 5 C-0.8 1.8 -1.8 0.8 -5 0 C-1.8 -0.8 -0.8 -1.8 0 -5 Z', fill: '#FFE9A8' },
        rate: 0, max: 64, life: [0.5, 0.9], speed: [40, 110], angle: [235, 305], gravity: [0, 160], spin: [-90, 90],
        scaleOverLife: [1, 0.3], opacityOverLife: [1, 0] },
    ],
    bindings: [
      { target: 'body.height', expr: T, mode: 'set', spring },
      { target: 'body.cy', expr: `-(${T}) / 2`, mode: 'set', spring },
      { target: 'body.radius', expr: `min(8, (${T}) / 2)`, mode: 'set', spring },
      { target: 'hot.height', expr: T, mode: 'set', spring },
      { target: 'hot.cy', expr: `-(${T}) / 2`, mode: 'set', spring },
      { target: 'hot.radius', expr: `min(8, (${T}) / 2)`, mode: 'set', spring },
      { target: 'hot.opacity', expr: 'peak ? 1 : 0', mode: 'set', spring: { smooth: 0.1 } },
      { target: 'val.y', expr: '-prop("body.height") - 11', mode: 'set' },
      { target: 'val.opacity', expr: 'value > 0 ? smoothstep(26, 70, prop("body.height")) : 0', mode: 'set' },
      { target: 'crown.y', expr: '-prop("body.height") - 4', mode: 'set' },
      { target: 'crown.rate', expr: 'peak ? 1 : 0', mode: 'mul' },
    ],
    clips: { bloom: { duration: 0.9, loop: 'once', tracks: { 'crown.rate': [k(0, 0), k(0.35, 0), k(0.4, 70), k(0.62, 70), k(0.67, 0)] } } },
    machine: {
      inputs: {
        value: { type: 'number', default: 0, min: 0, max: 999 },
        mx: { type: 'number', default: 1, min: 1, max: 999, note: 'the chart maximum (>= 1)' },
        peak: { type: 'bool', default: false },
        go: { type: 'bool', default: false },
        delay: { type: 'number', default: 0, min: 0, max: 3 },
        label: { type: 'string', default: '', maxLength: 3 },
      },
      layers: [{
        name: 'grow', initial: 'down',
        states: { down: {}, queued: {}, up: { clip: 'bloom' } },
        transitions: [
          { from: 'down', to: 'queued', when: 'go', duration: 0 },
          { from: 'queued', to: 'up', when: 'go && state.time >= delay', duration: 0 },
          { from: ['queued', 'up'], to: 'down', when: '!go', duration: 0 },
        ],
      }],
    },
  }, { pals: [2] });
}

// ── chrome: story progress, wordmark and the tap hint ─────────────────────────────────────
export function chromeComponent() {
  const SEG = (350 - 4 * 6) / 5;
  const nodes = [];
  const bindings = [];
  for (let i = 0; i < 5; i++) {
    const x0 = 20 + i * (SEG + 6);
    nodes.push(rect(`t${i}`, x0 + SEG / 2, 62, SEG, 4, { radius: 2, fill: '@ink/22' }));
    nodes.push(grp(`g${i}`, [x0, 62], [rect(`f${i}`, x0 + SEG / 2, 62, SEG, 4, { radius: 2, fill: '@ink' })]));
    bindings.push({ target: `g${i}.scaleX`, expr: `card >= ${i} ? 1 : 0`, mode: 'set', spring: { smooth: 0.2 } });
  }
  nodes.push(
    ell('logoRing', 36, 98, 9, 9, { fill: null, stroke: { color: '@ink', width: 2.4 } }),
    ell('logoDot', 36, 98, 3.4, 3.4, { fill: '@acc2' }),
    txt('wordmark', 'orbit', [52, 104], 19, { font: 'display', fill: '@ink', letterSpacing: -0.2 }),
    txt('year', '2026', [362, 104], 15, { font: 'ui', align: 'right', fill: '@ink/62' }),
    grp('hint', [195, 806], [
      txt('hintText', 'Tap to continue', [195, 806], 15, { font: 'ui', align: 'center', fill: '@ink/58' }),
    ]),
    // a ripple where the viewer pressed: instant feedback, above every card
    grp('rip', [0, 0], [
      ell('ripFill', 0, 0, 38, 38, { fill: '@ink/10' }),
      ell('ripRing', 0, 0, 38, 38, { fill: null, stroke: { color: '@ink/55', width: 2.5 } }),
    ]),
  );
  bindings.push(
    { target: 'hint.opacity', expr: 'card < 4 ? 1 : 0', mode: 'set', spring: { smooth: 0.18 } },
    { target: 'hint.y', expr: '3 * sin(time * 3.2)', mode: 'set' },
    { target: 'logoDot.x', expr: '9 * cos(time * 1.6)', mode: 'add' },
    { target: 'logoDot.y', expr: '9 * sin(time * 1.6)', mode: 'add' },
    { target: 'rip.x', expr: 'tx', mode: 'set' },
    { target: 'rip.y', expr: 'ty', mode: 'set' },
  );
  return themed({
    nodes, bindings,
    machine: {
      inputs: {
        card: { type: 'number', default: 0, min: 0, max: 4 },
        tp: { type: 'number', default: 0, min: 0, max: 14, smooth: 0.22 },
        tx: { type: 'number', default: 195, note: 'where the last press began' },
        ty: { type: 'number', default: 422 },
        press: { type: 'trigger', note: 'fires when a press begins' },
      },
      layers: [{
        name: 'tap', initial: 'idle',
        states: { idle: { pose: 'quiet' }, ping: { clip: 'ping' } },
        transitions: [
          { from: 'idle', to: 'ping', when: 'press', duration: 0.05 },
          { from: 'ping', to: 'idle', onDone: true, duration: 0.05 },
        ],
      }],
    },
    poses: { quiet: { 'rip.opacity': 0, 'rip.scaleX': 0.3, 'rip.scaleY': 0.3, 'rip.visible': false } },
    clips: {
      ping: {
        duration: 0.5, loop: 'once',
        tracks: {
          'rip.scaleX': [k(0, 0.3), k(0.5, 1.3, 'outCubic')],
          'rip.scaleY': [k(0, 0.3), k(0.5, 1.3, 'outCubic')],
          'rip.opacity': [k(0, 0), k(0.05, 0.9, 'outSine'), k(0.5, 0, 'outSine')],
          'rip.visible': [k(0, true)],
        },
      },
    },
  }, { pals: [0] });
}
