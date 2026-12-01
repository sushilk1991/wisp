/**
 * Builds the Wisp line-icon set from one component source per icon.
 *
 *   node examples/icons/build.mjs
 *
 * Writes:
 *   icon-set.wisp.json          all twelve icons as components on one 4×3 grid with labels
 *   icon-set.sim.json           the tour: hover and press every icon, toggle the stateful ones twice
 *   icon-set-host.sim.json      the same icons driven by the host only (triggers + micLevel)
 *   icon-set-demo.sim.json      the ~16 s demo that record-media.mjs turns into docs/media/icons.gif
 *   icons/<name>.wisp.json      one 64×64 document per icon (48-px icon, component inlined at the root)
 *   icons/<name>.sim.json       pointer script per icon (hover, press, leave, back to rest)
 *   icons/<name>-host.sim.json  host script per icon (trigger / bool / level, no pointer)
 *
 * Every icon is drawn with strokes on a 24-unit grid (1.75 stroke, round caps and joins) and takes
 * its colour from two palette entries, `ink` and `accent`. Each has the same four-step grammar:
 * rest → hover (a small preview on an additive layer) → press (a squash within one frame, then the
 * full move on release) → done (one-shots return exactly to rest; stateful icons hold until pressed
 * again).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, '../..');
mkdirSync(join(DIR, 'icons'), { recursive: true });

// ── Design tokens ────────────────────────────────────────────────────────────────────────────
export const PALETTE = {
  ink: '#1F2330', // every line; hosts on dark pages set it light (#ECEEF4)
  accent: '#FF5D3A', // the one accent: glints, fills, checks, level bars
};
const SET_PALETTE = {
  ...PALETTE,
  label: '#8A8F9C', // mid grey that reads on light and dark
  tile: '#8A8F9C38', // hover tile: 22% grey on either surface (×0.6 on hover, full while pressed)
};
const SW = 1.75; // stroke weight on the 24 grid
const HIT_FILL = '#80808001'; // hit area: alpha 1/255 is invisible, but a fully transparent paint is L214

const r3 = (n) => Math.round(n * 1000) / 1000;
const pt = (x, y) => `${r3(x)} ${r3(y)}`;
const rad = (deg) => (deg * Math.PI) / 180;
const k = (t, v, ease) => (ease ? { t, v, ease } : { t, v });

const line = (color = '$ink', extra = {}) => ({ color, width: SW, cap: 'round', join: 'round', ...extra });
const path = (id, d, extra = {}) => ({ id, type: 'path', d, stroke: line(), ...extra });
const group = (id, origin, children, extra = {}) => ({ id, type: 'group', origin, children, ...extra });

/** Circular arc from a0 to a1 (degrees, clockwise on screen) as n cubic segments, without the M. */
function arcCubics(cx, cy, r, a0, a1, n) {
  const out = [];
  const step = (a1 - a0) / n;
  const h = (4 / 3) * Math.tan(rad(step) / 4) * r;
  for (let i = 0; i < n; i++) {
    const s = rad(a0 + step * i);
    const e = rad(a0 + step * (i + 1));
    const p0 = [cx + r * Math.cos(s), cy + r * Math.sin(s)];
    const p3 = [cx + r * Math.cos(e), cy + r * Math.sin(e)];
    const c1 = [p0[0] - h * Math.sin(s), p0[1] + h * Math.cos(s)];
    const c2 = [p3[0] + h * Math.sin(e), p3[1] - h * Math.cos(e)];
    out.push(`C${pt(...c1)} ${pt(...c2)} ${pt(...p3)}`);
  }
  return out.join(' ');
}
const polar = (cx, cy, r, a) => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];
const arcPath = (cx, cy, r, a0, a1, n = 1) => `M${pt(...polar(cx, cy, r, a0))} ${arcCubics(cx, cy, r, a0, a1, n)}`;

// ── Icons ────────────────────────────────────────────────────────────────────────────────────
// Each icon: { name, label, art: node[], clips, peek | peekOff/peekOn (additive poses),
//              play (one-shot clip name) | toggle {input, default, on (expr), setOn, setOff, ...},
//              inputs?, bindings?, note }

/** search — the lens leans in on hover; on press it sweeps across and a glint wipes the glass. */
function search() {
  const glint = arcPath(10.5, 10.5, 3.6, 200, 265);
  return {
    name: 'search',
    label: 'search',
    note: 'One-shot. Press sweeps the lens across and back while a glint wipes the glass.',
    art: [
      group('glass', [12, 12], [
        { id: 'lens', type: 'ellipse', cx: 10.5, cy: 10.5, rx: 6.25, ry: 6.25, stroke: line() },
        path('handle', 'M15.1 15.1 L20 20'),
        path('glint', glint, { stroke: line('$accent', { width: 1.5, trimEnd: 0 }) }),
      ]),
    ],
    peek: { 'glass.rotation': -10, 'glass.x': -0.5, 'glass.y': -0.5 },
    clips: {
      play: {
        duration: 0.32, loop: 'once',
        tracks: {
          'glass.x': [k(0, 0), k(0.06, -1, 'inOutSine'), k(0.18, 2.2, 'outCubic'), k(0.32, 0, 'outBack')],
          'glass.y': [k(0, 0), k(0.06, 0.6, 'inOutSine'), k(0.18, -1.2, 'outCubic'), k(0.32, 0, 'outBack')],
          'glass.rotation': [k(0, 0), k(0.06, -6, 'inOutSine'), k(0.18, 10, 'outCubic'), k(0.32, 0, 'outBack')],
          'glass.scale': [k(0, 1), k(0.06, 0.94), k(0.18, 1.08, 'outCubic'), k(0.32, 1, 'inOutSine')],
          'glint.stroke.trimEnd': [k(0, 0), k(0.08, 0), k(0.2, 1, 'outCubic')],
          'glint.stroke.trimStart': [k(0, 0), k(0.16, 0), k(0.3, 1, 'inOutSine')],
        },
      },
    },
    play: 'play',
  };
}

/** bell — tilts on hover; on press it swings, the clapper lags behind and two ring arcs flash. */
function bell() {
  return {
    name: 'bell',
    label: 'bell',
    note: 'One-shot. Press swings the bell from its crown; the clapper follows through a beat behind.',
    art: [
      group('bellG', [12, 3.2], [
        path('crown', 'M12 3.2 V5.4'),
        path('dome', 'M6.4 17 V11.2 C6.4 8 8.9 5.4 12 5.4 C15.1 5.4 17.6 8 17.6 11.2 V17'),
        path('rim', 'M4.6 17 H19.4'),
        group('clapper', [12, 17], [
          path('clapperArc', 'M10.2 19.6 C10.6 20.5 11.2 21 12 21 C12.8 21 13.4 20.5 13.8 19.6', { stroke: line('$accent') }),
        ]),
      ]),
      path('waveL', arcPath(12, 10.5, 10, 205, 235), { stroke: line('$accent', { width: 1.5, trimEnd: 0 }) }),
      path('waveR', arcPath(12, 10.5, 10, 335, 305), { stroke: line('$accent', { width: 1.5, trimEnd: 0 }) }),
    ],
    peek: { 'bellG.rotation': 9 },
    clips: {
      play: {
        duration: 0.32, loop: 'once',
        tracks: {
          'bellG.rotation': [k(0, 0), k(0.05, -6, 'inOutSine'), k(0.13, 16, 'outQuad'), k(0.22, -7, 'inOutSine'), k(0.29, 0, 'outSine')],
          // follow-through written as keys: the clapper trails the bell by ~0.04 s with one overshoot
          // (a lag-output spring looked the same but kept the icon awake for two seconds; see README)
          'clapper.rotation': [k(0, 0), k(0.08, 4, 'inOutSine'), k(0.17, -12, 'inOutSine'), k(0.26, 6, 'inOutSine'), k(0.32, 0, 'outSine')],
          'waveL.stroke.trimEnd': [k(0, 0), k(0.06, 0), k(0.16, 1, 'outCubic')],
          'waveL.stroke.trimStart': [k(0, 0), k(0.16, 0), k(0.3, 1, 'inOutSine')],
          'waveR.stroke.trimEnd': [k(0, 0), k(0.1, 0), k(0.2, 1, 'outCubic')],
          'waveR.stroke.trimStart': [k(0, 0), k(0.19, 0), k(0.31, 1, 'inOutSine')],
        },
      },
    },
    play: 'play',
  };
}

/** bookmark — lifts on hover; pressing fills it from the fold outward; pressing again drains it. */
function bookmark() {
  const d = 'M6.5 5 C6.5 4.2 7.2 3.5 8 3.5 H16 C16.8 3.5 17.5 4.2 17.5 5 V20.5 L12 16.6 L6.5 20.5 Z';
  return {
    name: 'bookmark',
    label: 'bookmark',
    note: 'Stateful (`saved`). Fills from the fold when saved, drains back into it when unsaved.',
    art: [
      group('mark', [12, 20.5], [
        path('markMask', d, { stroke: undefined, fill: '#000', visible: false }),
        group('fillG', [12, 16.6], [
          { id: 'fillDot', type: 'ellipse', cx: 12, cy: 16.6, rx: 15, ry: 15, fill: '$accent', origin: [12, 16.6], scaleX: 0.01, scaleY: 0.01 },
        ], { clip: 'markMask' }),
        path('outline', d),
      ]),
    ],
    peekOff: { 'mark.y': -0.8, 'fillDot.scale': 0.16 },
    peekOn: { 'mark.y': -0.8 },
    clips: {
      turnOn: {
        duration: 0.3, loop: 'once',
        tracks: {
          'fillDot.scale': [k(0, 0.01), k(0.04, 0.01), k(0.24, 1, 'outCubic')],
          'outline.stroke.color': [k(0, '$ink'), k(0.16, '$accent')],
          'mark.scaleY': [k(0, 1), k(0.06, 0.9, 'inOutSine'), k(0.18, 1.05, 'outCubic'), k(0.3, 1, 'inOutSine')],
          'mark.scaleX': [k(0, 1), k(0.06, 1.06, 'inOutSine'), k(0.18, 0.97, 'outCubic'), k(0.3, 1, 'inOutSine')],
        },
      },
      turnOff: {
        duration: 0.26, loop: 'once',
        tracks: {
          'fillDot.scale': [k(0, 1), k(0.2, 0.01, 'inCubic')],
          'outline.stroke.color': [k(0, '$accent'), k(0.08, '$accent'), k(0.22, '$ink')],
          'mark.scaleY': [k(0, 1), k(0.1, 1.04, 'outCubic'), k(0.26, 1, 'inOutSine')],
        },
      },
    },
    onPose: { 'fillDot.scale': 1, 'outline.stroke.color': '$accent' },
    toggle: { input: 'saved', default: false, on: 'saved', setOn: { saved: true }, setOff: { saved: false }, note: 'true = saved (filled from the fold)' },
  };
}

/** trash — the lid lifts on hover; on press it tips open, a scrap drops in, the lid slams, the can squashes. */
function trash() {
  return {
    name: 'trash',
    label: 'trash',
    note: 'One-shot. Lid tips on its right hinge, a scrap drops in, the lid slams and the can squashes.',
    art: [
      group('scrapG', [12, 6], [
        path('scrapMask', 'M-2 -1 H26 V6.2 H-2 Z', { stroke: undefined, fill: '#000', visible: false }),
        { id: 'scrap', type: 'ellipse', cx: 11, cy: -5, rx: 1.6, ry: 1.6, fill: '$accent', opacity: 0 },
      ], { clip: 'scrapMask' }),
      group('bin', [12, 21], [
        path('can', 'M6 6.2 L7 19.4 C7.1 20.3 7.7 21 8.6 21 H15.4 C16.3 21 16.9 20.3 17 19.4 L18 6.2'),
        path('ribs', 'M10 10 V17 M14 10 V17'),
      ]),
      group('lid', [20, 6.2], [
        path('lidLine', 'M4 6.2 H20'),
        path('lidHandle', 'M9.5 6.2 V4.6 C9.5 4 10 3.5 10.6 3.5 H13.4 C14 3.5 14.5 4 14.5 4.6 V6.2'),
      ]),
    ],
    peek: { 'lid.rotation': 11, 'lid.y': -0.4 },
    clips: {
      play: {
        duration: 0.32, loop: 'once',
        tracks: {
          // positive = clockwise on screen, which lifts the left end about the right-hand hinge
          'lid.rotation': [k(0, 0), k(0.1, 27, 'outCubic'), k(0.15, 27), k(0.21, 0, 'inQuad'), k(0.26, 5, 'outQuad'), k(0.32, 0, 'inOutSine')],
          'lid.y': [k(0, 0), k(0.1, -0.8, 'outCubic'), k(0.15, -0.8), k(0.21, 0, 'inQuad')],
          // opacity only hides the scrap at rest and on the way back up; the clip window does the visible entry and exit
          'scrap.opacity': [k(0, 0), k(0.06, 1), k(0.22, 1), k(0.29, 0)],
          'scrap.y': [k(0, 0), k(0.04, 0), k(0.2, 13, 'inQuad')],
          'bin.scaleY': [k(0, 1), k(0.2, 1), k(0.24, 0.9, 'outQuad'), k(0.32, 1, 'outBack')],
          'bin.scaleX': [k(0, 1), k(0.2, 1), k(0.24, 1.07, 'outQuad'), k(0.32, 1, 'outBack')],
        },
      },
    },
    play: 'play',
  };
}

/** settings — the cog turns a little on hover; each press turns it one notch (60°) with one overshoot. */
function settings() {
  const rIn = 7.1;
  const rOut = 9.5;
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = i * 60 - 90;
    const v0 = a - 30;
    const v1 = a - 15;
    const t0 = a - 8.5;
    const t1 = a + 8.5;
    if (i === 0) d += `M${pt(...polar(12, 12, rIn, v0))} `;
    d += `${arcCubics(12, 12, rIn, v0, v1, 1)} L${pt(...polar(12, 12, rOut, t0))} ${arcCubics(12, 12, rOut, t0, t1, 1)} L${pt(...polar(12, 12, rIn, a + 15))} ${arcCubics(12, 12, rIn, a + 15, a + 30, 1)} `;
  }
  d += 'Z';
  return {
    name: 'settings',
    label: 'settings',
    note: 'One-shot. Each press turns the cog one tooth (60°) on an underdamped spring: one overshoot, then it locks. `notch` counts presses.',
    art: [
      group('cog', [12, 12], [
        path('teeth', d),
        { id: 'hub', type: 'ellipse', cx: 12, cy: 12, rx: 2.9, ry: 2.9, origin: [12, 12], stroke: line('$accent') },
      ]),
    ],
    peek: { 'cog.rotation': 16 },
    clips: {
      play: {
        duration: 0.3, loop: 'once',
        tracks: {
          'cog.rotation': [k(0, 0), k(0.06, -7, 'inOutSine'), k(0.16, 0, 'outSine')],
          'cog.scale': [k(0, 1), k(0.06, 0.92, 'inOutSine'), k(0.16, 1.05, 'outCubic'), k(0.3, 1, 'inOutSine')],
          'hub.scale': [k(0, 1), k(0.08, 0.7, 'inOutSine'), k(0.2, 1.12, 'outCubic'), k(0.3, 1, 'inOutSine')],
        },
      },
    },
    play: 'play',
    playEnter: [{ set: { notch: 'notch + 1' } }],
    inputs: { notch: { type: 'number', default: 0, note: 'internal: presses so far; the cog rests at notch × 60°' } },
    bindings: [
      { target: 'cog.rotation', expr: 'notch * 60', mode: 'add', spring: { stiffness: 300, damping: 22 } },
    ],
  };
}

/** send — the plane leans to take off on hover; on press it leaves top-right and a new one glides in. */
function send() {
  return {
    name: 'send',
    label: 'send',
    note: 'One-shot. The plane dips, flies out to the top right leaving two speed lines, and a fresh one glides back in.',
    art: [
      path('trail', 'M3.2 20.8 L7 17 M2.6 15 L4.6 13', { stroke: line('$accent', { width: 1.5, trimEnd: 0 }) }),
      group('plane', [12, 12], [
        path('planeBody', 'M20.6 3.4 L3.6 10.1 L10.4 13.6 L13.9 20.4 Z'),
        path('planeFold', 'M20.6 3.4 L10.4 13.6'),
      ]),
    ],
    peek: { 'plane.x': 0.8, 'plane.y': -0.8, 'plane.rotation': -5 },
    clips: {
      play: {
        duration: 0.32, loop: 'once',
        tracks: {
          'plane.x': [k(0, 0), k(0.06, -1.3, 'inOutSine'), k(0.17, 13, 'inQuad'), k(0.21, -11, 'linear'), k(0.32, 0, 'outBack')],
          'plane.y': [k(0, 0), k(0.06, 1.3, 'inOutSine'), k(0.17, -13, 'inQuad'), k(0.21, 11, 'linear'), k(0.32, 0, 'outBack')],
          'plane.opacity': [k(0, 1), k(0.11, 1), k(0.17, 0), k(0.22, 0), k(0.29, 1)],
          'plane.scale': [k(0, 1), k(0.06, 0.92), k(0.17, 0.7, 'inQuad'), k(0.21, 0.8), k(0.32, 1, 'outBack')],
          'trail.stroke.trimEnd': [k(0, 0), k(0.08, 0), k(0.17, 1, 'outCubic')],
          'trail.stroke.trimStart': [k(0, 0), k(0.15, 0), k(0.27, 1, 'inOutSine')],
        },
      },
    },
    play: 'play',
  };
}

/** mail — the flap starts to lift on hover; on press it opens, a letter peeks out, then it all closes. */
function mail() {
  const closed = 'M3.8 7.6 L12 13.2 L20.2 7.6';
  const open = 'M3.8 7.6 L12 2.2 L20.2 7.6';
  return {
    name: 'mail',
    label: 'mail',
    note: 'One-shot. The flap flips open, an accent letter rises out with one overshoot, holds a beat, and tucks back in.',
    art: [
      group('envG', [12, 19], [
        path('flap', closed),
        group('letterG', [12, 6.4], [
          path('letterMask', 'M-2 -6 H26 V6.6 H-2 Z', { stroke: undefined, fill: '#000', visible: false }),
          group('letter', [12, 13], [
            // a solid accent card (it hides the open flap behind it) with two ink lines of 'writing'
            { id: 'letterCard', type: 'rect', cx: 12, cy: 13.6, width: 9.6, height: 9.6, radius: 1.4, fill: '$accent' },
            path('letterLines', 'M9.6 11.6 H14.4 M9.6 14.2 H12.8', { stroke: line('$ink', { width: 1.3 }) }),
          ]),
        ], { clip: 'letterMask' }),
        { id: 'env', type: 'rect', cx: 12, cy: 12.6, width: 18, height: 13, radius: 2.6, stroke: line() },
      ]),
    ],
    peek: { 'flap.y': -0.3, 'envG.y': -0.6 },
    clips: {
      play: {
        duration: 0.62, loop: 'once',
        tracks: {
          // the move is 0–0.26 s; the letter is held up for 0.14 s, then tucked away
          'flap.d': [k(0, closed), k(0.12, open, 'outCubic'), k(0.46, open), k(0.62, closed, 'inOutSine')],
          'letter.y': [k(0, 0), k(0.07, 0), k(0.26, -10.6, 'outBack'), k(0.4, -10.6), k(0.54, 0, 'inCubic')],
          'envG.scaleY': [k(0, 1), k(0.06, 0.95, 'inOutSine'), k(0.18, 1.02, 'outCubic'), k(0.3, 1, 'inOutSine')],
        },
      },
    },
    play: 'play',
  };
}

/** lock — the shackle hints on hover; unlocking lifts it with the keyhole turning, locking drops it with a thunk. */
function lock() {
  const shut = 'M8.5 10.6 V7.6 C8.5 5.7 10.1 4.1 12 4.1 C13.9 4.1 15.5 5.7 15.5 7.6 V10.6';
  const lifted = 'M8.5 10.6 V5.3 C8.5 3.4 10.1 1.8 12 1.8 C13.9 1.8 15.5 3.4 15.5 5.3 V7.4';
  return {
    name: 'lock',
    label: 'lock',
    note: 'Stateful (`locked`, default true). Unlocking turns the keyhole and lifts the shackle; locking drops it and the body squashes.',
    art: [
      group('shackleG', [12, 10.6], [path('shackle', shut)]),
      group('bodyG', [12, 20.6], [
        { id: 'body', type: 'rect', cx: 12, cy: 15.6, width: 14, height: 10, radius: 2.6, stroke: line() },
        group('keyhole', [12, 15.4], [
          { id: 'keyDot', type: 'ellipse', cx: 12, cy: 14.7, rx: 1.3, ry: 1.3, fill: '$accent' },
          path('keyStem', 'M12 15.4 V17.4', { stroke: line('$accent', { width: 1.6 }) }),
        ]),
      ]),
    ],
    peekOff: { 'shackleG.y': -1.4 },
    peekOn: { 'shackleG.y': 0.8 },
    clips: {
      turnOn: {
        duration: 0.3, loop: 'once',
        tracks: {
          'keyhole.rotation': [k(0, 0), k(0.04, 0), k(0.16, -90, 'outCubic')],
          'shackleG.y': [k(0, 0), k(0.06, 0.7, 'inOutSine'), k(0.18, -0.6, 'outCubic'), k(0.3, 0, 'inOutSine')],
          'shackle.d': [k(0, shut), k(0.06, shut), k(0.2, lifted, 'outCubic')],
          'bodyG.scaleY': [k(0, 1), k(0.06, 0.95, 'inOutSine'), k(0.18, 1, 'outCubic')],
        },
      },
      turnOff: {
        duration: 0.3, loop: 'once',
        tracks: {
          'shackle.d': [k(0, lifted), k(0.14, shut, 'inQuad')],
          'keyhole.rotation': [k(0, -90), k(0.1, -90), k(0.24, 0, 'outCubic')],
          'bodyG.scaleY': [k(0, 1), k(0.14, 1), k(0.18, 0.9, 'outQuad'), k(0.3, 1, 'outBack')],
          'bodyG.scaleX': [k(0, 1), k(0.14, 1), k(0.18, 1.06, 'outQuad'), k(0.3, 1, 'outBack')],
        },
      },
    },
    onPose: { 'keyhole.rotation': -90, 'shackle.d': lifted },
    toggle: { input: 'locked', default: true, on: '!locked', setOn: { locked: false }, setOff: { locked: true }, onEvent: 'unlock', offEvent: 'lock', note: 'true = locked (shackle down); false = open' },
  };
}

/** mic — `level` lights three accent bars; press mutes (a slash draws across, cut out of the mic) and unmutes. */
function mic() {
  const A = [4.2, 3.4];
  const B = [19.8, 20.6];
  const at = (f) => [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const nx = -(B[1] - A[1]) / len;
  const ny = (B[0] - A[0]) / len;
  const gap = 1.9;
  // The mask is everything except a band along the drawn part of the slash, so the mic is cut where it crosses.
  const mask = (f0, f1) => {
    const p = at(f0);
    const q = at(f1);
    const band = `M${pt(p[0] + nx * gap, p[1] + ny * gap)} L${pt(q[0] + nx * gap, q[1] + ny * gap)} L${pt(q[0] - nx * gap, q[1] - ny * gap)} L${pt(p[0] - nx * gap, p[1] - ny * gap)} Z`;
    return `M-4 -4 H28 V28 H-4 Z ${band}`;
  };
  const bars = [0, 1, 2].map((i) => ({ id: `bar${i}`, type: 'rect', cx: 12, cy: 11.4 - i * 2.6, width: 3.2, height: 1.5, radius: 0.75, fill: '$accent', origin: [12, 11.4 - i * 2.6], scaleX: 0 }));
  return {
    name: 'mic',
    label: 'mic',
    note: 'Stateful (`muted`) plus `level` 0..1: three accent bars climb the capsule with the level; muting draws a slash cut out of the mic and dims it.',
    art: [
      group('micCut', [12, 12], [
        path('cutMask', mask(0, 0), { stroke: undefined, fill: '#000', fillRule: 'evenodd', visible: false }),
        group('micG', [12, 21], [
          { id: 'capsule', type: 'rect', cx: 12, cy: 8.6, width: 6.6, height: 11.2, radius: 3.3, stroke: line() },
          ...bars,
          path('stand', 'M5.6 11.2 C5.6 14.8 8.5 17.6 12 17.6 C15.5 17.6 18.4 14.8 18.4 11.2'),
          path('stem', 'M12 17.6 V20.8 M9 20.8 H15'),
        ]),
      ], { clip: 'cutMask' }),
      path('slash', `M${pt(...A)} L${pt(...B)}`, { stroke: line('$accent', { trimEnd: 0 }) }),
    ],
    peekOff: { 'micG.y': -0.7, 'micG.rotation': -6 },
    peekOn: { 'micG.y': -0.7, 'micG.opacity': 0.2 },
    clips: {
      turnOn: {
        duration: 0.28, loop: 'once',
        tracks: {
          'slash.stroke.trimEnd': [k(0, 0), k(0.04, 0), k(0.22, 1, 'outCubic')],
          'cutMask.d': [k(0, mask(0, 0)), k(0.04, mask(0, 0)), k(0.22, mask(0, 1), 'outCubic')],
          'micG.opacity': [k(0, 1), k(0.22, 0.5)],
          'micG.scale': [k(0, 1), k(0.08, 0.92, 'inOutSine'), k(0.2, 1.03, 'outCubic'), k(0.28, 1, 'inOutSine')],
        },
      },
      turnOff: {
        duration: 0.26, loop: 'once',
        tracks: {
          'slash.stroke.trimEnd': [k(0, 1)],
          'slash.stroke.trimStart': [k(0, 0), k(0.18, 1, 'inCubic')],
          'cutMask.d': [k(0, mask(0, 1)), k(0.18, mask(1, 1), 'inCubic')],
          'micG.opacity': [k(0, 0.5), k(0.06, 0.5), k(0.2, 1)],
          'micG.scale': [k(0, 1), k(0.12, 1.06, 'outCubic'), k(0.26, 1, 'inOutSine')],
        },
      },
    },
    onPose: { 'slash.stroke.trimEnd': 1, 'cutMask.d': mask(0, 1), 'micG.opacity': 0.5 },
    toggle: { input: 'muted', default: false, on: 'muted', setOn: { muted: true }, setOff: { muted: false }, note: 'true = muted (slashed, dimmed, bars off)' },
    inputs: { level: { type: 'number', default: 0, min: 0, max: 1, note: 'input level 0..1; lights 0–3 bars, ignored while muted' } },
    bindings: [0, 1, 2].map((i) => ({ target: `bar${i}.scaleX`, expr: `muted ? 0 : clamp(level * 3 - ${i}, 0, 1)`, mode: 'set', spring: { smooth: 0.06 + i * 0.015 } })),
  };
}

/** theme — the sun's rays turn on hover; pressing tucks the rays in and bites the sun into a moon with a spark. */
function theme() {
  const O = [12, 12];
  const R = 7.8;
  const d = 6.1;
  const rb = 6.1;
  const phi = -45;
  const B = polar(O[0], O[1], d, phi);
  const alpha = (Math.acos((R * R + d * d - rb * rb) / (2 * R * d)) * 180) / Math.PI;
  const a1 = phi + alpha; // P1 on the moon circle
  const a2 = phi - alpha + 360; // P2, reached the long way round
  const P2 = polar(O[0], O[1], R, a2);
  const P1 = polar(O[0], O[1], R, a1);
  const b2 = (Math.atan2(P2[1] - B[1], P2[0] - B[0]) * 180) / Math.PI;
  let b1 = (Math.atan2(P1[1] - B[1], P1[0] - B[0]) * 180) / Math.PI;
  // inner (bite) arc goes from P2 back to P1 through the side facing the moon's centre (angle phi+180 from B)
  while (b1 > b2) b1 -= 360;
  const mid = (b1 + b2) / 2;
  const facing = polar(B[0], B[1], rb, mid);
  const viaCentre = Math.hypot(facing[0] - O[0], facing[1] - O[1]) < R;
  if (!viaCentre) b1 += 360;
  const moon = `M${pt(...P1)} ${arcCubics(O[0], O[1], R, a1, a2, 3)} ${arcCubics(B[0], B[1], rb, b2, b1, 1)} Z`;
  const rs = 4.3;
  const sun = `M${pt(...polar(O[0], O[1], rs, a1))} ${arcCubics(O[0], O[1], rs, a1, a1 + 270, 3)} ${arcCubics(O[0], O[1], rs, a1 + 270, a1 + 360, 1)} Z`;
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = i * 45;
    return `M${pt(...polar(12, 12, 6.9, a))} L${pt(...polar(12, 12, 9.3, a))}`;
  }).join(' ');
  const sx = 17.4;
  const sy = 6.6;
  const s = 2.3;
  const star = `M${pt(sx, sy - s)} C${pt(sx + 0.2, sy - 0.5)} ${pt(sx + 0.5, sy - 0.2)} ${pt(sx + s, sy)} C${pt(sx + 0.5, sy + 0.2)} ${pt(sx + 0.2, sy + 0.5)} ${pt(sx, sy + s)} C${pt(sx - 0.2, sy + 0.5)} ${pt(sx - 0.5, sy + 0.2)} ${pt(sx - s, sy)} C${pt(sx - 0.5, sy - 0.2)} ${pt(sx - 0.2, sy - 0.5)} ${pt(sx, sy - s)} Z`;
  return {
    name: 'theme',
    label: 'theme',
    note: 'Stateful (`dark`). Light shows a sun; going dark tucks the rays in while the sun is bitten into a crescent and a spark twinkles on.',
    art: [
      group('rays', [12, 12], [path('rayLines', rays, { stroke: line('$accent') })]),
      group('orb', [12, 12], [path('core', sun)]),
      group('spark', [sx, sy], [path('sparkStar', star, { stroke: undefined, fill: '$accent' })], { scaleX: 0.01, scaleY: 0.01 }),
    ],
    peekOff: { 'rays.rotation': 22.5, 'rays.scale': 0.08 },
    peekOn: { 'orb.rotation': -14, 'spark.scale': 0.25 },
    clips: {
      turnOn: {
        duration: 0.32, loop: 'once',
        tracks: {
          'rays.rotation': [k(0, 0), k(0.2, 60, 'outCubic')],
          'rays.scale': [k(0, 1), k(0.16, 0.5, 'inQuad')],
          'rays.opacity': [k(0, 1), k(0.04, 1), k(0.15, 0)],
          'core.d': [k(0, sun), k(0.06, sun), k(0.26, moon, 'outCubic')],
          'orb.rotation': [k(0, 0), k(0.06, 12, 'inOutSine'), k(0.24, -10, 'outCubic'), k(0.32, 0, 'inOutSine')],
          'spark.scale': [k(0, 0.01), k(0.16, 0.01), k(0.27, 1.2, 'outCubic'), k(0.32, 1, 'inOutSine')],
          'spark.rotation': [k(0, -45), k(0.16, -45), k(0.32, 0, 'outCubic')],
        },
      },
      turnOff: {
        duration: 0.32, loop: 'once',
        tracks: {
          'spark.scale': [k(0, 1), k(0.1, 0.01, 'inCubic')],
          'core.d': [k(0, moon), k(0.04, moon), k(0.22, sun, 'outCubic')],
          'orb.rotation': [k(0, 0), k(0.08, -10, 'inOutSine'), k(0.24, 8, 'outCubic'), k(0.32, 0, 'inOutSine')],
          'rays.rotation': [k(0, 60), k(0.1, 60), k(0.32, 0, 'outCubic')],
          'rays.scale': [k(0, 0.5), k(0.1, 0.5), k(0.27, 1.06, 'outCubic'), k(0.32, 1, 'inOutSine')],
          'rays.opacity': [k(0, 0), k(0.12, 0), k(0.22, 1)],
        },
      },
    },
    onPose: { 'rays.rotation': 60, 'rays.scale': 0.5, 'rays.opacity': 0, 'core.d': moon, 'spark.scale': 1, 'spark.rotation': 0 },
    toggle: { input: 'dark', default: false, on: 'dark', setOn: { dark: true }, setOff: { dark: false }, note: 'true = dark (moon); false = light (sun)' },
  };
}

/** play — the triangle nudges forward on hover; pressing splits it into pause bars with an accent ripple. */
function play() {
  const playL = 'M7.5 4.6 L13.2 8.1 L13.2 15.9 L7.5 19.4 Z';
  const playR = 'M13.2 8.1 L19.2 12 L19.2 12 L13.2 15.9 Z';
  const pauseL = 'M6.6 5 L10.4 5 L10.4 19 L6.6 19 Z';
  const pauseR = 'M13.6 5 L17.4 5 L17.4 19 L13.6 19 Z';
  const solid = (id, d) => path(id, d, { fill: '$ink', stroke: line('$ink') });
  return {
    name: 'play',
    label: 'play',
    note: 'Stateful (`playing`). The play triangle splits into two pause bars (a path morph) as an accent ring ripples out; and back.',
    art: [
      { id: 'ripple', type: 'ellipse', cx: 12, cy: 12, rx: 10, ry: 10, stroke: line('$accent', { width: 1.5 }), opacity: 0, origin: [12, 12] },
      group('pp', [12, 12], [solid('halfL', playL), solid('halfR', playR)]),
    ],
    peekOff: { 'pp.x': 0.9, 'pp.scale': 0.05 },
    peekOn: { 'pp.scaleY': 0.07 },
    clips: {
      turnOn: {
        duration: 0.3, loop: 'once',
        tracks: {
          'halfL.d': [k(0, playL), k(0.04, playL), k(0.2, pauseL, 'outCubic')],
          'halfR.d': [k(0, playR), k(0.04, playR), k(0.2, pauseR, 'outCubic')],
          'pp.scale': [k(0, 1), k(0.06, 0.88, 'inOutSine'), k(0.18, 1.05, 'outCubic'), k(0.3, 1, 'inOutSine')],
          'ripple.opacity': [k(0, 0), k(0.06, 0.9), k(0.3, 0, 'inOutSine')],
          'ripple.scale': [k(0, 0.6), k(0.06, 0.62), k(0.3, 1.12, 'outCubic')],
        },
      },
      turnOff: {
        duration: 0.3, loop: 'once',
        tracks: {
          'halfL.d': [k(0, pauseL), k(0.04, pauseL), k(0.2, playL, 'outCubic')],
          'halfR.d': [k(0, pauseR), k(0.04, pauseR), k(0.2, playR, 'outCubic')],
          'pp.scale': [k(0, 1), k(0.06, 0.88, 'inOutSine'), k(0.18, 1.05, 'outCubic'), k(0.3, 1, 'inOutSine')],
          'ripple.opacity': [k(0, 0), k(0.06, 0.9), k(0.3, 0, 'inOutSine')],
          'ripple.scale': [k(0, 0.6), k(0.06, 0.62), k(0.3, 1.12, 'outCubic')],
        },
      },
    },
    onPose: { 'halfL.d': pauseL, 'halfR.d': pauseR },
    toggle: { input: 'playing', default: false, on: 'playing', setOn: { playing: true }, setOff: { playing: false }, onEvent: 'play', offEvent: 'pause', note: 'true = playing (shows pause bars)' },
  };
}

/** copy — the top sheet lifts on hover; on press it ducks into the back sheet, slides out as a copy and a check draws on. */
function copy() {
  const sheet = (cx, cy) => ({ cx, cy, width: 11.6, height: 11.6, radius: 2.6 });
  // front sheet spans 3.7..15.3; the mask hides the back sheet under it (plus a stroke-width gap)
  const hole = 'M-4 -4 H28 V28 H-4 Z M2 4.6 C2 3.2 3.2 2 4.6 2 H14.4 C15.8 2 17 3.2 17 4.6 V14.4 C17 15.8 15.8 17 14.4 17 H4.6 C3.2 17 2 15.8 2 14.4 Z';
  return {
    name: 'copy',
    label: 'copy',
    note: 'One-shot. The top sheet ducks into the back one, slides out again as the copy, and an accent check draws on, holds, and draws off.',
    art: [
      group('back', [14.5, 14.5], [{ id: 'backSheet', type: 'rect', ...sheet(14.5, 14.5), stroke: line() }], { clip: 'frontHole' }),
      group('front', [9.5, 9.5], [
        path('frontHole', hole, { stroke: undefined, fill: '#000', fillRule: 'evenodd', visible: false }),
        { id: 'frontSheet', type: 'rect', ...sheet(9.5, 9.5), stroke: line() },
        path('check', 'M6.6 9.8 L8.7 11.9 L12.4 7.8', { stroke: line('$accent', { trimEnd: 0 }) }),
      ]),
    ],
    peek: { 'front.x': -0.7, 'front.y': -0.7 },
    clips: {
      play: {
        duration: 0.72, loop: 'once',
        tracks: {
          'front.x': [k(0, 0), k(0.1, 5, 'inQuad'), k(0.14, 5), k(0.3, 0, 'outBack')],
          'front.y': [k(0, 0), k(0.1, 5, 'inQuad'), k(0.14, 5), k(0.3, 0, 'outBack')],
          'check.stroke.trimEnd': [k(0, 0), k(0.24, 0), k(0.42, 1, 'outCubic')],
          // the check holds 0.14 s, then draws off
          'check.stroke.trimStart': [k(0, 0), k(0.56, 0), k(0.72, 1, 'inCubic')],
        },
      },
    },
    play: 'play',
  };
}

export const ICONS = [search(), bell(), mail(), send(), bookmark(), copy(), trash(), settings(), lock(), mic(), theme(), play()];

// ── Component assembly ───────────────────────────────────────────────────────────────────────
// Hover tile in the set (grid units; 2.5 px each there): a button cell around the icon and its label.
const TILE_W = 40;
const TILE_H = 50;
const TILE_CY = 17.6;

/**
 * One icon as a component body: nodes, clips, poses, machine, bindings.
 * `tile` adds the hover tile and widens the hit area to it (set document).
 */
function component(icon, { tile = false } = {}) {
  const stateful = Boolean(icon.toggle);
  const nodes = [
    ...(tile ? [{ id: 'tile', type: 'rect', cx: 12, cy: TILE_CY, width: TILE_W, height: TILE_H, radius: 9, fill: '$tile', opacity: 0 }] : []),
    group('icon', [12, 12], icon.art.map(cleanNode)),
    tile
      ? { id: 'hit', type: 'rect', cx: 12, cy: TILE_CY, width: TILE_W, height: TILE_H, radius: 9, fill: HIT_FILL }
      : { id: 'hit', type: 'rect', cx: 12, cy: 12, width: 24, height: 24, radius: 6, fill: HIT_FILL },
  ];
  const inputs = {
    hover: { type: 'bool', default: false, note: 'hover / keyboard focus preview; set by the pointer, or by the host for focus' },
    press: { type: 'trigger', note: stateful ? `toggles \`${icon.toggle.input}\` as a click does` : 'plays the press move as a click does' },
    ...(stateful ? { [icon.toggle.input]: { type: 'bool', default: icon.toggle.default, note: icon.toggle.note } } : {}),
    ...(icon.inputs ?? {}),
  };
  const poses = {};
  const hoverStates = { idle: {} };
  const hoverTransitions = [];
  const hoverIn = { duration: 0.16, ease: 'outCubic' };
  const hoverOut = { duration: 0.14, ease: 'inOutSine' };
  let move;
  if (stateful) {
    const t = icon.toggle;
    const onExpr = t.on;
    const offExpr = t.on.startsWith('!') ? t.on.slice(1) : `!${t.on}`;
    poses.on = icon.onPose;
    poses.peekOff = icon.peekOff;
    poses.peekOn = icon.peekOn;
    hoverStates.peekOff = { pose: 'peekOff' };
    hoverStates.peekOn = { pose: 'peekOn' };
    hoverTransitions.push(
      { from: 'idle', to: 'peekOff', when: 'hover && is("move", "off")', ...hoverIn },
      { from: 'idle', to: 'peekOn', when: 'hover && is("move", "on")', ...hoverIn },
      { from: 'peekOff', to: 'idle', when: '!(hover && is("move", "off"))', ...hoverOut },
      { from: 'peekOn', to: 'idle', when: '!(hover && is("move", "on"))', ...hoverOut },
    );
    const onEvent = t.onEvent ?? 'change';
    const offEvent = t.offEvent ?? 'change';
    move = {
      name: 'move', initial: 'off',
      states: {
        off: { note: 'rest drawing' },
        turnOn: { clip: 'turnOn', onEnter: [{ set: t.setOn }, { emit: onEvent, data: onEvent === 'change' ? true : undefined }] },
        on: { pose: 'on', note: 'held until pressed again' },
        turnOff: { clip: 'turnOff', onEnter: [{ set: t.setOff }, { emit: offEvent, data: offEvent === 'change' ? false : undefined }] },
      },
      transitions: [
        { from: 'off', to: 'turnOn', when: `press || ${onExpr}`, duration: 0.05 },
        { from: 'on', to: 'turnOff', when: `press || ${offExpr}`, duration: 0.05 },
        { from: 'turnOn', to: 'turnOff', when: `(press || ${offExpr}) && state.time > 0`, duration: 0.08 },
        { from: 'turnOff', to: 'turnOn', when: `(press || ${onExpr}) && state.time > 0`, duration: 0.08 },
        { from: 'turnOn', to: 'on', onDone: true, duration: 0.08 },
        { from: 'turnOff', to: 'off', onDone: true, duration: 0.08 },
      ],
    };
    for (const s of Object.values(move.states)) {
      for (const a of s.onEnter ?? []) if ('emit' in a && a.data === undefined) delete a.data;
    }
  } else {
    poses.peek = icon.peek;
    hoverStates.peek = { pose: 'peek' };
    hoverTransitions.push(
      { from: 'idle', to: 'peek', when: 'hover && is("move", "rest")', ...hoverIn },
      { from: 'peek', to: 'idle', when: '!(hover && is("move", "rest"))', ...hoverOut },
    );
    move = {
      name: 'move', initial: 'rest',
      states: {
        rest: { note: 'rest drawing' },
        play: { clip: icon.play, onEnter: [...(icon.playEnter ?? []), { emit: 'press' }] },
      },
      transitions: [
        { from: 'rest', to: 'play', when: 'press', duration: 0.05 },
        { from: 'play', to: 'rest', onDone: true, duration: 0.12 },
      ],
    };
  }
  const hover = { name: 'hover', mode: 'add', initial: 'idle', states: hoverStates, transitions: hoverTransitions };
  const bindings = [
    // pressed state: the whole glyph squashes within a frame or two of pointerdown
    { target: 'icon.scaleX', expr: 'hover && pointer.down ? 0.86 : 1', mode: 'mul', spring: { smooth: 0.04 } },
    { target: 'icon.scaleY', expr: 'hover && pointer.down ? 0.86 : 1', mode: 'mul', spring: { smooth: 0.04 } },
    ...(tile ? [{ target: 'tile.opacity', expr: 'hover ? (pointer.down ? 1 : 0.6) : 0', mode: 'set', spring: { smooth: 0.06 } }] : []),
    ...(icon.bindings ?? []),
  ];
  return {
    nodes,
    poses,
    clips: icon.clips,
    machine: {
      inputs,
      layers: [move, hover],
      listeners: [
        { on: 'pointerenter', target: 'hit', do: [{ set: { hover: true } }] },
        { on: 'pointerleave', target: 'hit', do: [{ set: { hover: false } }] },
        { on: 'click', target: 'hit', do: [{ fire: 'press' }] },
      ],
    },
    bindings,
  };
}

/** Drop undefined keys (path() leaves `stroke: undefined` for masks). */
function cleanNode(n) {
  const out = {};
  for (const [key, v] of Object.entries(n)) {
    if (v === undefined) continue;
    out[key] = key === 'children' ? v.map(cleanNode) : v;
  }
  return out;
}

function hostContract(icon) {
  const base = 'Inputs: `hover` (bool — the pointer sets it; a host may set it for keyboard focus) and `press` (trigger — does what a click does)';
  if (icon.toggle) {
    const t = icon.toggle;
    const ev = t.onEvent ? `\`${t.onEvent}\` / \`${t.offEvent}\`` : '`change` (data true/false)';
    const extra = icon.inputs?.level ? '; `level` (number 0..1) lights the bars' : '';
    return `${base}; \`${t.input}\` (bool, default ${t.default}) — set it to drive the state, click toggles it${extra}. Events: ${ev} on every state change, from the pointer or the host.`;
  }
  return `${base}. Event: \`press\` each time the move plays.`;
}

// ── Single-icon documents (64×64, component inlined at the root) ──────────────────────────────
// The icon is drawn at 48 px (the 24 grid at 2×) inside a 64-px artboard: 8 px of room on every side for
// the moves that overshoot the grid (a lid tipping up, a plane leaving, ring arcs).
const SIZE = 64;
const SCALE = 2;
const MARGIN = (SIZE - 24 * SCALE) / 2;

function singleDoc(icon) {
  const c = component(icon);
  return {
    wisp: '0.1',
    name: `icon-${icon.name}`,
    description:
      `"${icon.name}" line icon from the Wisp icon set: 24-unit grid drawn at 48 px inside a 64×64 artboard (8 px of room for overshoot), 1.75 stroke, round caps, transparent background. ${icon.note} ` +
      `Hover previews the move, pressing squashes the glyph, releasing plays the move; it comes to rest (settled) when idle. ` +
      `${hostContract(icon)} Recolour by setting \`palette.ink\` and \`palette.accent\` before loading.`,
    artboard: { width: SIZE, height: SIZE, background: null },
    palette: { ...PALETTE },
    nodes: [group('frame', [0, 0], c.nodes, { x: MARGIN, y: MARGIN, scaleX: SCALE, scaleY: SCALE })],
    poses: c.poses,
    clips: c.clips,
    machine: c.machine,
    bindings: c.bindings,
  };
}

// ── The set ──────────────────────────────────────────────────────────────────────────────────
const COLS = 4;
const CELL_W = 132;
const CELL_H = 136;
const PAD_X = 12;
const PAD_Y = 10;
const ICON_SCALE = 2.5; // 24 grid → 60 px
const SET_W = PAD_X * 2 + CELL_W * COLS;
const SET_H = PAD_Y * 2 + CELL_H * Math.ceil(ICONS.length / COLS);

export function cellCenter(i) {
  const col = i % COLS;
  const row = Math.floor(i / COLS);
  return [PAD_X + CELL_W * col + CELL_W / 2, PAD_Y + CELL_H * row + 56];
}

function setDoc() {
  const components = {};
  const nodes = [];
  const inputs = {};
  ICONS.forEach((icon, i) => {
    components[icon.name] = component(icon, { tile: true });
    const [cx, cy] = cellCenter(i);
    const mapped = { press: icon.name };
    inputs[icon.name] = { type: 'trigger', note: icon.toggle ? `toggles the ${icon.name} icon (\`${icon.toggle.input}\`)` : `plays the ${icon.name} icon's press move` };
    if (icon.inputs?.level) {
      inputs.micLevel = { type: 'number', default: 0, min: 0, max: 1, note: 'mic input level 0..1' };
      mapped.level = 'micLevel';
    }
    nodes.push({
      id: `${icon.name}Icon`, type: 'instance', of: icon.name,
      x: cx - 12 * ICON_SCALE, y: cy - 12 * ICON_SCALE, scaleX: ICON_SCALE, scaleY: ICON_SCALE,
      inputs: mapped,
    });
    nodes.push({ id: `${icon.name}Label`, type: 'text', text: icon.label, font: 'ui', size: 14, at: [cx, cy + 62], align: 'center', fill: '$label', letterSpacing: 0.2 });
  });
  return {
    wisp: '0.1',
    name: 'icon-set',
    description:
      'Twelve interactive line icons on one 24-unit grid (1.75 stroke, round caps and joins), each a component with its own state machine, laid out 4×3 with labels on a transparent background. ' +
      'Grammar for every icon: hover previews the move and lights a tile, pointerdown squashes the glyph, click plays the full move; one-shots (search, bell, mail, send, copy, trash, settings) return exactly to rest, ' +
      'stateful ones hold until pressed again (bookmark=`saved`, lock=`locked`, mic=`muted`, theme=`dark`, play=`playing`). ' +
      'Host: one trigger per icon named after it (`search`, `bell`, `mail`, `send`, `bookmark`, `copy`, `trash`, `settings`, `lock`, `mic`, `theme`, `play`) does what a click does, and `micLevel` (number 0..1) lights the mic bars. ' +
      'Events from each instance (source = `<name>Icon`): `press` from one-shots, `change` (true/false) from bookmark, mic and theme, `unlock`/`lock` from lock, `play`/`pause` from play. ' +
      'Colours come from the palette: `ink` (lines), `accent` (one accent), `label`, `tile`; set them before loading for dark or light pages. Settles when idle.',
    artboard: { width: SET_W, height: SET_H, background: null },
    palette: { ...SET_PALETTE },
    components,
    nodes,
    // The root only forwards host inputs down; format 0.1 still wants one layer.
    machine: { inputs, layers: [{ name: 'root', initial: 'ready', states: { ready: { note: 'the icons run their own machines' } }, transitions: [] }] },
  };
}

// ── Sim scripts ──────────────────────────────────────────────────────────────────────────────
const round2 = (n) => Math.round(n * 100) / 100;

function singleSims(icon) {
  const c = [SIZE / 2, SIZE / 2];
  const away = [SIZE + 40, SIZE / 2];
  const t = icon.toggle;
  const steps = [];
  const expect = (at, e) => steps.push({ at: round2(at), expect: e });
  steps.push({ at: 0, pointer: away });
  expect(0.3, { states: { move: t ? 'off' : 'rest', hover: 'idle' }, settled: true });
  steps.push({ at: 0.4, pointer: c });
  expect(0.7, { states: { hover: t ? 'peekOff' : 'peek' }, values: { hover: { eq: 1 } } });
  steps.push({ at: 0.8, down: c });
  expect(0.86, { values: { 'icon.scaleX': { lt: 0.93 } } });
  steps.push({ at: 0.9, up: c });
  if (t) {
    expect(0.95, { states: { move: 'turnOn' }, events: [t.onEvent ?? 'change'] });
    expect(1.5, { states: { move: 'on', hover: 'peekOn' }, values: { [t.input]: { eq: t.default ? 0 : 1 }, 'icon.scaleX': { near: 1, tol: 0.01 } } });
    steps.push({ at: 1.6, click: c });
    expect(1.65, { states: { move: 'turnOff' }, events: [t.offEvent ?? 'change'] });
    expect(2.2, { states: { move: 'off', hover: 'peekOff' }, values: { [t.input]: { eq: t.default ? 1 : 0 } } });
  } else {
    expect(0.95, { states: { move: 'play' }, events: ['press'] });
    expect(2.0, { states: { move: 'rest', hover: 'peek' }, values: { 'icon.scaleX': { near: 1, tol: 0.01 } } });
  }
  steps.push({ at: 2.4, pointer: null });
  expect(3.8, { states: { hover: 'idle' }, values: { hover: { eq: 0 } }, settled: true });
  const pointer = { seed: 1, until: 4, steps };

  const hs = [];
  const hexp = (at, e) => hs.push({ at: round2(at), expect: e });
  hexp(0.2, { states: { move: t ? 'off' : 'rest' }, settled: true });
  if (t) {
    hs.push({ at: 0.3, set: { [t.input]: !t.default } });
    hexp(0.36, { states: { move: 'turnOn' }, events: [t.onEvent ?? 'change'] });
    hexp(1.0, { states: { move: 'on' }, settled: true });
    hs.push({ at: 1.1, fire: 'press' });
    hexp(1.16, { states: { move: 'turnOff' }, values: { [t.input]: { eq: t.default ? 1 : 0 } } });
    hexp(2.0, { states: { move: 'off' }, settled: true });
  } else {
    hs.push({ at: 0.3, fire: 'press' });
    hexp(0.36, { states: { move: 'play' }, events: ['press'] });
    hexp(2.2, { states: { move: 'rest' }, settled: true });
  }
  if (icon.inputs?.level) {
    hs.push({ at: 2.1, set: { level: 0.9 } });
    hexp(2.6, { values: { 'bar0.scaleX': { gt: 0.95 }, 'bar2.scaleX': { gt: 0.6 } } });
    hs.push({ at: 2.7, set: { muted: true } });
    hexp(3.3, { states: { move: 'on' }, values: { 'bar2.scaleX': { lt: 0.05 } } });
    hs.push({ at: 3.4, set: { muted: false, level: 0 } });
    hexp(4.4, { states: { move: 'off' }, values: { 'bar0.scaleX': { lt: 0.01 } }, settled: true });
  }
  const host = { seed: 1, until: icon.inputs?.level ? 4.6 : t ? 2.2 : 2.4, steps: hs };
  return { pointer, host };
}

/** The tour: visit every icon left to right, top to bottom; hover, press; stateful ones go on, then off again. */
function setTour() {
  const steps = [];
  let at = 0;
  const step = (s) => steps.push({ at: round2(at), ...s });
  step({ pointer: [SET_W + 40, SET_H / 2] });
  at = 0.4;
  step({ expect: { settled: true, states: Object.fromEntries(ICONS.map((ic) => [`${ic.name}Icon/move`, ic.toggle ? 'off' : 'rest'])) } });
  // Press on bookmark, then the pointer leaves the page mid-press and comes back: no click, no stuck hover or squash.
  {
    const p = cellCenter(ICONS.findIndex((ic) => ic.name === 'bookmark'));
    at += 0.1;
    step({ pointer: p });
    at += 0.3;
    step({ down: p });
    at += 0.1;
    step({ expect: { values: { 'bookmarkIcon/icon.scaleX': { lt: 0.93 } } } });
    at += 0.02;
    step({ pointer: null });
    at += 0.5;
    step({ expect: { states: { 'bookmarkIcon/move': 'off', 'bookmarkIcon/hover': 'idle' }, values: { 'bookmarkIcon/icon.scaleX': { near: 1, tol: 0.01 }, 'bookmarkIcon/tile.opacity': { lt: 0.01 } } } });
    at += 0.1;
    step({ pointer: p });
    step({ up: p });
    at += 0.4;
    step({ expect: { states: { 'bookmarkIcon/move': 'off', 'bookmarkIcon/hover': 'peekOff' } } });
    at += 0.02;
    step({ pointer: [SET_W + 40, SET_H / 2] });
    at += 0.3;
  }
  ICONS.forEach((icon, i) => {
    const p = cellCenter(i);
    const id = `${icon.name}Icon`;
    at += 0.1;
    step({ pointer: [p[0] - 8, p[1] + 2] });
    at += 0.38;
    step({ expect: { states: { [`${id}/hover`]: icon.toggle ? 'peekOff' : 'peek' } } });
    at += 0.02;
    step({ down: p });
    at += 0.12;
    step({ up: p });
    at += 0.05;
    step({ expect: { states: { [`${id}/move`]: icon.toggle ? 'turnOn' : 'play' } } });
    if (icon.name === 'mic') {
      // talk into it: the level climbs and falls, then mute and unmute
      for (const [dt, lv] of [[0.25, 0.4], [0.2, 0.85], [0.2, 0.6], [0.2, 1], [0.2, 0.3], [0.25, 0]]) {
        at += dt;
        step({ set: { micLevel: lv } });
      }
    }
    if (icon.toggle) {
      at += icon.name === 'mic' ? 0.3 : 0.7;
      step({ expect: { states: { [`${id}/move`]: 'on' } } });
      at += 0.05;
      step({ click: p });
      at += 0.05;
      step({ expect: { states: { [`${id}/move`]: 'turnOff' } } });
      if (icon.name === 'mic') {
        for (const [dt, lv] of [[0.3, 0.7], [0.2, 1], [0.2, 0.5], [0.25, 0]]) {
          at += dt;
          step({ set: { micLevel: lv } });
        }
      }
      at += 0.55;
    } else {
      at += icon.clips.play.duration + 0.32;
      step({ expect: { states: { [`${id}/move`]: 'rest' } } });
    }
  });
  at += 0.1;
  step({ pointer: null });
  at += 1.4;
  step({
    expect: {
      settled: true,
      states: Object.fromEntries(ICONS.flatMap((ic) => [[`${ic.name}Icon/move`, ic.toggle ? 'off' : 'rest'], [`${ic.name}Icon/hover`, 'idle']])),
      values: { 'settingsIcon/cog.rotation': { near: 60, tol: 0.05 } },
    },
  });
  return { seed: 1, until: round2(at + 0.1), steps };
}

/** Host-only: no pointer at all. Fire every trigger, sweep micLevel, toggle the stateful ones back. */
function setHost() {
  const steps = [];
  let at = 0.2;
  steps.push({ at, expect: { settled: true } });
  for (const icon of ICONS) {
    at = round2(at + 0.12);
    steps.push({ at, fire: icon.name });
  }
  at = round2(at + 0.04);
  steps.push({ at, set: { micLevel: 0.7 } });
  at = round2(at + 0.9);
  steps.push({
    at,
    expect: {
      states: Object.fromEntries(ICONS.map((ic) => [`${ic.name}Icon/move`, ic.toggle ? 'on' : 'rest'])),
      values: { 'micIcon/bar1.scaleX': { lt: 0.01 }, 'micIcon/slash.stroke.trimEnd': { near: 1, tol: 0.01 }, 'themeIcon/spark.scaleX': { near: 1, tol: 0.01 } },
    },
  });
  for (const icon of ICONS.filter((ic) => ic.toggle)) {
    at = round2(at + 0.1);
    steps.push({ at, fire: icon.name });
  }
  at = round2(at + 0.6);
  steps.push({ at, expect: { values: { 'micIcon/bar1.scaleX': { gt: 0.95 }, 'micIcon/bar2.scaleX': { gt: 0.05 } } } });
  at = round2(at + 0.04);
  steps.push({ at, set: { micLevel: 0 } });
  at = round2(at + 1.6);
  steps.push({
    at,
    expect: {
      settled: true,
      states: Object.fromEntries(ICONS.map((ic) => [`${ic.name}Icon/move`, ic.toggle ? 'off' : 'rest'])),
      values: { 'micIcon/bar0.scaleX': { lt: 0.01 }, 'settingsIcon/cog.rotation': { near: 60, tol: 0.05 } },
    },
  });
  return { seed: 1, until: round2(at + 0.1), steps };
}

/**
 * The recorded demo (~16 s): the pointer glides from icon to icon, hovers, presses. Stateful icons are
 * left on so the last frame shows the held states; the mic is talked into before it is muted.
 */
function setDemo() {
  const steps = [];
  let at = 0;
  let pos = [SET_W / 2, SET_H + 30];
  const push = (s) => steps.push({ at: round2(at), ...s });
  const glide = (to, dur = 0.26, n = 6) => {
    const from = pos;
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      at += dur / n;
      push({ pointer: [round2(from[0] + (to[0] - from[0]) * e), round2(from[1] + (to[1] - from[1]) * e)] });
    }
    pos = to;
  };
  push({ pointer: pos });
  at = 0.5;
  push({ expect: { settled: true } });
  ICONS.forEach((icon, i) => {
    const [cx, cy] = cellCenter(i);
    const p = [cx + 6, cy + 8];
    glide(p);
    at += 0.24;
    if (icon.name === 'mic') {
      for (const lv of [0.45, 0.9, 0.6, 1, 0.35]) {
        at += 0.16;
        push({ set: { micLevel: lv } });
      }
      at += 0.1;
      push({ expect: { values: { 'micIcon/bar1.scaleX': { gt: 0.2 } } } });
    }
    push({ down: p });
    at += 0.12;
    push({ up: p });
    at += 0.05;
    push({ expect: { states: { [`${icon.name}Icon/move`]: icon.toggle ? 'turnOn' : 'play' } } });
    at += icon.toggle ? 0.42 : Math.min(icon.clips.play.duration, 0.6) + 0.05;
  });
  glide([SET_W / 2, SET_H + 30], 0.4);
  at += 0.05;
  push({ pointer: null });
  at += 1.0;
  push({
    expect: {
      settled: true,
      states: Object.fromEntries(ICONS.map((ic) => [`${ic.name}Icon/move`, ic.toggle ? 'on' : 'rest'])),
    },
  });
  return { seed: 1, until: round2(at + 0.2), steps };
}

// ── Write ────────────────────────────────────────────────────────────────────────────────────
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;
const write = (rel, obj) => writeFileSync(join(DIR, rel), json(obj));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const icon of ICONS) {
    write(`icons/${icon.name}.wisp.json`, singleDoc(icon));
    const { pointer, host } = singleSims(icon);
    write(`icons/${icon.name}.sim.json`, pointer);
    write(`icons/${icon.name}-host.sim.json`, host);
  }
  write('icon-set.wisp.json', setDoc());
  write('icon-set.sim.json', setTour());
  write('icon-set-host.sim.json', setHost());
  write('icon-set-demo.sim.json', setDemo());
  // Labels: subset Inter Regular (OFL, examples/recap/fonts) to the characters the labels use.
  execFileSync(process.execPath, [
    join(ROOT, 'bin/wisp.mjs'), 'font', 'embed', join(DIR, 'icon-set.wisp.json'),
    '--name', 'ui', '--file', join(ROOT, 'examples/recap/fonts/Inter-Regular-subset.ttf'), '--from-doc',
  ], { cwd: ROOT, stdio: 'inherit' });
  console.log(`wrote icon-set.wisp.json (${SET_W}×${SET_H}) and ${ICONS.length} single icons`);
}
