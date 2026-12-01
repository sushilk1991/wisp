// Builds bones.wisp.json: Saffron, a cat rigged with bones (spec §22).
//
//   node examples/bones/build.mjs            # writes bones.wisp.json beside this file
//   node examples/bones/build.mjs out.json   # writes somewhere else, to try a change
//
// Two techniques carry the whole rig. A limb is a centre line with a thick round stroke, bent by two
// bones (`limb` below). The tail is a tapered outline around a run of bones (`tailOutline`).
import { writeFileSync } from "node:fs";

const r1 = (v) => Math.round(v * 10) / 10;
const oval = (id, cx, cy, rx, ry, fill, extra = {}) => ({ id, type: "ellipse", cx, cy, rx, ry, fill, ...extra });
const path = (id, d, fill, extra = {}) => ({ id, type: "path", d, fill, ...extra });
const group = (id, origin, children, extra = {}) => ({ id, type: "group", origin, ...extra, children });
const line = (color, width, extra = {}) => ({ color, width, cap: "round", join: "round", ...extra });
const linear = (x1, y1, x2, y2, ...colors) => ({
  type: "linear", x1, y1, x2, y2,
  stops: colors.map((color, i) => ({ offset: i / (colors.length - 1), color })),
});
/** One light, upper left: a radial gradient whose centre is pulled toward it. */
const lit = (cx, cy, rx, ry, ...colors) => ({
  type: "radial", cx: r1(cx - 0.35 * rx), cy: r1(cy - 0.45 * ry), r: r1(2 * Math.max(rx, ry)),
  stops: colors.map((color, i) => ({ offset: [0, 0.45, 1][i] ?? i / (colors.length - 1), color })),
});
const OUTLINE = 4;
const ink = (width = OUTLINE) => line("$ink", width);

// ── Technique 1: a limb is a centre line with a thick round stroke ─────────────────────────────
// The same line three times: the outline (wider, behind), the fur, and a thin highlight on the lit
// side. All three name the limb's two bones, so they bend together. The line is drawn straight, from
// the first joint to the last; a pose is a rotation on a bone, never a corner in the path.
function limb(id, [a, , c], bones, { width = 16, color = "$body", highlight = true } = {}) {
  const d = `M ${a[0]} ${a[1]} L ${c[0]} ${c[1]}`;
  const skin = { bones };
  const parts = [
    path(`${id}Line`, d, null, { stroke: ink(width + 2 * OUTLINE), skin }),
    path(id, d, null, { stroke: line(color, width), skin }),
  ];
  if (highlight) {
    // A third of the way in from each end, 3 px toward the light.
    const lerp = (t) => [r1(a[0] + (c[0] - a[0]) * t - 3), r1(a[1] + (c[1] - a[1]) * t - 2)];
    const [p, q] = [lerp(0.2), lerp(0.8)];
    parts.push(path(`${id}Shine`, `M ${p[0]} ${p[1]} L ${q[0]} ${q[1]}`, null, { stroke: line("$light", 4), opacity: 0.7, skin }));
  }
  return parts;
}
/** Two bones through three joints. `pose` is the second bone's resting rotation; `rider` rides its tip. */
const twoBones = (upper, lower, [a, b, c], { pose, rider } = {}) => ({
  id: upper, type: "bone", from: a, to: b,
  children: [{ id: lower, type: "bone", to: c, ...(pose !== undefined && { rotation: pose }), ...(rider && { children: [rider] }) }],
});

const armR = [[286, 200], [297, 244], [308, 288]];
const armL = [[194, 200], [183, 244], [172, 288]];
// A leg is drawn straight and a little longer than the way to its foot, so the ik has slack to bend the knee.
const legL = [[224, 270], [224, 302], [224, 334]];
const legR = [[256, 270], [256, 302], [256, 334]];
const footL = [216, 328], footR = [264, 328];
const paw = (id, [x, y]) => oval(id, x, y, 11, 11, lit(x, y, 11, 11, "$light", "$body", "$shade"), { stroke: ink() });

// ── Technique 2: a tail is a tapered outline around a run of bones ─────────────────────────────
const TAIL_BONE = 22;
const tailPoints = [[212, 306]];
for (const heading of [180, 192, 208, 226, 244, 258, 270]) {
  const [x, y] = tailPoints[tailPoints.length - 1];
  tailPoints.push([r1(x + TAIL_BONE * Math.cos((heading * Math.PI) / 180)), r1(y + TAIL_BONE * Math.sin((heading * Math.PI) / 180))]);
}
/** Half the tail's width at joint `i`: 13 px at the root, 3 px at the tip. */
const tailHalf = (i) => 13 + (3 - 13) * (i / (tailPoints.length - 1));
/** A smooth closed shape `grow` px outside the tail, from joint `first` to the tip, round at both ends. */
function tailOutline(grow = 0, first = 0) {
  const pts = tailPoints.slice(first);
  const n = pts.length - 1;
  const side = (sign) => pts.map(([x, y], i) => {
    const [ax, ay] = pts[Math.max(0, i - 1)], [bx, by] = pts[Math.min(n, i + 1)];
    const l = Math.hypot(bx - ax, by - ay);
    const half = tailHalf(first + i) + grow;
    return [x - ((by - ay) / l) * half * sign, y + ((bx - ax) / l) * half * sign];
  });
  // Catmull-Rom through the points, written as cubics.
  const smooth = (p) => p.slice(1).map((_, i) => {
    const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)];
    return `C ${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
  }).join(" ");
  const a = side(1), b = side(-1).reverse();
  const tip = r1(tailHalf(tailPoints.length - 1) + grow), root = r1(tailHalf(first) + grow);
  return `M ${r1(a[0][0])} ${r1(a[0][1])} ${smooth(a)} A ${tip} ${tip} 0 0 0 ${r1(b[0][0])} ${r1(b[0][1])} ${smooth(b)} A ${root} ${root} 0 0 0 ${r1(a[0][0])} ${r1(a[0][1])} Z`;
}
/** A stripe across the tail at joint `i`, inside its outline. Skinned like the tail, it bends with it. */
function tailStripe(i) {
  const [x, y] = tailPoints[i], [ax, ay] = tailPoints[i - 1], [bx, by] = tailPoints[i + 1];
  const l = Math.hypot(bx - ax, by - ay), h = tailHalf(i) * 0.55;
  return `M ${r1(x - ((by - ay) / l) * h)} ${r1(y + ((bx - ax) / l) * h)} L ${r1(x + ((by - ay) / l) * h)} ${r1(y - ((bx - ax) / l) * h)}`;
}
// `falloff` about one bone length hands each point over so softly that the tail curves instead of
// showing joints.
const tailSkin = { bones: ["tail"], falloff: 20 };
const [tailRoot, tailTip] = [tailPoints[0], tailPoints[tailPoints.length - 1]];

// ── The cat ───────────────────────────────────────────────────────────────────────────────────
const eye = (side, cx) => group(`eye${side}`, [cx, 130], [
  oval(`eyeWhite${side}`, cx, 130, 13, 14, "$white", { stroke: ink(3) }),
  group(`pupil${side}`, [cx, 131], [
    oval(`iris${side}`, cx, 131, 7.5, 8.5, "$ink"),
    oval(`glint${side}`, cx - 3, 127.5, 3, 3, "$white"),
    oval(`spark${side}`, cx + 3, 135, 1.4, 1.4, "$white", { opacity: 0.8 }),
  ], { clip: `eyeWhite${side}` }),
]);
const ear = (side, d, inner) => [
  path(`ear${side}`, d, linear(240, 74, 240, 124, "$body", "$shade"), { stroke: ink() }),
  path(`earInner${side}`, inner, "$light"),
];

const head = group("head", [240, 180], [
  ...ear("L", "M 192 122 L 184 72 L 230 100 Z", "M 197 112 L 192 86 L 216 101 Z"),
  ...ear("R", "M 288 122 L 298 76 L 252 100 Z", "M 283 112 L 289 89 L 265 101 Z"),
  oval("face", 240, 138, 62, 50, lit(240, 138, 62, 50, "$light", "$body", "$shade"), { stroke: ink() }),
  path("stripes", "M 228 92 L 230 104 M 240 90 L 240 104 M 252 92 L 250 104", null, { stroke: line("$shade", 4) }),
  oval("muzzle", 240, 157, 30, 20, lit(240, 157, 30, 20, "$ground", "$light", "$light")),
  oval("cheekL", 198, 152, 9, 6, "$blush"),
  oval("cheekR", 282, 152, 9, 6, "$blush"),
  eye("L", 216),
  eye("R", 264),
  path("nose", "M 234 148 L 246 148 L 240 155 Z", "$ink", { stroke: ink(2) }),
  path("mouth", "M 228 160 C 233 167 240 166 240 159 C 240 166 247 167 252 160", null, { stroke: ink(3) }),
  path("whiskers", "M 206 158 L 184 154 M 207 164 L 186 168 M 274 158 L 296 154 M 273 164 L 294 168", null, { stroke: ink(2), opacity: 0.45 }),
  oval("shine", 212, 106, 15, 7, "$white", { origin: [212, 106], rotation: -30, opacity: 0.42 }),
]);

const body = group("body", [240, 270], [
  path("tailLine", tailOutline(OUTLINE), "$ink", { skin: tailSkin }),
  path("tailFur", tailOutline(), linear(tailRoot[0], tailRoot[1], tailTip[0], tailTip[1], "$shade", "$body", "$body"), { skin: tailSkin }),
  path("tailTip", tailOutline(0, 5), "$light", { skin: tailSkin }),
  // The stripes sit on the first three joints, so their skin lists only the bones that reach them.
  path("tailStripes", [1, 2, 3].map(tailStripe).join(" "), null,
    { stroke: line("$shade", 5), skin: { bones: ["tail1", "tail2", "tail3"], falloff: 20 } }),
  { id: "tail", type: "bones", points: tailPoints },
  ...limb("legL", legL, ["legLUpper", "legLLower"], { color: "$shade", highlight: false }),
  twoBones("legLUpper", "legLLower", legL),
  ...limb("legR", legR, ["legRUpper", "legRLower"], { color: "$shade", highlight: false }),
  twoBones("legRUpper", "legRLower", legR),
  oval("torso", 240, 226, 56, 62, lit(240, 226, 56, 62, "$light", "$body", "$shade"), { stroke: ink(), origin: [240, 288] }),
  oval("belly", 240, 240, 32, 38, lit(240, 240, 32, 38, "$ground", "$light", "$light")),
  path("collar", "M 204 186 C 222 198 258 198 276 186", null, { stroke: line("$shade", 7) }),
  oval("tag", 250, 199, 6.5, 6.5, lit(250, 199, 6.5, 6.5, "$accentLight", "$accent", "$accent"), { stroke: ink(2.5) }),
  head,
  ...limb("armL", armL, ["armLUpper", "armLFore"]),
  twoBones("armLUpper", "armLFore", armL, { pose: 16, rider: paw("pawL", armL[2]) }),
  ...limb("armR", armR, ["armRUpper", "armRFore"]),
  twoBones("armRUpper", "armRFore", armR, { pose: -16, rider: paw("pawR", armR[2]) }),
], { note: "everything that leans and bobs: the skinned paths and their bones share this group's coordinates" });

/** A foot is a target for its leg's ik. It is outside `body`, so it stays put while the body moves. */
const foot = (id, [x]) => group(id, [x, 328], [
  oval(`${id}Shape`, x, 334, 17, 9, lit(x, 334, 17, 9, "$light", "$body", "$shade"), { stroke: ink() }),
]);

const sparkle = (id, x, y, s, fill) =>
  path(id, `M ${x} ${y - s} Q ${x} ${y} ${x + s} ${y} Q ${x} ${y} ${x} ${y + s} Q ${x} ${y} ${x - s} ${y} Q ${x} ${y} ${x} ${y - s} Z`, fill, { origin: [x, y] });

const reachMix = (sign) => `mix("reach", "out") * smoothstep(1.2, 2.4, ${sign}prop("body.rotation"))`;

/** How far, in px, crouch = 1 lowers the body. The legs have 64 px of bone for 58 px to the feet, so the knees take it up. */
const CROUCH = 15;

const doc = {
  wisp: "0.1",
  name: "bones",
  description:
    "Saffron, a cat rigged with bones. Move the pointer over the artboard: the paw on that side reaches for it " +
    "(two-bone IK), the body leans toward it and the eyes follow. The tail sways on its own and whips when the body leans. " +
    "The feet stay planted while the body bobs. Press anywhere, or fire(\"hello\"), and the left arm waves. " +
    "Two numbers from 0 to 1: crouch lowers the body and the knees bend to keep the feet where they are; " +
    "wag adds a fast wag on top of the tail's idle sway. " +
    "Host wiring: pointer move, down, up and leave; fire(\"hello\"); set(\"crouch\", 0..1); set(\"wag\", 0..1).",
  palette: {
    ground: "#FFF4EA", glow: "#FFE4CE", body: "#FF8E6B", shade: "#E25A45", light: "#FFCDB3",
    accent: "#FFC53D", accentLight: "#FFE49A", ink: "#3B2233", shadow: "#3B223324", blush: "#FFB59CE6", white: "#FFFDF9",
  },
  artboard: { width: 480, height: 380, background: "$ground" },
  nodes: [
    oval("glow", 240, 196, 178, 170, { type: "radial", cx: 240, cy: 196, r: 178, stops: [{ offset: 0, color: "$glow" }, { offset: 1, color: "$ground" }] }),
    oval("dot", 88, 104, 5.5, 5.5, "$accent", { origin: [88, 104] }),
    oval("ring", 402, 86, 9, 9, null, { stroke: line("$light", 3), origin: [402, 86] }),
    sparkle("star", 414, 248, 9, "$accentLight"),
    oval("mote", 66, 240, 3.5, 3.5, "$light", { origin: [66, 240] }),
    oval("shadow", 240, 344, 108, 13, "$shadow", { origin: [240, 344] }),
    body,
    foot("footL", footL),
    foot("footR", footR),
  ],
  clips: {
    idle: {
      duration: 4, loop: "loop",
      osc: {
        "body.y": { wave: "sine", amp: 3, freq: 0.5, bias: 1 },
        "head.rotation": { wave: "sine", amp: 2, freq: 0.25 },
        "dot.y": { wave: "sine", amp: 5, freq: 0.21 },
        "ring.y": { wave: "sine", amp: 6, freq: 0.17, phase: 0.3 },
        "star.y": { wave: "sine", amp: 4, freq: 0.26, phase: 0.6 },
        "star.rotation": { wave: "sine", amp: 12, freq: 0.13 },
        "mote.y": { wave: "sine", amp: 5, freq: 0.3, phase: 0.8 },
      },
      tracks: {
        "torso.scaleY": [{ t: 0, v: 1 }, { t: 1.68, v: 1.03 }, { t: 4, v: 1 }],
        "torso.scaleX": [{ t: 0, v: 1 }, { t: 1.68, v: 0.985 }, { t: 4, v: 1 }],
        "armLUpper.rotation": [{ t: 0, v: 0 }, { t: 2, v: 5 }, { t: 4, v: 0 }],
        "armLFore.rotation": [{ t: 0, v: 16 }, { t: 2.3, v: 26 }, { t: 4, v: 16 }],
        "armRUpper.rotation": [{ t: 0, v: 0 }, { t: 2, v: -5 }, { t: 4, v: 0 }],
        "armRFore.rotation": [{ t: 0, v: -16 }, { t: 2.3, v: -26 }, { t: 4, v: -16 }],
      },
    },
    hello: {
      duration: 1.8, loop: "once",
      note: "the left arm swings up and the forearm waves twice: plain keys on bone rotations",
      tracks: {
        "armLUpper.rotation": [{ t: 0, v: 0 }, { t: 0.1, v: -8, ease: "inQuad" }, { t: 0.42, v: 118, ease: "outBack" }, { t: 1.4, v: 118 }, { t: 1.8, v: 0, ease: "inOutCubic" }],
        "armLFore.rotation": [{ t: 0, v: 16 }, { t: 0.42, v: 30 }, { t: 0.64, v: 80 }, { t: 0.88, v: 30 }, { t: 1.12, v: 80 }, { t: 1.4, v: 30 }, { t: 1.8, v: 16, ease: "inOutCubic" }],
      },
    },
    blink: {
      duration: 0.22, loop: "once",
      tracks: {
        "eyeL.scaleY": [{ t: 0, v: 1 }, { t: 0.09, v: 0.08, ease: "inQuad" }, { t: 0.22, v: 1, ease: "outQuad" }],
        "eyeR.scaleY": [{ t: 0, v: 1 }, { t: 0.09, v: 0.08, ease: "inQuad" }, { t: 0.22, v: 1, ease: "outQuad" }],
      },
    },
  },
  machine: {
    inputs: {
      hello: { type: "trigger", note: "wave the left arm" },
      crouch: { type: "number", default: 0, min: 0, max: 1, smooth: 0.2,
        note: "0 stands, 1 crouches: the body lowers and the leg ik bends the knees to keep the feet planted" },
      wag: { type: "number", default: 0, min: 0, max: 1, smooth: 0.3,
        note: "0 is the idle sway alone, 1 adds a fast wag; it is the mix of the second wave constraint" },
    },
    layers: [
      { name: "life", initial: "idle", states: { idle: { clip: "idle" } } },
      { name: "eyes", initial: "open", states: { open: {}, blink: { clip: "blink" } },
        transitions: [
          { from: "open", to: "blink", after: [2.4, 5.2], duration: 0 },
          { from: "blink", to: "open", onDone: true, duration: 0 },
        ] },
      { name: "greet", initial: "quiet", states: { quiet: {}, wave: { clip: "hello" } },
        transitions: [
          { from: "quiet", to: "wave", when: "hello", duration: 0.12 },
          { from: "wave", to: "quiet", onDone: true, duration: 0.2 },
        ] },
      { name: "reach", initial: "rest", states: { rest: {}, out: {} },
        transitions: [
          { from: "rest", to: "out", when: "pointer.inside", duration: 0.35 },
          { from: "out", to: "rest", when: "!pointer.inside", duration: 0.6 },
        ] },
    ],
    listeners: [{ on: "pointerdown", do: [{ fire: "hello" }] }],
  },
  bindings: [
    { target: "body.rotation", expr: "pointer.present ? clamp((pointer.x - 240) / 240, -1, 1) * 6 : 0", mode: "add", spring: { smooth: 0.3 },
      note: "lean toward the pointer; the tail's follow turns this into a whip" },
    { target: "body.y", expr: `crouch * ${CROUCH}`, mode: "add",
      note: "crouch lowers the body; the input is smoothed, so this needs no spring of its own" },
    { target: "shadow.scaleX", expr: "clamp(1 - prop(\"body.y\") / 110 + crouch * 0.1, 0.5, 1.2)", mode: "mul",
      note: "the ground shadow tightens as the body rises in its bob, and spreads when she crouches" },
    ...["L", "R"].flatMap((side) => [
      { target: `pupil${side}.x`, expr: `lookX("pupil${side}", 4, 160)`, mode: "add", spring: { smooth: 0.06 } },
      { target: `pupil${side}.y`, expr: `lookY("pupil${side}", 4, 160)`, mode: "add", spring: { smooth: 0.06 } },
    ]),
  ],
  constraints: [
    { type: "ik", bones: ["legLUpper", "legLLower"], target: "footL", bend: -1, note: "feet stay planted while the body bobs and leans" },
    { type: "ik", bones: ["legRUpper", "legRLower"], target: "footR", bend: 1 },
    { type: "ik", bones: ["armRUpper", "armRFore"], bend: -1, soften: 10,
      target: { x: "max(pointer.x, 320)", y: "pointer.y" }, spring: { smooth: 0.09 }, mix: reachMix(""),
      note: "the right paw reaches for a pointer on its side. The mix reads the lean, which already follows the pointer through a spring, so the paw fades in and out; the target never crosses the shoulder, where an arm would flip" },
    { type: "ik", bones: ["armLUpper", "armLFore"], bend: 1, soften: 10,
      target: { x: "min(pointer.x, 160)", y: "pointer.y" }, spring: { smooth: 0.09 },
      mix: `${reachMix("-")} * (1 - mix("greet", "wave"))`,
      note: "the left paw takes the other side, and lets go while it waves" },
    { type: "wave", bones: ["tail"], amp: [1, 7], freq: 0.6, note: "an idle sway that grows toward the tip" },
    { type: "wave", bones: ["tail"], amp: [5, 3], freq: 1.7, spread: 0.05, mix: "wag",
      note: "a wag on top, as much as the wag input says: the whole tail swings together and the tip lags a little (a small spread), where the idle sway travels down it" },
    { type: "follow", bones: ["tail"], spring: { smooth: 0.07 }, note: "the tail trails the body" },
  ],
};

const out = process.argv[2] ?? new URL("bones.wisp.json", import.meta.url);
writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
