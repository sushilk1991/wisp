// Helpers shared by the Orbit recap builder: colours, themes, node factories, and `themed()`,
// which turns "@role" colours inside a component into a blend layer driven by one input.
//
// Theming without root access: a parent cannot pose the inside of an instance (SPEC §21, E193),
// so every component takes one number input, `tp = theme + 3 * pal` (theme 0..2, pal = the card
// whose palette it wears, 0..4), and colours itself through a 1D blend of constant-colour clips
// keyed on `tp`. The top-level card smooths `tp`, so a theme change cross-dissolves and the
// first frame never flashes the wrong theme.

export const W = 390;
export const H = 844;

// ── colours ───────────────────────────────────────────────────────────────────────
export const hexAlpha = (hex, a) => {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (!m) throw new Error(`hexAlpha: bad colour ${hex}`);
  return '#' + m[1] + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
};

// Roles: ink (type), bg (field), bg2 (soft blob), acc / acc2 / acc3 (accents), on (type on an accent fill).
export const THEMES = [
  {
    name: 'Dusk',
    base: { hi: '#FFD36B', paper: '#FFF4E6', ink: '#FFF4E6', bg: '#241A5C', bg2: '#3B2A8F', acc: '#FF7A59', acc2: '#FFD36B', acc3: '#B7A4FF', on: '#241A5C' },
    cards: [
      { bg: '#241A5C', bg2: '#3A2A8C', acc: '#FF7A59', acc2: '#FFD36B', acc3: '#B7A4FF', on: '#241A5C' },
      { bg: '#0E3B43', bg2: '#17606B', acc: '#FFD36B', acc2: '#FF7A59', acc3: '#7FE0C8', on: '#0E3B43' },
      { bg: '#3A1650', bg2: '#5B2A7A', acc: '#7FE0C8', acc2: '#FFD36B', acc3: '#FF8FB8', on: '#2B0F3C' },
      { bg: '#13254F', bg2: '#1F4590', acc: '#FF8FB8', acc2: '#FFD36B', acc3: '#8FB8FF', on: '#13254F' },
      { bg: '#2A1445', bg2: '#4A2670', acc: '#FF7A59', acc2: '#FFD36B', acc3: '#7FE0C8', on: '#2A1445' },
    ],
  },
  {
    name: 'Paper',
    base: { hi: '#B8420F', paper: '#FFFDF7', ink: '#1E2433', bg: '#F7EBDA', bg2: '#EFD9BC', acc: '#E8573C', acc2: '#F2A93B', acc3: '#2F8F77', on: '#FFF8EE' },
    cards: [
      { bg: '#F7EBDA', bg2: '#F0D8B8', acc: '#E8573C', acc2: '#F2A93B', acc3: '#2F8F77', on: '#FFF8EE' },
      { bg: '#E4EFDF', bg2: '#C9E2C4', acc: '#1F7A5C', acc2: '#E8573C', acc3: '#F2A93B', on: '#F4FBF1' },
      { bg: '#F9E1D2', bg2: '#F3C6AC', acc: '#7A4FD6', acc2: '#E8573C', acc3: '#2F8F77', on: '#FFF8EE' },
      { bg: '#E1E8F7', bg2: '#C4D2F0', acc: '#2F5BD6', acc2: '#F2A93B', acc3: '#E8573C', on: '#F3F6FF' },
      { bg: '#F4E2EC', bg2: '#EBC6D9', acc: '#D6407A', acc2: '#F2A93B', acc3: '#2F8F77', on: '#FFF5FA' },
    ],
  },
  {
    name: 'Citrus',
    base: { hi: '#14213D', paper: '#FFFFFF', ink: '#14213D', bg: '#FFD23F', bg2: '#FFE27A', acc: '#14213D', acc2: '#FF4D2E', acc3: '#FFFFFF', on: '#FFF3C4' },
    cards: [
      { bg: '#FFD23F', bg2: '#FFE27A', acc: '#14213D', acc2: '#FF4D2E', acc3: '#FFFFFF', on: '#FFF3C4' },
      { bg: '#6FE3C1', bg2: '#A5F0D8', acc: '#14213D', acc2: '#FF4D2E', acc3: '#FFFFFF', on: '#D8FFF1' },
      { bg: '#FF9B7A', bg2: '#FFC2AA', acc: '#14213D', acc2: '#FFFFFF', acc3: '#FFE27A', on: '#FFE9DF' },
      { bg: '#9BC4FF', bg2: '#C6DDFF', acc: '#14213D', acc2: '#FF4D2E', acc3: '#FFFFFF', on: '#E4F0FF' },
      { bg: '#FF8DB4', bg2: '#FFB9D1', acc: '#14213D', acc2: '#FFE27A', acc3: '#FFFFFF', on: '#FFE4EE' },
    ],
  },
];

// "@ink", "@acc/40" (role, optional alpha percent) → concrete colour for (theme, pal).
export function resolveRole(spec, theme, pal) {
  const m = /^@([a-z0-9]+)(?:\/(\d+))?$/i.exec(spec);
  if (!m) throw new Error(`bad role ${spec}`);
  const t = THEMES[theme];
  const hex = (t.cards[pal] && t.cards[pal][m[1]]) || t.base[m[1]];
  if (!hex) throw new Error(`unknown role ${m[1]}`);
  return m[2] === undefined ? hex : hexAlpha(hex, Number(m[2]) / 100);
}

// ── node factories ──────────────────────────────────────────────────────────────
export const rect = (id, cx, cy, width, height, o = {}) => ({ id, type: 'rect', cx, cy, width, height, ...o });
export const ell = (id, cx, cy, rx, ry, o = {}) => ({ id, type: 'ellipse', cx, cy, rx, ry, ...o });
export const path = (id, d, o = {}) => ({ id, type: 'path', d, ...o });
export const grp = (id, origin, children, o = {}) => ({ id, type: 'group', origin, children, ...o });
export const txt = (id, text, at, size, o = {}) => ({ id, type: 'text', text, font: 'ui', size, at, ...o });
export const inst = (id, of, inputs, o = {}) => ({ id, type: 'instance', of, inputs, ...o });
export const line = (color, width, extra = {}) => ({ color, width, ...extra });

// Keyframes: k(t, v, ease?) → { t, v, ease }
export const k = (t, v, ease) => (ease ? { t, v, ease } : { t, v });

// ── themed components ───────────────────────────────────────────────────────────
// Walk a component's nodes, swap "@role" colours for their default, remember which property
// path carries which role, then add the `tp` input, one constant-colour clip per (pal, theme),
// and a `theme` layer that blends them by `tp`.
export function themed(def, { pals = [0] } = {}) {
  const found = new Map(); // property path → role spec
  const isRole = (s) => typeof s === 'string' && s.startsWith('@');
  const dflt = (spec) => resolveRole(spec, 0, pals[0]);
  const visit = (nodes) => {
    for (const n of nodes) {
      if (isRole(n.fill)) { found.set(`${n.id}.fill`, n.fill); n.fill = dflt(n.fill); }
      else if (n.fill && typeof n.fill === 'object' && Array.isArray(n.fill.stops)) {
        n.fill.stops.forEach((s, i) => {
          if (isRole(s.color)) { found.set(`${n.id}.fill.stops.${i}.color`, s.color); s.color = dflt(s.color); }
        });
      }
      if (n.stroke && isRole(n.stroke.color)) { found.set(`${n.id}.stroke.color`, n.stroke.color); n.stroke.color = dflt(n.stroke.color); }
      if (n.children) visit(n.children);
    }
  };
  visit(def.nodes);
  const out = { ...def };
  out.machine = { ...(def.machine || {}) };
  out.machine.inputs = { tp: { type: 'number', default: 3 * pals[0], min: 0, max: 14 }, ...(def.machine?.inputs || {}) };
  out.clips = { ...(def.clips || {}) };
  const entries = [];
  for (const p of pals) {
    for (let th = 0; th < THEMES.length; th++) {
      const name = `look_p${p}_t${th}`;
      const tracks = {};
      for (const [path_, spec] of found) tracks[path_] = resolveRole(spec, th, p);
      out.clips[name] = { duration: 1, loop: 'loop', tracks };
      entries.push({ clip: name, at: 3 * p + th });
    }
  }
  out.machine.layers = [
    { name: 'theme', initial: 'look', states: { look: { blend: { input: 'tp', clips: entries } } } },
    ...(def.machine?.layers || []),
  ];
  return out;
}

// Number formatting helpers for expressions.
export const num = (n) => String(Math.round(n * 1e4) / 1e4);

// ── entrance choreography ───────────────────────────────────────────────────────────
// Builds one `once` clip whose first-key values are also the card's `hidden` pose, so entering the
// card is continuous by construction. Everything is an offset from rest (y, scale, rotation) or an
// absolute 0..1 (opacity, trim), and every move ends exactly on the authored rest value.
export class Enter {
  constructor() { this.tracks = {}; this.end = 0; }
  track(p, keys) {
    this.tracks[p] = keys;
    this.end = Math.max(this.end, keys[keys.length - 1].t);
    return this;
  }
  // slide up + fade in
  // `base` is the node's authored y when it has one (an instance placed with y); tracks are absolute.
  rise(id, { at = 0, dy = 26, dur = 0.55, ease = 'outCubic', fade = 0.6, base = 0 } = {}) {
    this.track(`${id}.y`, [...(at > 0.04 ? [k(0, base + dy), k(at, base + dy)] : [k(0, base + dy)]), k(at + dur, base, ease)]);
    if (fade) this.track(`${id}.opacity`, [...(at > 0.04 ? [k(0, 0), k(at, 0)] : [k(0, 0)]), k(at + dur * fade, 1, 'outSine')]);
    return this;
  }
  // scale pop with overshoot
  pop(id, { at = 0, dur = 0.5, from = 0, ease = 'outBack', fade = 0.35, rot = 0 } = {}) {
    const lead = (v) => (at > 0.04 ? [k(0, v), k(at, v)] : [k(0, v)]);
    this.track(`${id}.scale`, [...lead(from), k(at + dur, 1, ease)]);
    if (fade) this.track(`${id}.opacity`, [...lead(0), k(at + dur * fade, 1, 'outSine')]);
    if (rot) this.track(`${id}.rotation`, [...lead(rot), k(at + dur, 0, ease)]);
    return this;
  }
  fade(id, { at = 0, dur = 0.4 } = {}) {
    this.track(`${id}.opacity`, [...(at > 0.04 ? [k(0, 0), k(at, 0)] : [k(0, 0)]), k(at + dur, 1, 'outSine')]);
    return this;
  }
  clip(name = 'enter') { return { [name]: { duration: Math.max(this.end, 0.1) + 0.05, loop: 'once', tracks: this.tracks } }; }
  pose() {
    const out = {};
    for (const [p, keys] of Object.entries(this.tracks)) out[p] = keys[0].v;
    return out;
  }
}

// The standard card machine: `hidden` (held pose) → `in` (entrance clip) and back. `show` and
// `gone` come from the root (see build.mjs). Leaving crossfades, so resets never pop.
export function enterLayer(enter, { showWhen, goneWhen, extraStates = {}, extraTransitions = [] } = {}) {
  return {
    name: 'enter', initial: 'hidden',
    states: { hidden: { pose: 'hidden' }, in: { clip: 'enter' }, ...extraStates },
    transitions: [
      { from: 'hidden', to: 'in', when: showWhen, duration: 0 },
      { from: 'in', to: 'hidden', when: goneWhen, duration: 0.3 },
      ...extraTransitions,
    ],
  };
}
