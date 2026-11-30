// Sim scripts for the Orbit recap, written next to the document by build.mjs.
//
//   recap.sim.json            the full tour with expects: tap through all five cards, switch themes, replay
//   recap-tour.sim.json       the same walk, tighter, with a swipe: the script behind docs/media/recap.gif
//   recap-gestures.sim.json   tap, swipe, drag preview, slop, clamps, host jumps, mid-wipe reversals, cancel
//   recap-inputs.sim.json     every host input: numbers up and down, strings, themes, restaging
//   recap-extremes.sim.json   longest names and titles, biggest numbers, empty data: bounds must hold
//
// A tap is a press and a release in separate frames (80 ms apart), the way a finger or mouse
// delivers it. Run any of them with:
//   ./bin/wisp.mjs sim examples/recap/recap.wisp.json --script examples/recap/<name>.sim.json --check-continuity --no-snapshots
import fs from 'node:fs';
import path from 'node:path';

const tap = (at, x, y) => [{ at, down: [x, y] }, { at: +(at + 0.08).toFixed(3), up: [x, y] }];
const swipe = (at, x0, y0, x1, y1, steps = 6, dur = 0.24) => [
  { at, down: [x0, y0] },
  ...Array.from({ length: steps }, (_, i) => ({ at: +(at + 0.03 + (dur * (i + 1)) / steps).toFixed(3), pointer: [Math.round(x0 + ((x1 - x0) * (i + 1)) / steps), Math.round(y0 + ((y1 - y0) * (i + 1)) / steps)] })),
  { at: +(at + 0.06 + dur).toFixed(3), up: [x1, y1] },
];
const val = (o) => ({ values: o });
const txtEq = (p, s) => [p, { eq: s }];
const digits = (base, n) => Object.fromEntries(String(n).split('').reverse().map((ch, i) => txtEq(`${base}/d${i}.text`, ch)));

// ── 1. the tour ───────────────────────────────────────────────────────────────────────────
function tour() {
  const steps = [];
  // card 0: books count up to 27
  steps.push({ at: 0.4, expect: val({ 'c0/hero/num/d0.text': { eq: '0' }, 'c0/hero/num/d1.opacity': { lt: 0.3 } }) }); // the beat before the count starts
  steps.push({ at: 3.0, expect: { values: { ...digits('c0/hero/num', 27), 'c0/pillText.text': { eq: 'one every 13.5 days' } }, drawn: ['c0/hero/num/d0', 'c0/hero/num/d1', 'c0/hiB'] } });
  steps.push(...tap(3.3, 300, 560));
  steps.push({ at: 3.7, expect: val({ 'w1.rx': { gt: 150 } }) });
  // card 1: 9,640 pages, a tower of 16 slabs
  steps.push({ at: 7.0, expect: { values: { ...digits('c1/hero/num', 9640), 'c1/hero/num/comma.opacity': { gt: 0.9 }, 'c1/tower/s15/sq.opacity': { gt: 0.9 }, 'c1/tower/s16/sq.opacity': { lt: 0.1 }, 'c1/tower/s17/sq.opacity': { lt: 0.1 } } } });
  steps.push(...tap(7.2, 300, 560));
  // card 2: July is the best month (5 books); the bars have risen
  steps.push({ at: 10.5, expect: { values: { 'c2/mn6.opacity': { gt: 0.9 }, 'c2/mn0.opacity': { lt: 0.1 }, 'c2/b6/body.height': { near: 300, tol: 12 }, 'c2/b0/body.height': { near: 120, tol: 12 }, 'c2/b11/body.height': { near: 60, tol: 12 } } } });
  steps.push(...tap(10.7, 300, 560));
  // card 3: 41 of 60 days, the ring is 41/60 full
  steps.push({ at: 14.4, expect: { values: { ...digits('c3/hero/num', 41), 'c3/streakRing/arc.stroke.trimEnd': { near: 41 / 60, tol: 0.01 }, 'c3/mileNext.opacity': { gt: 0.9 }, 'c3/mileHit.opacity': { lt: 0.1 } } } });
  steps.push(...tap(14.6, 300, 560));
  // card 4: closing, with the three theme swatches
  steps.push({ at: 19.0, expect: { values: { 'c4/tagName.text': { eq: 'Maya' }, 'c4/plateTitle.text': { eq: 'The Lighthouse Keeper’s Atlas' }, ...digits('c4/t0/num', 27), ...digits('c4/t2/num', 41) }, drawn: ['c4/tagName', 'c4/plateTitle', 'c4/replayText'] } });
  steps.push(...tap(19.3, 208, 802)); // Paper
  steps.push({ at: 20.7, expect: val({ theme: { eq: 1 } }) });
  steps.push(...tap(20.9, 248, 802)); // Citrus
  steps.push({ at: 22.3, expect: val({ theme: { eq: 2 } }) });
  steps.push(...tap(22.5, 168, 802)); // back to Dusk
  steps.push({ at: 23.9, expect: val({ theme: { eq: 0 } }) });
  steps.push(...tap(24.1, 195, 748)); // Replay
  steps.push({ at: 24.3, expect: val({ card: { eq: 0 } }) });
  // the story starts over: card 0 counts up again, from zero
  steps.push({ at: 24.6, expect: val({ 'c0/hero/num/d0.text': { eq: '0' }, 'c0/hero/num/d1.opacity': { lt: 0.3 } }) });
  steps.push({ at: 28.0, expect: val({ ...digits('c0/hero/num', 27) }) });
  return { seed: 1, until: 28.4, steps };
}

// ── 1b. the short tour (the GIF) ───────────────────────────────────────────────────────────
// Same walk, tighter: one swipe instead of a tap, three theme swatches, then Replay.
function shortTour() {
  const steps = [];
  steps.push({ at: 2.2, expect: { values: { ...digits('c0/hero/num', 27) } } });
  steps.push(...tap(2.4, 300, 560));
  steps.push({ at: 5.0, expect: { values: { ...digits('c1/hero/num', 9640) } } });
  steps.push(...swipe(5.1, 330, 520, 120, 520, 7, 0.32));
  steps.push({ at: 7.5, expect: val({ 'c2/mn6.opacity': { gt: 0.9 }, 'c2/b6/body.height': { near: 300, tol: 12 } }) });
  steps.push(...tap(7.6, 300, 560));
  steps.push({ at: 10.1, expect: val({ 'c3/streakRing/arc.stroke.trimEnd': { near: 41 / 60, tol: 0.01 } }) });
  steps.push(...tap(10.2, 300, 560));
  steps.push({ at: 12.6, expect: val({ 'c4/tagName.text': { eq: 'Maya' } }) });
  steps.push(...tap(12.7, 208, 802)); // Paper
  steps.push({ at: 13.7, expect: val({ theme: { eq: 1 } }) });
  steps.push(...tap(13.8, 248, 802)); // Citrus
  steps.push({ at: 14.8, expect: val({ theme: { eq: 2 } }) });
  steps.push(...tap(14.9, 168, 802)); // Dusk
  steps.push({ at: 15.9, expect: val({ theme: { eq: 0 } }) });
  // the host changes the reader and the data: the closing card restages in place
  steps.push({ at: 16.0, set: { name: 'Alexandria', pages: 15200 } });
  steps.push({ at: 17.9, expect: { values: { 'c4/tagName.text': { eq: 'Alexandria' }, ...digits('c4/t1/num', 15200) } } });
  steps.push(...tap(18.0, 195, 748)); // Replay, and a bigger year
  steps.push({ at: 18.1, set: { books: 64 } });
  steps.push({ at: 18.5, expect: val({ card: { eq: 0 } }) });
  steps.push({ at: 21.0, expect: { values: { ...digits('c0/hero/num', 64), 'c0/pillText.text': { eq: 'one every 5.7 days' } } } });
  return { seed: 1, until: 21.4, steps };
}

// ── 2. gestures ───────────────────────────────────────────────────────────────────────────
const shift = (steps, d) => steps.map((st) => ({ ...st, at: +(st.at + d).toFixed(3) }));

// A press and a release in the same frame (a trackpad tap, a dropped frame, Studio's click) must navigate
// exactly like two frames: the first click ever, a click 200 px from the last press, a click on the left.
function clicks() {
  const c = [];
  c.push({ at: 0.5, click: [300, 500] }, { at: 0.9, expect: val({ card: { eq: 1 }, o1x: { eq: 300 }, o1y: { eq: 500 } }) });
  c.push({ at: 1.5, click: [100, 500] }, { at: 1.9, expect: val({ card: { eq: 0 } }) });
  c.push({ at: 2.5, click: [330, 300] }, { at: 2.9, expect: val({ card: { eq: 1 } }) });
  c.push({ at: 3.5, click: [60, 700] }, { at: 3.9, expect: val({ card: { eq: 0 } }) });
  return c;
}

function gestures() {
  const s = [];
  const at = (t, expect) => s.push({ at: t, expect });
  // tap right -> next, tap left -> back, clamp at the start
  s.push(...tap(1.0, 300, 500)); at(1.3, val({ card: { eq: 1 } }));
  s.push(...tap(2.0, 60, 500)); at(2.3, val({ card: { eq: 0 } }));
  s.push(...tap(3.0, 60, 500)); at(3.3, val({ card: { eq: 0 } }));
  // swipe left -> next (exactly one), swipe right -> back (exactly one)
  s.push(...swipe(4.0, 320, 400, 120, 400)); at(4.6, val({ card: { eq: 1 } }));
  s.push(...swipe(5.2, 100, 400, 300, 400)); at(5.8, val({ card: { eq: 0 } }));
  // a drag of 25 px is neither a tap nor a swipe: nothing happens, and nothing is left previewed
  s.push(...swipe(6.4, 200, 400, 225, 400, 3, 0.1)); at(7.0, { values: { card: { eq: 0 }, pk: { eq: 0 }, 'w1.rx': { lt: 2 } } });
  // a drag in progress previews the bloom, releasing without committing puts it back
  s.push({ at: 7.5, down: [300, 500] }, { at: 7.6, pointer: [240, 500] }, { at: 7.7, pointer: [200, 500] }, { at: 8.2, expect: val({ 'w1.rx': { gt: 20 }, card: { eq: 0 } }) });
  s.push({ at: 8.3, pointer: [270, 500] }, { at: 8.4, up: [270, 500] }, { at: 9.2, expect: val({ 'w1.rx': { lt: 2 }, card: { eq: 0 } }) });
  // a cancelled press (the system took the touch away) ignores any preview and navigates nowhere
  s.push({ at: 9.6, down: [300, 500] }, { at: 9.7, pointer: [180, 500] }, { at: 9.8, cancel: true }, { at: 10.6, expect: val({ 'w1.rx': { lt: 2 }, card: { eq: 0 } }) });
  // hosts can jump: 0 -> 4 and then back to 1 while the wipes are still moving
  s.push({ at: 11.0, set: { card: 4 } }, { at: 11.3, set: { card: 1 } }, { at: 13.5, expect: val({ 'w1.rx': { gt: 700 }, 'w2.rx': { lt: 8 }, 'w4.rx': { lt: 8 }, card: { eq: 1 } }) });
  // a tap forward then straight back inside 150 ms: continuous, ends on the original card
  s.push(...tap(14.0, 300, 500), ...tap(14.15, 60, 500)); at(15.5, val({ card: { eq: 1 }, 'w2.rx': { lt: 8 } }));
  // clamp at the end; taps on the closing card's empty space go nowhere
  s.push({ at: 16.0, set: { card: 4 } }, ...tap(18.0, 330, 300)); at(18.4, val({ card: { eq: 4 } }));
  // hit-test guard: the hidden closing card's buttons must not eat taps on card 0
  s.push({ at: 19.0, set: { card: 0 } }); at(22.0, val({ 'w4.rx': { lt: 8 } }));
  s.push(...tap(22.2, 195, 748)); at(22.6, val({ card: { eq: 1 } }));
  s.push(...tap(23.2, 208, 802)); at(23.6, val({ card: { eq: 2 }, theme: { eq: 0 } }));
  // card 4's buttons only answer while it is the visible card: right after leaving it (its copy is still
  // collapsing under the clip) a tap on Replay's or a swatch's spot goes to the card showing, not to them
  s.push({ at: 24.2, set: { card: 4 } }); at(27.6, val({ card: { eq: 4 } }));
  s.push(...tap(27.7, 60, 400)); at(28.0, val({ card: { eq: 3 } }));
  s.push(...tap(28.1, 195, 748)); at(28.6, val({ card: { eq: 4 }, theme: { eq: 0 } }));
  s.push(...tap(31.5, 60, 400), ...tap(31.8, 208, 802)); at(32.5, val({ card: { eq: 4 }, theme: { eq: 0 } }));
  // ...and not while it is still opening: a second tap on Replay's spot 150 ms into the bloom is a plain forward tap
  s.push({ at: 33.0, set: { card: 3 } }, ...tap(36.5, 195, 748), ...tap(36.7, 195, 748)); at(37.4, val({ card: { eq: 4 } }));
  return { seed: 1, until: 43, steps: [...clicks(), ...shift(s, 5)] };
}

// ── 3. inputs ─────────────────────────────────────────────────────────────────────────────
function inputs() {
  const s = [];
  const at = (t, expect) => s.push({ at: t, expect });
  // card 0: books 27 -> 0 -> 999 -> 5
  at(3.0, val(digits('c0/hero/num', 27)));
  s.push({ at: 3.1, set: { books: 999 } }); at(5.5, { values: { ...digits('c0/hero/num', 999), 'c0/pillText.text': { eq: 'one every 0.4 days' } } });
  s.push({ at: 5.6, set: { books: 0 } }); at(8.0, { values: { 'c0/hero/num/d0.text': { eq: '0' }, 'c0/hero/num/d0.opacity': { gt: 0.9 }, 'c0/hero/num/d1.opacity': { lt: 0.3 }, 'c0/pillText.text': { eq: 'one every 365.0 days' } } });
  s.push({ at: 8.1, set: { books: 5, card: 1 } });
  // card 1: pages 9,640 -> 999,999 -> 1 -> 300
  at(12.0, val({ ...digits('c1/hero/num', 9640), 'c1/tower/s15/sq.opacity': { gt: 0.9 } }));
  s.push({ at: 12.1, set: { pages: 999999 } }); at(15.5, { values: { ...digits('c1/hero/num', 999999), 'c1/tower/s17/sq.opacity': { gt: 0.9 } } });
  s.push({ at: 15.6, set: { pages: 1 } }); at(18.5, { values: { ...digits('c1/hero/num', 1), 'c1/tower/s0/sq.opacity': { gt: 0.9 }, 'c1/tower/s1/sq.opacity': { lt: 0.1 }, 'c1/tower/s17/sq.opacity': { lt: 0.1 } } });
  s.push({ at: 18.6, set: { pages: 4200, card: 2 } });
  // card 2: months, then all zeros, then a flat year, then one big month
  at(22.0, val({ 'c2/mn6.opacity': { gt: 0.9 }, 'c2/b6/body.height': { near: 300, tol: 12 } }));
  s.push({ at: 22.1, set: { m6: 1, m2: 9 } }); at(25.0, val({ 'c2/mn2.opacity': { gt: 0.9 }, 'c2/mn6.opacity': { lt: 0.1 }, 'c2/b2/body.height': { near: 300, tol: 12 }, 'c2/b6/body.height': { near: 33, tol: 8 } }));
  s.push({ at: 25.1, set: { m0: 0, m1: 0, m2: 0, m3: 0, m4: 0, m5: 0, m6: 0, m7: 0, m8: 0, m9: 0, m10: 0, m11: 0 } }); at(28.0, val({ 'c2/mnNone.opacity': { gt: 0.9 }, 'c2/mn2.opacity': { lt: 0.1 }, 'c2/b2/body.height': { near: 9, tol: 2 } }));
  s.push({ at: 28.1, set: { m0: 3, m1: 3, m2: 3, m3: 3, m4: 3, m5: 3, m6: 3, m7: 3, m8: 3, m9: 3, m10: 3, m11: 3, card: 3 } });
  // card 3: streak 41 -> 7 (milestone reached) -> 365 -> 9999
  at(31.5, val({ ...digits('c3/hero/num', 41), 'c3/streakRing/arc.stroke.trimEnd': { near: 41 / 60, tol: 0.01 } }));
  s.push({ at: 31.6, set: { streak: 7 } }); at(34.5, val({ ...digits('c3/hero/num', 7), 'c3/streakRing/arc.stroke.trimEnd': { near: 1, tol: 0.01 }, 'c3/mileHit.opacity': { gt: 0.9 }, 'c3/mileNext.opacity': { lt: 0.1 } }));
  s.push({ at: 34.6, set: { streak: 365 } }); at(38.0, val({ 'c3/streakRing/arc.stroke.trimEnd': { near: 1, tol: 0.01 }, 'c3/mileHit.opacity': { gt: 0.9 } }));
  s.push({ at: 38.1, set: { streak: 9999 } }); at(41.5, val({ ...digits('c3/hero/num', 9999) }));
  s.push({ at: 41.6, set: { streak: 41, card: 4 } });
  // card 4: strings, books/pages again, themes
  at(45.0, val({ 'c4/tagName.text': { eq: 'Maya' }, ...digits('c4/t2/num', 41) }));
  s.push({ at: 45.1, set: { name: 'Åsa-Linnéa', title: 'Ficciones', books: 12, pages: 5400, theme: 1 } });
  at(48.0, val({ 'c4/tagName.text': { eq: 'Åsa-Linnéa' }, 'c4/plateTitle.text': { eq: 'Ficciones' }, ...digits('c4/t0/num', 12), ...digits('c4/t1/num', 5400) }));
  s.push({ at: 48.1, set: { theme: 2 } }); s.push({ at: 49.0, set: { theme: 0 } });
  // control characters are stripped, over-long strings are cut to maxLength (40)
  s.push({ at: 49.5, set: { name: 'Maya\u0007 Rose Elizabeth Anne-Marie Montgomery-Smythe' } }); at(50.2, val({ 'c4/tagName.text': { eq: 'Maya Rose Elizabeth Anne-Marie Montgomer' } }));
  // the three themes recolour a card and a node nested three components deep
  s.push({ at: 51.0, set: { theme: 1 } }); at(54.2, val({ 'c4/bg.fill': { eq: '#f4e2ec' }, 'c4/t0/num/d0.fill': { eq: '#1e2433' } }));
  s.push({ at: 54.3, set: { theme: 2 } }); at(57.5, val({ 'c4/bg.fill': { eq: '#ff8db4' }, 'c4/t0/num/d0.fill': { eq: '#14213d' } }));
  s.push({ at: 57.6, set: { theme: 0 } }); at(60.8, val({ 'c4/bg.fill': { eq: '#2a1445' }, 'c4/t0/num/d0.fill': { eq: '#fff4e6' } }));
  return { seed: 1, until: 61, steps: s };
}

// ── 4. extremes ───────────────────────────────────────────────────────────────────────────
function extremes() {
  const s = [];
  const at = (t, expect) => s.push({ at: t, expect });
  const LONG_NAME = 'Alexandria Elizabeth Montgomery-Ashworth'; // 40 characters
  const LONG_TITLE = 'The Extraordinary Chronicle of the Glass Compass'; // 48 characters
  if (LONG_NAME.length !== 40) throw new Error(`expected 40-char LONG_NAME, got ${LONG_NAME.length}`);
  if (LONG_TITLE.length !== 48) throw new Error(`expected 48-char LONG_TITLE, got ${LONG_TITLE.length}`);

  // default short strings keep their authored sizes (fitSize === size)
  at(0.05, val({ 'c0/hiA.fitSize': { eq: 19 }, 'c4/tagName.fitSize': { eq: 26 }, 'c4/plateTitle.fitSize': { eq: 16 } }));
  s.push({ at: 0.1, set: { name: LONG_NAME, title: LONG_TITLE, books: 999, pages: 999999, streak: 9999 } });
  // card 0: 40-character name shrinks to fit inside the 28 px margins, and the three-digit hero fits
  at(3.5, {
    values: { 'c0/hiA.text': { eq: `This year, ${LONG_NAME},` }, 'c0/hiA.fitSize': { lt: 19, gt: 8 } },
    bounds: { 'c0/hiA': { within: [20, 150, 350, 40] }, 'c0/hero/num/d2': { within: [20, 330, 350, 240] }, 'c0/pillText': { within: [60, 680, 270, 40] } },
  });
  s.push({ at: 3.6, set: { card: 1 } });
  at(7.5, { bounds: { 'c1/hero/num/d5': { within: [20, 180, 350, 120] }, 'c1/hero/num/d0': { within: [20, 180, 350, 120] }, 'c1/hero/num/comma': { within: [20, 180, 350, 130] } } });
  s.push({ at: 7.6, set: { card: 2 } });
  s.push({ at: 7.7, set: { m0: 999, m1: 999, m2: 999, m3: 999, m4: 999, m5: 999, m6: 999, m7: 999, m8: 999, m9: 999, m10: 999, m11: 999 } });
  at(11.5, { bounds: { 'c2/b0/body': { within: [30, 380, 340, 330] }, 'c2/b11/val': { within: [30, 330, 340, 380] }, 'c2/mn0': { within: [20, 150, 350, 120] } } });
  s.push({ at: 11.6, set: { card: 3 } });
  at(15.5, { bounds: { 'c3/hero/num/d3': { within: [90, 440, 210, 140] }, 'c3/hero/num/d0': { within: [90, 440, 210, 140] }, 'c3/mileHit': { within: [45, 690, 300, 50] } } });
  s.push({ at: 15.6, set: { card: 4 } });
  // card 4: 40-character name and 48-character title shrink below authored size and stay inside their plates
  at(20.0, {
    values: {
      'c4/tagName.text': { eq: LONG_NAME },
      'c4/tagName.fitSize': { lt: 26, gt: 10 },
      'c4/plateTitle.text': { eq: LONG_TITLE },
      'c4/plateTitle.fitSize': { lt: 16, gt: 9 },
    },
    bounds: { 'c4/tagName': { within: [42, 360, 306, 50] }, 'c4/plateTitle': { within: [86, 470, 260, 30] }, 'c4/t1/num/d5': { within: [150, 590, 90, 60] } },
  });
  // shortest name: one letter, keeps authored size
  s.push({ at: 20.1, set: { name: 'J', title: '' } });
  at(21.0, {
    values: { 'c4/tagName.fitSize': { eq: 26 }, 'c4/plateTitle.fitSize': { eq: 16 } },
    bounds: { 'c4/tagName': { within: [42, 360, 306, 50] } },
  });
  // default short strings on card 4 keep their authored sizes unchanged
  s.push({ at: 21.1, set: { name: 'Maya', title: 'The Lighthouse Keeper’s Atlas' } });
  at(21.5, {
    values: { 'c4/tagName.fitSize': { eq: 26 }, 'c4/plateTitle.fitSize': { eq: 16 }, 'c0/hiA.fitSize': { eq: 19 } },
    bounds: { 'c4/tagName': { within: [42, 360, 306, 50] }, 'c4/plateTitle': { within: [86, 470, 260, 30] } },
  });
  // 40 characters in ALL CAPS still fits inside the name tag (334 px wide at x 28..362) and greeting
  s.push({ at: 21.6, set: { name: LONG_NAME.toUpperCase() } });
  at(22.4, {
    values: { 'c4/tagName.fitSize': { lt: 26, gt: 8 }, 'c0/hiA.fitSize': { lt: 19, gt: 6 } },
    bounds: { 'c4/tagName': { within: [42, 360, 306, 50] }, 'c4/tagLabel': { within: [30, 350, 330, 20] } },
  });
  s.push({ at: 23.4, set: { card: 0 } }); at(27.5, { bounds: { 'c0/hiA': { within: [20, 150, 350, 40] } } });
  s.push({ at: 27.6, set: { card: 4, name: '', title: '' } }); at(30.4, val({ 'c4/tagName.text': { eq: '' }, 'c4/plateTitle.text': { eq: '' }, 'c4/tagName.fitSize': { eq: 26 }, 'c4/plateTitle.fitSize': { eq: 16 } }));
  // "September" is the widest month name; give it the peak, then fill the year with 999s
  s.push({ at: 30.5, set: { card: 2, name: 'Maya', m0: 1, m1: 1, m2: 1, m3: 1, m4: 1, m5: 1, m6: 1, m7: 1, m8: 9, m9: 1, m10: 1, m11: 1 } });
  at(34.0, { bounds: { 'c2/mn8': { within: [20, 150, 350, 120] } }, values: { 'c2/mn8.opacity': { gt: 0.9 } } });
  s.push({ at: 34.1, set: { m0: 999, m1: 999, m2: 999, m3: 999, m4: 999, m5: 999, m6: 999, m7: 999, m8: 999, m9: 999, m10: 999, m11: 999 } });
  // three-digit value labels stay inside their own 27 px cell, so neighbours never touch
  at(37.6, { bounds: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c2/b${i}/val`, { within: [46.5 + i * 27 - 13.5, 330, 27, 50] }])) });
  return { seed: 1, until: 38, steps: s };
}

export function writeSims(dir) {
  const files = { 'recap.sim.json': tour(), 'recap-tour.sim.json': shortTour(), 'recap-gestures.sim.json': gestures(), 'recap-inputs.sim.json': inputs(), 'recap-extremes.sim.json': extremes() };
  for (const [name, sim] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(sim, null, 1) + '\n');
}
