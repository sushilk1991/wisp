import { readFileSync, writeFileSync } from "node:fs";

const names = ["Awful", "Low", "Okay", "Good", "Great"];
const moods = ["awful", "low", "okay", "good", "great"];
const left = 61;
const step = 67;
const railY = 399;
const sliderX = (index) => left + index * step;
const first = sliderX(0);
const last = sliderX(4);
const hit = "#24554201";

const capsule = (id, cx, cy, width, height, radius, fill, extra = {}) =>
  ({ id, type: "rect", cx, cy, width, height, radius, fill, ...extra });
const oval = (id, cx, cy, rx, ry, fill, extra = {}) =>
  ({ id, type: "ellipse", cx, cy, rx, ry, fill, ...extra });
const path = (id, d, fill, extra = {}) => ({ id, type: "path", d, fill, ...extra });
const group = (id, origin, children) => ({ id, type: "group", origin, children });
const text = (id, value, x, y, size, fill, extra = {}) =>
  ({ id, type: "text", text: value, font: "ui", at: [x, y], size, align: "center", fill, ...extra });
const stroke = (color, width) => ({ color, width, cap: "round", join: "round" });
const linear = (x1, y1, x2, y2, ...colors) => ({
  type: "linear", x1, y1, x2, y2,
  stops: colors.map((color, i) => ({ offset: i / (colors.length - 1), color })),
});
const radial = (cx, cy, r, inner, outer) => ({
  type: "radial", cx, cy, r, stops: [{ offset: 0, color: inner }, { offset: 1, color: outer }],
});
const key = (t, v, ease) => ({ t, v, ...(ease && { ease }) });
const track = (...frames) => frames.map((frame) => key(...frame));
const once = (duration, tracks) => ({ duration, loop: "once", tracks });
const orbit = (x, y, r) =>
  `M ${x} ${y-r} Q ${x+1} ${y-1} ${x+r} ${y} Q ${x+1} ${y+1} ${x} ${y+r} Q ${x-1} ${y+1} ${x-r} ${y} Q ${x-1} ${y-1} ${x} ${y-r} Z`;

// The same path topology at all five stops gives both lips a continuous shape.
const mouth = (x, y, half, upper, lower, tilt = 0) => {
  const a = x - half;
  const b = x + half;
  const l = x - half * 0.6;
  const r = x + half * 0.6;
  return `M ${a} ${y} C ${l} ${y+upper} ${r} ${y+upper} ${b} ${y+tilt} C ${r} ${y+lower} ${l} ${y+lower} ${a} ${y} Z`;
};
const eyebrow = (x, y, outer, inner) =>
  `M ${x-12} ${y+outer} Q ${x} ${y} ${x+12} ${y+inner}`;

const eye = (side, x, y) => group(`eyeShape${side}`, [x, y], [
  group(`eyeLid${side}`, [x, y], [
    oval(`white${side}`, x, y, 14.5, 15.5, "$cream"),
    { ...group(`pupil${side}`, [x, y], [
      oval(`iris${side}`, x, y + 1, 7.4, 9.4, "$ink"),
      oval(`eyeShine${side}`, x - 2.2, y - 2.5, 2.2, 2.5, "$cream"),
    ]), clip: `white${side}` },
  ]),
]);

const frond = (name, origin, outline, vein, stem) => group(name, origin, [
  path(`${name}Leaf`, outline, linear(...stem, "#DCF0B5", "#74A86E"), { stroke: stroke("$ink", 2.1) }),
  path(`${name}Vein`, vein, null, { stroke: stroke("#315B4980", 1.45) }),
]);

const rig = group("bounce", [195, 278], [
  group("breath", [195, 278], [
    group("posture", [195, 278], [
      frond("frondL", [136, 212],
        "M 145 217 C 116 216 104 196 109 174 C 133 179 153 190 145 217 Z",
        "M 118 184 Q 132 194 139 211", [105, 175, 142, 215]),
      frond("frondR", [246, 206],
        "M 240 215 C 234 187 253 171 282 171 C 282 195 264 215 240 215 Z",
        "M 272 181 Q 256 191 247 211", [266, 173, 240, 215]),
      frond("crest", [201, 178],
        "M 199 183 C 181 178 179 165 182 151 C 197 153 208 161 205 176 C 208 163 218 156 229 156 C 227 169 219 181 199 183 Z",
        "M 188 153 Q 198 163 200 177 M 203 178 Q 212 167 221 162", [183, 148, 206, 184]),
      oval("footL", 149, 268, 24, 12, "#488D72", { stroke: stroke("$ink", 2.1), origin: [160, 265] }),
      oval("footR", 239, 268, 23, 12, "#488D72", { stroke: stroke("$ink", 2.1), origin: [228, 265] }),
      path("body", "M 120 230 C 120 197 152 175 192 175 C 235 171 267 198 271 231 C 276 262 250 274 218 274 L 171 274 C 137 273 116 257 120 230 Z",
        linear(144, 180, 230, 280, "#D1E19C", "#81BC8A", "#438373"), { stroke: stroke("$ink", 2.25) }),
      path("belly", "M 144 246 C 151 241 158 242 167 249 C 183 264 207 266 224 254 C 236 245 246 236 258 242 C 259 260 241 272 214 272 L 175 272 C 157 272 143 260 144 246 Z",
        linear(187, 244, 199, 273, "#FFF5CE00", "#FFF5CE68")),
      path("rimShine", "M 143 205 C 150 196 164 187 177 185", null, { stroke: stroke("#FFFDF69A", 2.6) }),
      oval("rimDot", 183.5, 183.5, 1.75, 1.75, "#FFFDF69A"),
      oval("cheekL", 149, 237, 10, 5.8, "#DD8969", { opacity: 0.52, origin: [149, 237] }),
      oval("cheekR", 243, 236, 10, 5.8, "#DD8969", { opacity: 0.52, origin: [243, 236] }),
      eye("L", 168, 218),
      eye("R", 222, 216),
      path("browL", eyebrow(168, 197, 5, 2), null, { stroke: stroke("$ink", 2.35) }),
      path("browR", eyebrow(222, 195, 2, 5), null, { stroke: stroke("$ink", 2.35) }),
      path("mouth", mouth(195, 239, 11, 0, 12), "$ink"),
      oval("tongue", 198, 253, 11, 6, "#EAA789", { clip: "mouth", opacity: 0 }),
    ]),
  ]),
]);

const drizzle = group("drizzle", [103, 161], [
  path("cloud", "M 83 162 C 83 156 88 152 94 152 C 97 144 106 141 113 146 C 117 148 119 152 120 155 C 128 156 131 165 126 170 C 124 173 121 174 116 174 L 94 174 C 88 174 83 170 83 162 Z",
    linear(99, 143, 111, 176, "#FFFDF6", "#AA9BAE"), { stroke: stroke("#65596D", 1.55) }),
  ...[[94, 183], [106, 188], [118, 181]].map(([x, y], i) =>
    path(`drop${i}`, `M ${x} ${y} l -2 5`, null, { stroke: stroke("#766483", 2) })),
]);
const glints = group("glints", [195, 210], [
  path("glintL", orbit(89, 211, 8), "#FFFDF6", { origin: [89, 211], stroke: stroke("#508469", 1.35) }),
  path("glintR", orbit(295, 164, 12), "#FFF9D8", { origin: [295, 164], stroke: stroke("#508469", 1.35) }),
  path("glintTop", orbit(273, 137, 5), "#FFF9D8", { origin: [273, 137], stroke: stroke("#508469", 1.1) }),
  oval("glintDot", 310, 190, 2.7, 2.7, "#508469"),
]);

// Palette triplets are sampled in the same 1D blend as the geometry and facial features.
const poses = [
  {
    sky: ["#E4DEE8", "#C2B3C8"], halo: "#F5E9F045",
    coat: ["#CFBED3", "#AF91B4", "#80698E"], leaf: ["#DFCEDF", "#947C9D"],
    feet: "#8D739B", cheek: "#CA7495",
    body: [1.1, 0.81, 5, -4], fronds: [-26, 24, -19],
    eyes: [[0.88, 0.51, 18], [0.88, 0.54, -19]],
    brows: [[199, 7, -2], [197, -2, 7]], lips: [195, 240, 9, -11, -4, 1],
    cheeks: [0.29, 0.76], ground: [1.09, 0.93],
  },
  {
    sky: ["#EEE0E2", "#DBC4CE"], halo: "#FFF2EC55",
    coat: ["#E8C4D2", "#C898B0", "#A67293"], leaf: ["#F5D1D3", "#BD8AA7"],
    feet: "#AB7898", cheek: "#D87F9F",
    body: [1.05, 0.91, 2, -2], fronds: [-15, 12, -11],
    eyes: [[0.95, 0.72, 10], [0.95, 0.73, -11]],
    brows: [[198, 4, -1], [195, 0, 5]], lips: [194, 241, 8.5, -6, 1, 1],
    cheeks: [0.38, 0.83], ground: [1.04, 0.96],
  },
  {
    sky: ["#F2EBD9", "#E6D4AE"], halo: "#FFFAE66E",
    coat: ["#F8E7A8", "#DEB775", "#B28255"], leaf: ["#FFF0B6", "#BEA06B"],
    feet: "#BE965D", cheek: "#C96E54",
    body: [1, 1, 0, 0], fronds: [0, 0, 0],
    eyes: [[1, 0.9, -4], [1, 0.9, 5]],
    brows: [[198, 5, 3], [196, 3, 5]], lips: [195, 239, 10.4, 0, 8, -1],
    cheeks: [0.58, 1], ground: [1, 1],
  },
  {
    sky: ["#EDF0DA", "#CFDCAF"], halo: "#FFFCE77A",
    coat: ["#E5ECA8", "#AABE70", "#719358"], leaf: ["#F3F6BC", "#98AB63"],
    feet: "#819F60", cheek: "#DB855E",
    body: [0.97, 1.043, -2, 2], fronds: [13, -9, 8],
    eyes: [[1.02, 1, -11], [1.02, 0.97, 10]],
    brows: [[195, 5, 3], [193, 2, 5]], lips: [195, 234, 15.5, 6, 23, -1],
    cheeks: [0.72, 1.07], ground: [0.96, 0.88],
  },
  {
    sky: ["#DEEEDE", "#ABD1BC"], halo: "#F9FBE593",
    coat: ["#DEF0A8", "#86C08D", "#448375"], leaf: ["#F3F6BE", "#79AA79"],
    feet: "#609771", cheek: "#DC865F",
    body: [0.94, 1.081, -3, 3.5], fronds: [23, -19, 14],
    eyes: [[0.98, 1.12, -13], [0.98, 1.09, 13]],
    brows: [[191, 7, 4], [190, 3, 7]], lips: [195, 230, 18.2, 10, 34, -1],
    cheeks: [0.82, 1.14], ground: [0.9, 0.76],
  },
];

function expressionPose(pose, i) {
  const [scaleX, scaleY, y, rotation] = pose.body;
  const [leftFrond, rightFrond, crest] = pose.fronds;
  const tracks = {
    "posture.scaleX": scaleX, "posture.scaleY": scaleY, "posture.y": y, "posture.rotation": rotation,
    "frondL.rotation": leftFrond, "frondR.rotation": rightFrond, "crest.rotation": crest,
    "ground.scaleX": pose.ground[0], "ground.opacity": pose.ground[1],
    "body.fill.stops.0.color": pose.coat[0], "body.fill.stops.1.color": pose.coat[1],
    "body.fill.stops.2.color": pose.coat[2], "scenePaper.fill.stops.0.color": pose.sky[0],
    "scenePaper.fill.stops.1.color": pose.sky[1], "halo.fill.stops.0.color": pose.halo,
    "mouth.d": mouth(...pose.lips), "tongue.opacity": [0, 0, 0, 0.65, 0.94][i],
    "browL.d": eyebrow(168, ...pose.brows[0]), "browR.d": eyebrow(222, ...pose.brows[1]),
  };
  for (const name of ["frondL", "frondR", "crest"]) {
    tracks[`${name}Leaf.fill.stops.0.color`] = pose.leaf[0];
    tracks[`${name}Leaf.fill.stops.1.color`] = pose.leaf[1];
  }
  for (const [index, side] of ["L", "R"].entries()) {
    const [wide, tall, tilt] = pose.eyes[index];
    const [opacity, scale] = pose.cheeks;
    Object.assign(tracks, {
      [`eyeShape${side}.scaleX`]: wide, [`eyeShape${side}.scaleY`]: tall, [`eyeShape${side}.rotation`]: tilt,
      [`cheek${side}.fill`]: pose.cheek, [`cheek${side}.opacity`]: opacity, [`cheek${side}.scale`]: scale,
      [`foot${side}.fill`]: pose.feet,
    });
  }
  return tracks;
}

const rigClips = Object.fromEntries(moods.map((name, i) => [name, once(1, expressionPose(poses[i], i))]));
rigClips.breathe = {
  duration: 2.1, loop: "loop",
  tracks: {
    "breath.scaleY": track([0, 1], [0.91, 1.027], [2.1, 1]),
    "breath.scaleX": track([0, 1], [0.81, 1.013], [2.1, 1]),
    "breath.rotation": track([0, 0], [1.02, 0.9], [2.1, 0]),
  },
};
rigClips.blink = once(0.25, Object.fromEntries(["L", "R"].map((side) => [
  `eyeLid${side}.scaleY`, track([0, 1], [0.09, 0.085, "inQuad"], [0.13, 0.085], [0.25, 1, "outSine"]),
])));
rigClips.nod = once(0.68, {
  "bounce.rotation": track([0, 0], [0.15, 2.6], [0.29, -5.5], [0.49, 1.1], [0.68, 0]),
  "bounce.scaleY": track([0, 1], [0.29, 0.95], [0.50, 1.017], [0.68, 1]),
});
const hop = (height) => ({
  "bounce.y": track([0, 0], [0.13, 5], [0.36, -height, "outQuad"], [0.61, 0, "inQuad"], [0.73, -3], [0.94, 0]),
  "bounce.scaleY": track([0, 1], [0.13, 0.91], [0.23, 1.046], [0.35, 1.005], [0.55, 1.015], [0.62, 0.91], [0.77, 1.025], [0.94, 1]),
  "bounce.scaleX": track([0, 1], [0.13, 1.06], [0.25, 0.96], [0.55, 1], [0.62, 1.055], [0.77, 0.985], [0.94, 1]),
  "bounce.rotation": track([0, 0], [0.12, -3], [0.35, 3], [0.64, -2], [0.94, 0]),
});
rigClips.lift = once(0.94, hop(13));
rigClips.confetti = once(0.94, {
  ...hop(18),
  "confettiL.rate": track([0, 0], [0.16, 0], [0.26, 120], [0.42, 0]),
  "confettiR.rate": track([0, 0], [0.20, 0], [0.30, 120], [0.46, 0]),
});

const gaze = (side, axis, quick) => ({
  target: `pupil${side}.${axis.toLowerCase()}`, mode: "add",
  expr: `lerp(${axis === "Y" ? 2.7 : 0}, 0, mood / 4) + (pointer.present ? look${axis}("eyeShape${side}", lerp(3, 4.5, mood / 4), 142) : 0)`,
  weight: quick ? "mood / 4" : "1 - mood / 4",
  spring: { smooth: quick ? 0.068 : 0.15 },
});
const follow = (part, channel, source, gain, stiffness, damping) => ({
  target: `${part}.${channel}`, expr: `prop("${source}")`, output: "lag", gain, spring: { stiffness, damping },
});
const confetti = (id, x, angle) => ({
  id, type: "emitter", x, y: 241, max: 100, rate: 0, life: [0.42, 0.77],
  speed: [95, 195], angle, gravity: [0, 270], drag: 0.55, spin: [-240, 240],
  scaleOverLife: [1, 0.65], opacityOverLife: [1, 0],
  colors: ["#FBE1A0", "#D9896B", "#498675", "#F8C8A8", "#EFF3C2"],
  particle: { type: "rect", cx: 0, cy: 0, width: 4.5, height: 8, radius: 1.3, fill: "$cream" },
});

const pip = {
  nodes: [
    capsule("scenePaper", 195, 220, 342, 228, 25, linear(116, 105, 268, 333, ...poses[2].sky)),
    { ...group("sceneContents", [195, 221], [
      oval("halo", 195, 210, 130, 105, radial(195, 208, 131, poses[2].halo, "#FFFDF600")),
      path("ridgeFar", "M 22 278 Q 68 210 119 248 T 220 254 Q 281 207 369 268 L 369 338 L 22 338 Z", "#FFFDF649"),
      path("ridgeNear", "M 22 310 Q 99 267 171 296 T 280 294 Q 332 280 369 298 L 369 338 L 22 338 Z", "#385D5320"),
      group("ground", [195, 285], [
        oval("shadow", 195, 285, 98, 98, radial(195, 285, 98, "#26362F59", "#26362F00"),
          { scaleY: 0.245, origin: [195, 285] }),
        oval("contact", 195, 281, 68, 68, radial(195, 281, 68, "#26362F4D", "#26362F00"),
          { scaleY: 0.11, origin: [195, 281] }),
      ]),
      drizzle,
      { ...group("rigScale", [195, 280], [rig]), scaleX: 0.97, scaleY: 0.94 },
      glints,
      confetti("confettiL", 139, [-157, -103]),
      confetti("confettiR", 253, [-77, -23]),
    ]), clip: "scenePaper" },
  ],
  clips: rigClips,
  machine: {
    inputs: {
      mood: { type: "number", default: 2, min: 0, max: 4, smooth: 0.105 },
      reaction: { type: "number", default: 2, min: 0, max: 4 },
      react: { type: "trigger" },
    },
    layers: [
      { name: "expression", initial: "blend", states: {
        blend: { blend: { input: "mood", clips: moods.map((clip, at) => ({ clip, at })) } },
      } },
      { name: "breathing", initial: "breathe", states: {
        breathe: { clip: "breathe", speed: "lerp(0.68, 1.15, mood / 4)" },
      } },
      {
        name: "eyes", initial: "open",
        states: {
          open: { speed: "lerp(0.66, 1.1, mood / 4)" },
          blink: { clip: "blink", speed: "lerp(0.76, 1.12, mood / 4)" },
        },
        transitions: [
          { from: "open", to: "blink", after: [2.2, 4.1], duration: 0.05 },
          { from: "blink", to: "open", onDone: true, duration: 0.05 },
        ],
      },
      {
        name: "celebration", initial: "rest",
        states: { rest: {}, choosing: {}, nod: { clip: "nod" }, lift: { clip: "lift" }, confetti: { clip: "confetti" } },
        transitions: [
          { from: "*", to: "choosing", when: "react", duration: 0.06 },
          { from: "choosing", to: "nod", when: "reaction <= 1", duration: 0.06 },
          { from: "choosing", to: "lift", when: "reaction > 1 && reaction < 4", duration: 0.06 },
          { from: "choosing", to: "confetti", when: "reaction >= 4", duration: 0.06 },
          { from: ["nod", "lift", "confetti"], to: "rest", onDone: true, duration: 0.08 },
        ],
      },
    ],
  },
  bindings: [
    ...["L", "R"].flatMap((side) => ["X", "Y"].flatMap((axis) => [gaze(side, axis, false), gaze(side, axis, true)])),
    follow("frondL", "rotation", "frondL.rotation", 1.0, 163, 14),
    follow("frondR", "rotation", "frondR.rotation", 1.0, 136, 12),
    follow("crest", "rotation", "bounce.y", 0.74, 123, 11),
    follow("frondL", "rotation", "bounce.y", 0.6, 152, 11),
    follow("frondR", "rotation", "bounce.y", -0.44, 126, 12),
    { target: "ground.scaleX", expr: "min(0, prop(\"bounce.y\")) / 155", mode: "add" },
    { target: "drizzle.opacity", expr: "1 - smoothstep(0.12, 0.76, mood)", mode: "set" },
    { target: "glints.opacity", expr: "smoothstep(3.19, 3.92, mood)", mode: "set" },
    { target: "drizzle.y", expr: "3 * sin(time * 2.05)", mode: "add" },
    ...[0, 1, 2].flatMap((i) => [
      { target: `drop${i}.y`, expr: `6 * (0.5 - 0.5*cos(2.55*time + ${i*2}))`, mode: "add" },
      { target: `drop${i}.opacity`, expr: `0.53 + 0.45*sin(2.55*time + ${i*2})`, mode: "set" },
    ]),
    ...["glintL", "glintR", "glintTop"].map((id, i) => ({
      target: `${id}.scale`, expr: `0.94 + 0.08*sin(${2.0 + i/4} * time + ${i*1.5})`, mode: "set",
    })),
  ],
};

const listening = (on, target, actions, when) => ({ on, target, ...(when && { when }), do: actions });
const set = (inputs) => ({ set: inputs });
const scrub = `clamp((pointer.x - _grabDx - ${first}) / ${step}, 0, 4)`;
const confirm = once(1.16, {
  "saveLabel.opacity": track([0, 1], [0.13, 0], [0.90, 0], [1.16, 1]),
  "savedLabel.opacity": track([0, 0], [0.15, 1], [0.88, 1], [1.16, 0]),
  "savedLabel.y": track([0, 5], [0.17, 0, "outCubic"], [0.90, 0], [1.16, -3]),
});

const doc = {
  wisp: "0.1",
  name: "Pip's mood check-in",
  description: "Pip is a little moss creature with five feelings. Set mood (number 0–4, fractional values welcome), drag the thumb, or tap Awful, Low, Okay, Good, or Great. A release snaps to the nearest stop. Forward artboard-space pointer moves, downs, ups, leaves and cancels, and keep forwarding moves and ups beyond the card during a drag. Pip glances and blinks even between check-ins. Click Save or fire save to emit saved with data {mood: nearest integer to the selection}; read the current mood input at the event for the exact host value. The animated label and confirmation are supplied internally; the host supplies no strings.",
  artboard: { width: 390, height: 520, background: "#F8F5EC" },
  palette: {
    ink: "#23372F", cream: "#FFFDF6", muted: "#556459", pine: "#245542", rail: "#DCDDD0",
  },
  fonts: {
    ui: { data: readFileSync(new URL("../../test/fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)).toString("base64") },
  },
  nodes: [
    // The paper doubles as a capture surface for a drag outside the card.
    capsule("capture", 195, 260, 8192, 8192, 0, "#F8F5EC"),
    text("headingFirst", "How are you", 24, 52, 38, "$ink", { align: "left", letterSpacing: -1.15, stroke: stroke("$ink", 0.56) }),
    text("headingLast", "feeling today?", 24, 91, 38, "$ink", { align: "left", letterSpacing: -1.15, stroke: stroke("$ink", 0.56) }),
    { id: "scene", type: "instance", of: "pipScene", inputs: { mood: "mood" } },
    text("moodLabel", "${_label}", 195, 367, 26, "$ink", { letterSpacing: -0.4, stroke: stroke("$ink", 0.38) }),
    capsule("rail", 195, railY, last-first, 5, 2.5, "$rail"),
    path("railProgress", `M ${first} ${railY} H ${last}`, null, { stroke: { ...stroke("$pine", 4), trimEnd: 0.5 } }),
    ...names.flatMap((name, i) => [
      oval(`tick${i}`, sliderX(i), railY, 3.8, 3.8, i < 2 ? "$pine" : "#929B8B"),
      capsule(`stopHit${i}`, sliderX(i), 432, 65, 44, 10, hit),
      capsule(`stopPress${i}`, sliderX(i), 429, 58, 28, 14, "#24554223", { opacity: 0 }),
      text(`stopLabel${i}`, name, sliderX(i), 434, 13.5, "$muted"),
    ]),
    {
      ...group("thumb", [first, railY], [
        oval("thumbHit", first, railY, 22, 17, hit),
        group("thumbSkin", [first, railY], [
          oval("thumbShadow", first, railY + 2.5, 14.5, 12.5, "$pine", { shadow: { color: "#23372F50", blur: 6, y: 3 } }),
          oval("thumbCap", first, railY, 14, 14, "$cream", { stroke: stroke("$pine", 2.4) }),
          capsule("thumbGripL", first - 2.4, railY, 1.65, 8, 0.8, "$pine"),
          capsule("thumbGripR", first + 2.4, railY, 1.65, 8, 0.8, "$pine"),
        ]),
      ]), x: 2 * step,
    },
    capsule("saveHit", 195, 479, 342, 48, 15, hit),
    group("saveSkin", [195, 479], [
      capsule("buttonShadow", 195, 482, 342, 48, 15, "#173B30"),
      capsule("button", 195, 479, 342, 48, 15, "$pine"),
      text("saveLabel", "Save", 195, 485, 16, "$cream", { stroke: stroke("$cream", 0.2) }),
      {
        ...group("savedLabel", [195, 479], [
          path("check", "M 164 479 L 168 483 L 175 475", null, { stroke: stroke("$cream", 1.9) }),
          text("savedText", "Saved", 205, 485, 16, "$cream", { stroke: stroke("$cream", 0.2) }),
        ]), opacity: 0,
      },
    ]),
  ],
  components: { pipScene: pip },
  clips: { confirm },
  machine: {
    inputs: {
      mood: { type: "number", default: 2, min: 0, max: 4, note: "The current selection. The scrubber writes fractions while held." },
      save: { type: "trigger", note: "Save the current selection. Equivalent to clicking Save." },
      _drag: { type: "bool", default: false },
      _grabDx: { type: "number", default: 0 },
      _pressed: { type: "number", default: -1 },
      _label: { type: "string", default: "Okay" },
    },
    layers: [
      {
        name: "slider", initial: "ready", states: {
          ready: {},
          dragging: {
            // Release uses the up coordinates, even when the last move was elsewhere.
            onExit: [set({ _drag: false, mood: `pointer.present ? round(${scrub}) : round(mood)` })],
          },
        },
        transitions: [
          { from: "ready", to: "dragging", when: "_drag && pointer.down && pointer.present", duration: 0.06 },
          { from: "dragging", to: "ready", when: "!_drag || !pointer.down || !pointer.present", duration: 0.06 },
        ],
      },
      {
        name: "label", initial: "okay",
        states: Object.fromEntries(moods.map((name, i) => [name, { onEnter: [set({ _label: names[i] })] }])),
        transitions: moods.map((to, i) => ({ from: "*", to, when: `round(mood) == ${i}`, duration: 0.06 })),
      },
      {
        name: "saveFeedback", initial: "ready",
        states: {
          ready: {}, choosing: {},
          ...Object.fromEntries(moods.map((name, i) => [name, {
            clip: "confirm", onEnter: [
              set({ "scene.reaction": i }), { fire: "scene.react" }, { emit: "saved", data: { mood: i } },
            ],
          }])),
        },
        transitions: [
          { from: "*", to: "choosing", when: "save", duration: 0.055 },
          ...moods.map((to, i) => ({ from: "choosing", to, when: `round(mood) == ${i}`, duration: 0.055 })),
          { from: moods, to: "ready", onDone: true, duration: 0.07 },
        ],
      },
    ],
    listeners: [
      listening("pointerdown", "thumbHit", [set({ _drag: true, _grabDx: `pointer.x - ${first} - prop("thumb.x")`, _pressed: -1 })]),
      listening("pointermove", "capture", [set({ mood: scrub })], "_drag && pointer.down"),
      ...names.flatMap((_, i) => [
        listening("pointerdown", `stopHit${i}`, [set({ _drag: false, _pressed: i })]),
        listening("click", `stopHit${i}`, [set({ mood: i })]),
      ]),
      listening("pointerdown", "saveHit", [set({ _drag: false, _pressed: 5 })]),
      listening("click", "saveHit", [{ fire: "save" }]),
      listening("pointerdown", "capture", [set({ _drag: false, _pressed: -1 })]),
    ],
  },
  bindings: [
    { target: "thumb.x", expr: `${step} * mood`, mode: "set", spring: { smooth: 0.047 } },
    { target: "railProgress.stroke.trimEnd", expr: `prop("thumb.x") / ${last-first}`, mode: "set" },
    { target: "thumbSkin.scale", expr: 'is("slider","dragging") ? 0.89 : 1', mode: "set", spring: { smooth: 0.049 } },
    { target: "saveSkin.scale", expr: "pointer.down && _pressed == 5 ? 0.975 : 1", mode: "set", spring: { smooth: 0.05 } },
    { target: "saveSkin.y", expr: "pointer.down && _pressed == 5 ? 2.6 : 0", mode: "set", spring: { smooth: 0.052 } },
    ...names.flatMap((_, i) => [
      { target: `stopPress${i}.opacity`, expr: `pointer.down && _pressed == ${i} ? 1 : 0`, mode: "set", spring: { smooth: 0.052 } },
      { target: `tick${i}.opacity`, expr: `0.62 + 0.38 * (1 - smoothstep(0, 1.0, abs(prop("thumb.x") / ${step} - ${i})))`, mode: "set" },
    ]),
  ],
};

writeFileSync(new URL("mood-checkin.wisp.json", import.meta.url), JSON.stringify(doc, null, 2) + "\n");
