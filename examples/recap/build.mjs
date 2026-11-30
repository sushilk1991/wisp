// Builder for examples/recap/recap.wisp.json ("Orbit", a personalised year-in-reading story).
//
//   node examples/recap/build.mjs
//
// The document is generated so its repeated structure (themes, twelve bars, eighteen slabs, five
// card palettes) stays consistent, then validated. Everything it reads lives in this folder:
// the two embedded fonts are in ./fonts (Inter, SIL OFL 1.1; see fonts/README.md).
//
// Deck model. Five full-screen cards are stacked in one list, later cards on top. Card i is revealed
// by a circular clip (`w<i>`) that blooms from the point where the viewer tapped, so moving forward
// opens the next card and moving back collapses it onto the previous one. Each radius is a spring
// of `card`, which makes rapid taps, mid-wipe reversals and a host that jumps `card` from 0 to 4
// continuous without any special cases. Dragging previews the bloom before it commits.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { W, H, ell, inst } from './lib.mjs';
import {
  digitsComponent, statComponent, orbitComponent, ringComponent, slabComponent, stackComponent, barComponent, chromeComponent,
} from './components.mjs';
import { card0, card1, card2, card3, card4 } from './cards.mjs';
import { writeSims } from './sims.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const WISP = path.join(root, 'bin/wisp.mjs');
const OUT = path.join(here, 'recap.wisp.json');
const R = 980; // wipe radius that covers the artboard from any point on it

const SAMPLE = {
  name: 'Maya',
  title: 'The Lighthouse Keeper’s Atlas',
  books: 27,
  pages: 9640,
  streak: 41,
  months: [2, 1, 3, 2, 2, 4, 5, 3, 2, 1, 1, 1],
};

// (the closing card's buttons only listen while it is the visible card and its bloom has mostly opened)
const description =
  'Orbit: a personalised year-in-reading story at phone size (390x844), five tap-through cards. ' +
  'Host contract. Inputs: `card` (0..4, the visible card; the viewer also moves it by tapping the right two thirds ' +
  '(next) or left third (back), or by swiping), `books` (0..999), `pages` (0..999999), `streak` (0..9999 days), ' +
  '`m0`..`m11` (0..999, books per month, January first), `name` (string, up to 40 characters: the reader\'s name) and `title` ' +
  '(string, up to 48 characters, the book of the year), `theme` (0 Dusk, 1 Paper, 2 Citrus; cross-dissolves). ' +
  'Changing any number restages its card: counters glide, the page tower regrows, bars re-rise, the ring refills. ' +
  'Inputs `sx`, `sy`, `pk` and `o1x`..`o4y` are gesture state kept by the document; hosts leave them alone. ' +
  'No triggers and no events: gestures, the closing card\'s Replay button and its theme swatches change `card` and `theme` themselves, so a host that wants to follow along listens for `input` events on those two. ' +
  'Pointer: forward the pointer, down and up in artboard coordinates; a drag or a tap anywhere on the artboard navigates. ' +
  'The greeting, name tag and title plate shrink to fit their containers via maxWidth (SPEC §18), so short strings keep their authored size and long ones stay readable inside their margins; shorten titles longer than 48 characters with an ellipsis before passing them in.';

function buildDoc() {
  const componentDefs = {
    digits: digitsComponent(),
    stat: statComponent(),
    orbit: orbitComponent(),
    ring: ringComponent(),
    slab: slabComponent(),
    stack: stackComponent(),
    bar: barComponent(),
    chrome: chromeComponent(),
    card0: card0(), card1: card1(), card2: card2(), card3: card3(), card4: card4(),
  };

  const monthInputs = Object.fromEntries(SAMPLE.months.map((v, i) => [`m${i}`, { type: 'number', default: v, min: 0, max: 999, note: `books finished in ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][i]}` }]));
  const wipeInputs = {};
  for (let i = 1; i <= 4; i++) {
    wipeInputs[`o${i}x`] = { type: 'number', default: 195, note: `where card ${i} blooms from (set by the tap)` };
    wipeInputs[`o${i}y`] = { type: 'number', default: 700 };
  }

  // card c's deck instance: cards 1..4 are clipped by their own wipe
  const cov = (i) => `prop("w${i}.rx")`;
  const nodes = [
    inst('c0', 'card0', {
      show: 'card == 0', gone: `card >= 1 && ${cov(1)} > 820`, tp: 'theme + 0',
      name: '${name}', books: 'books',
    }),
    ell('w1', 195, 700, 0, 0, { fill: '#000000', opacity: 0 }),
    inst('c1', 'card1', { show: 'card >= 1', gone: `card < 1 && ${cov(1)} < 8`, tp: 'theme + 3', pages: 'pages' }, { clip: 'w1' }),
    ell('w2', 195, 700, 0, 0, { fill: '#000000', opacity: 0 }),
    inst('c2', 'card2', {
      show: 'card >= 2', gone: `card < 2 && ${cov(2)} < 8`, tp: 'theme + 6', go: `card >= 2 && ${cov(2)} > 150`,
      ...Object.fromEntries(SAMPLE.months.map((_, i) => [`m${i}`, `m${i}`])),
    }, { clip: 'w2' }),
    ell('w3', 195, 700, 0, 0, { fill: '#000000', opacity: 0 }),
    inst('c3', 'card3', { show: 'card >= 3', gone: `card < 3 && ${cov(3)} < 8`, tp: 'theme + 9', streak: 'streak' }, { clip: 'w3' }),
    ell('w4', 195, 700, 0, 0, { fill: '#000000', opacity: 0 }),
    inst('c4', 'card4', {
      show: 'card >= 4', gone: `card < 4 && ${cov(4)} < 8`, tp: 'theme + 12',
      name: '${name}', title: '${title}', theme: 'theme', books: 'books', pages: 'pages', streak: 'streak',
      live: `card >= 4 && ${cov(4)} > 500`,
    }, { clip: 'w4' }),
    inst('chrome', 'chrome', { card: 'card', tp: 'theme + 0', tx: 'sx', ty: 'sy', press: 'pointer.down' }),
  ];

  // Drag preview: while the pointer is down, `pk` is the drag as a fraction (-1..1) after an 18 px dead zone.
  const PK = '(pointer.down ? pk : 0)';
  const bindings = [];
  for (let i = 1; i <= 4; i++) {
    const target = `card >= ${i} ? (card == ${i} && ${PK} < 0 ? ${R} + ${PK} * 880 : ${R}) : (card == ${i - 1} && ${PK} > 0 ? ${PK} * 330 : 0)`;
    bindings.push(
      { target: `w${i}.cx`, expr: `o${i}x`, mode: 'set', spring: { smooth: 0.09 } },
      { target: `w${i}.cy`, expr: `o${i}y`, mode: 'set', spring: { smooth: 0.09 } },
      { target: `w${i}.rx`, expr: target, mode: 'set', spring: { smooth: 0.26 } },
      { target: `w${i}.ry`, expr: target, mode: 'set', spring: { smooth: 0.26 } },
    );
  }

  // Gestures, decided on release from the position stored at press. Listeners are tried in order and
  // the first whose `when` holds runs, so the order is the priority.
  const origin = (i) => ({ [`o${i + 1}x`]: 'pointer.x', [`o${i + 1}y`]: 'pointer.y' });
  const listeners = [
    ...[0, 1, 2, 3].map((c) => ({ on: 'pointerdown', when: `card == ${c}`, do: [{ set: { sx: 'pointer.x', sy: 'pointer.y', pk: '0', ...origin(c) } }] })),
    { on: 'pointerdown', do: [{ set: { sx: 'pointer.x', sy: 'pointer.y', pk: '0' } }] },
    { on: 'pointermove', when: 'pointer.down', do: [{ set: { pk: 'clamp(sx - pointer.x > 18 ? (sx - pointer.x - 18) / 150 : (sx - pointer.x < -18 ? (sx - pointer.x + 18) / 150 : 0), -1, 1)' } }] },
    // The release is decided from `pk` (written only by moves while the finger is down, cleared at every
    // release), never from a stored press position: a press and a release that arrive in the same frame
    // (a trackpad tap, a dropped frame) leave pk at 0 and read as a plain tap.
    { on: 'pointerup', when: 'pk > 0.146', do: [{ set: { card: 'min(card + 1, 4)', pk: '0' } }] },
    { on: 'pointerup', when: 'pk < -0.146', do: [{ set: { card: 'max(card - 1, 0)', pk: '0' } }] },
    // a drag between 18 and 40 px is neither a tap nor a swipe: it cancels
    { on: 'pointerup', when: 'pk != 0', do: [{ set: { pk: '0' } }] },
    { on: 'pointerup', when: 'pointer.x < 120', do: [{ set: { card: 'max(card - 1, 0)', pk: '0' } }] },
    { on: 'pointerup', do: [{ set: { card: 'min(card + 1, 4)', pk: '0' } }] },
    { on: 'event', from: 'c4', name: 'replay', do: [{ set: { card: '0' } }] },
    { on: 'event', from: 'c4', name: 'theme0', do: [{ set: { theme: '0' } }] },
    { on: 'event', from: 'c4', name: 'theme1', do: [{ set: { theme: '1' } }] },
    { on: 'event', from: 'c4', name: 'theme2', do: [{ set: { theme: '2' } }] },
  ];

  return {
    wisp: '0.1',
    name: 'orbit-recap',
    description,
    artboard: { width: W, height: H, background: '#14102E' },
    fonts: { display: { data: '' }, ui: { data: '' } },
    components: componentDefs,
    nodes,
    machine: {
      inputs: {
        card: { type: 'number', default: 0, min: 0, max: 4, note: 'visible card, 0..4' },
        books: { type: 'number', default: SAMPLE.books, min: 0, max: 999 },
        pages: { type: 'number', default: SAMPLE.pages, min: 0, max: 999999 },
        streak: { type: 'number', default: SAMPLE.streak, min: 0, max: 9999, note: 'longest streak, in days' },
        ...monthInputs,
        name: { type: 'string', default: SAMPLE.name, maxLength: 40 },
        title: { type: 'string', default: SAMPLE.title, maxLength: 48 },
        theme: { type: 'number', default: 0, min: 0, max: 2, note: '0 Dusk, 1 Paper, 2 Citrus' },
        sx: { type: 'number', default: 0, note: 'gesture state: x where the press began' },
        sy: { type: 'number', default: 0, note: 'gesture state: y where the press began' },
        pk: { type: 'number', default: 0, min: -1, max: 1, note: 'gesture state: drag preview' },
        ...wipeInputs,
      },
      layers: [],
      listeners,
    },
    bindings,
  };
}

function embedFonts() {
  // Everything a host may send in a name or title: printable ASCII, Latin-1 and Latin Extended-A,
  // plus typographic punctuation. Subsetting happens once, here, at authoring time.
  const chars = [];
  for (let c = 0x20; c <= 0x7e; c++) chars.push(c);
  for (let c = 0xa0; c <= 0x17f; c++) chars.push(c);
  chars.push(0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x2190, 0x2192, 0x00d7);
  const text = String.fromCodePoint(...chars);
  for (const [name, file] of [['display', 'Inter-Bold-subset.ttf'], ['ui', 'Inter-Regular-subset.ttf']]) {
    execFileSync(process.execPath, [WISP, 'font', 'embed', OUT, '--name', name, '--file', path.join(here, 'fonts', file), '--chars', text], { cwd: root, stdio: 'inherit' });
  }
}

fs.writeFileSync(OUT, JSON.stringify(buildDoc(), null, 1) + '\n');
embedFonts();
console.log('wrote', path.relative(root, OUT));
writeSims(here);
