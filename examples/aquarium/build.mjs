/** Author the Glasswater illustration and rigs. Run with node from any directory. */
import { writeFileSync } from "node:fs";

const W = 720;
const H = 480;
const palette = {
  ink: "#102a37", water: "#236a70", jade: "#51a892", pearl: "#ede8c2",
  sand: "#caa96e", orchid: "#b4a2d4", ember: "#ef8853",
};
const stops = (colors) => colors.map((color, i) => ({ offset: +(i / (colors.length - 1)).toFixed(3), color }));
const linear = (x1, y1, x2, y2, ...colors) => ({ type: "linear", x1, y1, x2, y2, stops: stops(colors) });
const vertical = (y1, y2, ...colors) => linear(0, y1, 0, y2, ...colors);
const radial = (cx, cy, r, ...colors) => ({ type: "radial", cx, cy, r, stops: stops(colors) });
const path = (id, d, fill, opts = {}) => ({ id, type: "path", d, fill, ...opts });
const rect = (id, cx, cy, width, height, fill, opts = {}) => ({ id, type: "rect", cx, cy, width, height, fill, ...opts });
const ellipse = (id, cx, cy, rx, ry, fill, opts = {}) => ({ id, type: "ellipse", cx, cy, rx, ry, fill, ...opts });
const group = (id, children, opts = {}) => ({ id, type: "group", children, ...opts });
const stroke = (color, width) => ({ color, width, cap: "round", join: "round" });
const line = (id, d, color, width, opts = {}) => path(id, d, null, { stroke: stroke(color, width), ...opts });
const key = (t, v, ease) => ({ t, v, ...(ease ? { ease } : {}) });
const osc = (amp, freq, phase = 0) => ({ amp, freq, phase });
const target = (path, expr, smooth, mode = "set") => ({
  target: path, expr, mode, spring: { smooth },
});
const bool = (value = false) => ({ type: "bool", default: value });
const number = (value, note) => ({ type: "number", default: value, ...(note ? { note } : {}) });
const trigger = (note) => ({ type: "trigger", ...(note ? { note } : {}) });

function frond(id, x, y, bend, height, scaleX, front = false) {
  const plant = front
    ? vertical(-height, 0, "#75b69b", "#337e70", "#193d48")
    : vertical(-height, 0, "#4f9b8b", "#327d75", "#255562");
  return group(id, [
    path("blade_" + id, `M -4 1 C -12 ${-height * .29} ${bend - 16} ${-height * .52} ${bend} ${-height} C ${bend + 13} ${-height * .83} ${bend + 15} ${-height * .63} ${bend + 6} ${-height * .46} C ${bend - 5} ${-height * .26} 7 -11 3 1 Z`, plant),
    line("rib_" + id, `M 0 -7 C -3 ${-height * .28} ${bend + 7} ${-height * .59} ${bend + 2} ${-height * .89}`,
      front ? "#98c89c79" : "#8bb99c43", front ? 1.3 : .95),
  ], { x, y, scaleX });
}

function fan(id, x, y, scale, color, mirrored = false) {
  return group(id, [
    path(id + "Lobes", "M -2 1 C -5 -13 -14 -10 -22 -15 C -39 -24 -34 -38 -29 -35 C -20 -30 -21 -19 -12 -23 C -19 -40 -29 -45 -22 -51 C -15 -54 -11 -35 -6 -39 C -7 -51 -11 -66 -5 -67 C 2 -69 0 -46 4 -45 C 9 -45 8 -60 15 -61 C 23 -60 18 -51 14 -43 C 11 -35 6 -23 11 -25 C 19 -31 21 -49 27 -45 C 34 -40 27 -27 19 -21 C 12 -14 8 -7 6 1 Z", color),
    line(id + "Rib", "M 2 -4 Q -5 -21 -4 -52 M 3 -10 Q 10 -20 21 -31 M 1 -12 Q -11 -19 -24 -28",
      "#ede8c257", 1),
  ], { x, y, scaleX: mirrored ? -scale : scale, scaleY: scale });
}

const rearFronds = [
  ["leftSpire", 125, 392, 18, 232, .68], ["leftSpear", 139, 393, 42, 179, .7],
  ["leftFlag", 113, 394, 58, 161, -.94], ["leftRibbon", 143, 394, 75, 148, .85],
  ["leftNeedle", 143, 394, 7, 202, .42], ["rightSpire", 656, 395, 21, 225, -.61],
  ["rightRibbon", 648, 396, 54, 143, -.89], ["rightSpear", 660, 397, 39, 174, .71],
  ["rearGrass", 313, 396, 34, 82, -.82], ["rearGrassTip", 324, 395, 24, 115, .56],
];
const frontFronds = [
  ["longBlade", 76, 432, 10, 183, 1], ["sweepingBlade", 66, 435, 53, 149, -1.18],
  ["splitBlade", 79, 435, 75, 114, 1.03], ["nearBlade", 70, 434, 30, 114, 1.02],
  ["shortBlade", 74, 437, 65, 76, -.72], ["stoneBlade", 644, 435, 49, 115, .75],
  ["stoneFlag", 655, 437, 24, 87, -.8],
];

const wall = group("distantWater", [
  rect("water", 360, 245, 760, 510, vertical(38, 427, "#4faaa3", "#2b777a", "#19505e", "#265460")),
  ellipse("windowLight", 238, 51, 426, 280, radial(218, 44, 320, "#e6f4c058", "#a4e7ba21", "#74d2bd00")),
  path("shaftWide", "M 117 50 L 188 50 L 474 392 Q 418 408 369 407 Z",
    vertical(53, 399, "#f6f4bc62", "#cfecc236", "#d0edc900")),
  path("shaftThin", "M 249 50 L 267 50 L 585 385 L 546 394 Z",
    vertical(50, 386, "#ddf4ae75", "#b7eab223", "#7de9d400")),
  path("shaftLeft", "M 61 50 L 78 50 L 249 392 L 221 398 Z",
    vertical(48, 380, "#e7f4be36", "#caeabe23", "#caeabe00")),
  path("shaftFar", "M 329 50 L 372 50 L 654 351 L 616 360 Z",
    vertical(50, 342, "#d9f4b840", "#9ce8b91d", "#9ce8b900")),
  path("farDune", "M -25 383 Q 108 347 179 366 T 337 361 T 496 363 T 748 355 L 751 487 H -25 Z",
    vertical(352, 454, "#548887", "#628e77", "#778f73")),
  line("farDuneEdge", "M -25 383 Q 108 347 179 366 T 337 361 T 496 363 T 748 355", "#c5d2a66d", 1.5),
  line("farCurrent", "M 0 93 Q 83 85 153 91 T 305 89 T 469 94 M 381 111 Q 497 117 607 103 T 745 105",
    "#daeac947", 1.2),
  line("causticNear", "M 27 68 Q 90 76 161 64 T 303 66 T 436 64 T 568 68 T 714 69",
    "#edfac65f", 1.7),
  line("causticFar", "M 32 78 Q 91 70 139 77 T 226 76 M 244 74 Q 283 71 329 75 M 459 79 Q 507 72 553 76 T 675 75",
    "#edeac56c", 1.2),
]);

const floor = [
  path("sand", "M -15 401 C 119 362 147 393 228 386 C 323 378 377 369 443 382 C 534 400 600 363 736 379 L 736 479 H -15 Z",
    vertical(373, 470, "#d3bf88", "$sand", "#9b805c")),
  path("underwaterShade", "M -15 413 C 86 397 128 389 229 398 S 342 393 407 393 S 550 408 736 388 L 736 466 H -15 Z",
    vertical(391, 463, "#663e4f08", "#6647504d", "#4038555c")),
  line("duneRim", "M -15 401 C 119 362 147 393 228 386 C 323 378 377 369 443 382 C 534 400 600 363 736 379",
    "#fae9b789", 2),
  line("sandTide", "M 151 426 C 198 415 243 425 279 419 M 327 406 Q 374 392 424 405 M 431 436 Q 465 444 511 434 M 109 446 Q 165 441 207 445",
    "#f5dfa573", 1.6),
];

function dust(id, size, base, span, color, seed) {
  let randomState = seed;
  const random = () => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
    return randomState / 4294967296;
  };
  return Array.from({ length: size }, (_, index) => {
    const cx = +(base[0] + random() * span[0]).toFixed(1);
    const cy = +(base[1] + random() * span[1]).toFixed(1);
    const radius = +(.6 + random() * 1.8).toFixed(1);
    return ellipse(id + (index + 1), cx, cy, radius, +(radius * .58).toFixed(2), color,
      { opacity: +(.29 + random() * .56).toFixed(2) });
  });
}

function pebble(id, x, y, s, colors) {
  return group(id, [
    ellipse(id + "Shade", 2, 3, 23, 7, radial(0, 3, 22, "#342d39a6", "#342d3900")),
    path(id + "Face", "M -19 0 Q -20 -5 -11 -11 Q -6 -15 2 -14 Q 9 -13 15 -7 Q 23 2 13 4 Q -4 8 -19 0 Z",
      vertical(-13, 5, ...colors)),
    line(id + "Light", "M -13 -6 Q -5 -14 4 -11", "#f0e3bd6b", 1.3),
  ], { x, y, scaleX: s, scaleY: s });
}

const bubbleStone = group("bubbleStone", [
  ellipse("ventShadow", 0, 8, 46, 10, radial(0, 7, 45, "#4e3f4a8a", "#4e3f4a00")),
  path("ventRock", "M -32 4 Q -33 -7 -19 -17 L -10 -25 Q 7 -30 21 -20 L 31 -7 Q 37 1 26 7 Q 9 15 -32 4 Z",
    vertical(-27, 11, "#71928a", "#4f7674", "#334a54")),
  path("ventFacet", "M -28 -1 L -12 -5 L 3 -18 L 21 -20 L 30 -6 L 19 4 L -8 8 Z", "#33505a78"),
  line("ventSeam", "M -24 -7 L -12 -20 Q -6 -25 6 -24 M 17 -13 L 22 -8", "#d7d4aa8c", 1.5),
  ellipse("ventMouth", -2, -25, 9.5, 3, "#203a46", { stroke: stroke("#91b2a58a", 1.3) }),
], { x: 236, y: 405 });
const bubbleEmitter = (id, radius, rate, life, drift, speed) => ({
  id, type: "emitter", x: 234, y: 379, rate, max: Math.ceil(rate * life[1]) + 1, life,
  speed, angle: drift, spawnX: [-6, 7], spawnY: [-1, 1],
  particle: { type: "ellipse", cx: 0, cy: 0, rx: radius, ry: radius * 1.07,
    fill: "#c0efdb25", stroke: stroke("#e0f5deaa", radius > 3 ? 1.3 : .9) },
  scaleOverLife: [.55, 1.38],
  opacityOverLife: [.85, 0],
});
const foregroundStone = group("foregroundStone", [
  ellipse("stoneShadow", 613, 429, 105, 27, radial(613, 426, 100, "#473847b0", "#47384700")),
  path("stoneBody", "M 530 420 Q 521 413 528 400 L 543 379 L 559 374 L 575 347 Q 582 338 597 342 L 620 350 L 632 362 L 664 359 L 681 369 L 693 394 Q 709 411 695 424 C 663 442 560 441 530 420 Z",
    vertical(341, 440, "#628582", "#406365", "#2a414e", "#24323f")),
  path("stoneCrown", "M 528 400 L 543 379 L 559 374 L 575 347 Q 582 338 597 342 L 620 350 L 632 362 L 604 366 L 589 382 L 553 386 Z",
    linear(557, 347, 609, 387, "#82a495", "#668e82", "#668e8238")),
  path("stoneFacet", "M 528 400 L 553 386 L 573 392 L 565 409 L 536 422 L 530 420 Q 521 413 528 400 Z", "#294852"),
  path("stoneSlope", "M 573 392 L 589 382 L 604 366 L 632 362 L 664 359 L 681 369 L 688 386 Q 646 368 624 397 L 586 410 L 565 409 Z", "#466a69ba"),
  path("stoneCut", "M 640 420 L 625 413 L 650 386 L 676 385 L 695 397 Q 707 413 695 424 Q 677 432 649 433 Z", "#273a49c6"),
  line("stoneSeams", "M 558 374 L 546 382 L 541 392 M 575 349 Q 587 341 604 347 L 619 353 M 633 363 L 662 362 L 673 368 M 570 411 L 588 409 L 617 400",
    "#e0deb365", 1.75),
  ...dust("rockFleck", 13, [577, 377], [98, 47], "#a6ba9862", 444),
]);

// The fish share a joint convention, while each silhouette is drawn independently around its pivot.
function rig({ body, tail, dorsal, ventral, fin, marks, eye, colors, belly }) {
  const [light, mid, deep] = colors;
  const [eyeX, eyeY, eyeSize] = eye;
  return group("profile", [
    group("tail", [
      path("tailWeb", tail, linear(-65, -11, -20, 15, light, mid, deep), { stroke: stroke(deep, 1.6) }),
      line("tailRay", marks[0], "#f6efcb87", 1.15),
    ], { origin: [belly, 0] }),
    group("dorsal", [path("dorsalWeb", dorsal, vertical(-42, -6, light, mid, deep),
      { stroke: stroke(deep, 1.5) })], { origin: [-9, -10] }),
    group("ventral", [path("ventralWeb", ventral, vertical(4, 33, deep, mid, light),
      { stroke: stroke(deep, 1.4) })], { origin: [-3, 8] }),
    path("body", body, vertical(-28, 29, light, mid, deep), { stroke: stroke(deep, 1.8) }),
    path("cheek", marks[1], "#fcf0ce52"),
    line("dorsalLight", marks[2], "#fff2c699", 1.4),
    line("gill", marks[3], deep + "99", 1.45),
    ...(marks[4] ?? []),
    group("fin", [
      path("finWeb", fin, linear(12, 4, -21, 22, light, mid, deep), { stroke: stroke(deep, 1.1) }),
      line("finRay", "M 5 6 Q -5 10 -14 15", "#f6efcb87", 1),
    ], { origin: [8, 4] }),
    ellipse("eyeSocket", eyeX, eyeY, eyeSize + 1.8, eyeSize + 1.55, "#fbedc099"),
    ellipse("eye", eyeX + .35, eyeY, eyeSize, eyeSize * 1.04, "$ink"),
    ellipse("glint", eyeX + eyeSize * .27, eyeY - eyeSize * .34, eyeSize * .29, eyeSize * .29, "#fff6dc"),
    line("mouth", `M ${eyeX + eyeSize + 4} ${eyeY + eyeSize + 3} q 5 2 8 -1`, deep, 1.35),
    line("closedEye", `M ${eyeX - eyeSize} ${eyeY} q ${eyeSize} ${eyeSize} ${eyeSize * 2} 0`, "$ink", 1.8, { opacity: 0 }),
  ]);
}

const amber = rig({
  body: "M -31 1 C -19 -20 3 -29 22 -22 C 38 -18 46 -7 47 2 C 44 14 31 24 12 25 C -8 25 -22 15 -31 6 Z",
  tail: "M -24 2 C -41 -4 -47 -21 -62 -22 Q -60 -10 -55 -2 Q -66 6 -68 20 C -48 22 -43 12 -25 7 Z",
  dorsal: "M -26 -9 Q -13 -29 2 -32 Q 3 -38 11 -39 Q 10 -30 18 -18 Z",
  ventral: "M -16 12 Q -12 23 -4 31 C 6 33 18 25 18 19 Z",
  fin: "M 8 3 Q 4 -1 -9 4 Q -18 10 -22 20 Q -10 23 5 15 Q 11 10 8 3 Z",
  marks: [
    "M -28 4 Q -46 1 -58 -15 M -29 4 Q -48 7 -61 16",
    "M -22 7 Q 0 19 25 13 Q 36 9 44 3 C 40 17 23 24 7 21 Q -12 18 -22 7 Z",
    "M -22 -4 Q 0 -23 19 -19", "M 14 -12 Q 20 -3 16 6",
    [path("shoulderStripe", "M -11 -14 Q -13 -1 -3 7 Q -9 0 -5 -18 M 2 -21 Q -2 -10 5 -4 Q 2 -14 8 -23", "#fee7ac94")],
  ],
  eye: [29, -6, 5.3], colors: ["#ffda9b", "$ember", "#a44b44"], belly: -27,
});

const violet = rig({
  body: "M -27 0 Q -16 -8 -14 -19 Q -5 -33 12 -40 C 17 -26 30 -17 38 -7 Q 44 0 40 7 Q 22 15 13 34 Q -5 35 -20 15 L -28 6 Z",
  tail: "M -24 0 Q -39 -14 -55 -14 Q -57 -4 -49 4 Q -55 9 -54 21 Q -36 20 -24 7 Z",
  dorsal: "M -22 -8 Q -19 -34 2 -48 Q 7 -53 14 -53 Q 11 -45 18 -33 L -4 -12 Z",
  ventral: "M -20 12 C -15 31 -4 42 8 46 Q 6 35 18 27 L 22 12 Z",
  fin: "M 9 2 Q -3 0 -15 9 Q -22 16 -17 20 Q -3 20 9 12 Z",
  marks: [
    "M -28 4 Q -40 3 -51 -9 M -28 4 Q -40 9 -49 16",
    "M -17 8 Q 2 24 27 12 Q 16 23 12 30 Q -8 30 -17 8 Z",
    "M -11 -17 Q -2 -29 9 -34", "M 14 -14 Q 23 -8 19 1",
    [path("orchidBarring", "M -3 -29 Q -11 -10 0 8 Q -9 18 -3 27 Q -15 18 -15 7 Q -20 -9 -12 -21 Z M 9 -38 Q 8 -24 20 -19 Q 9 -14 11 0 Q 0 -11 3 -22 Z", "#60497a8a")],
  ],
  eye: [27, -5, 4.7], colors: ["#ddd0e7", "$orchid", "#5d547b"], belly: -26,
});

const jade = rig({
  body: "M -51 1 C -39 -7 -30 -14 -17 -18 C 4 -31 36 -30 54 -18 C 64 -13 69 -4 68 4 Q 65 21 40 28 C 3 38 -29 18 -50 11 Q -55 7 -51 1 Z",
  tail: "M -44 3 C -55 -2 -60 -15 -78 -18 C -84 -13 -78 1 -68 7 C -78 13 -80 22 -71 23 C -58 22 -52 16 -44 11 Z",
  dorsal: "M -23 -12 C -18 -29 -3 -34 3 -33 Q 11 -41 15 -37 Q 25 -41 32 -34 Q 41 -36 48 -24 L 47 -18 Z",
  ventral: "M -26 15 Q -10 35 19 40 Q 24 41 28 36 Q 36 37 42 24 L 31 13 Z",
  fin: "M 10 4 C -3 1 -21 10 -25 24 Q -13 28 1 18 Q 7 14 10 4 Z",
  marks: [
    "M -49 8 Q -66 4 -77 -12 M -49 9 Q -63 12 -73 19",
    "M -39 11 Q -10 17 18 19 Q 48 17 65 6 Q 59 25 36 27 Q 6 34 -39 11 Z",
    "M -29 -6 Q -1 -25 29 -24", "M 30 -16 Q 38 -9 36 3",
    [
      path("bigPattern", "M -37 -2 Q -27 -7 -20 -9 L -9 -2 Q -31 8 -37 -2 Z M -12 -13 Q 0 -21 8 -17 Q 13 -15 15 -11 Q -4 -2 -12 -13 Z M 15 -20 Q 31 -24 35 -17 Q 35 -11 27 -11 Q 17 -11 15 -20 Z", "#265a64a8"),
      ellipse("bigFleck1", -8, -4, 2.8, 2.2, "#def0b7a8"),
      ellipse("bigFleck2", 4, -9, 3.6, 2.5, "#def0b7ad"),
      ellipse("bigFleck3", 21, -11, 2.3, 1.8, "#def0b7ad"),
    ],
  ],
  eye: [49, -5, 5.65], colors: ["#b8dcaa", "$jade", "#275565"], belly: -48,
});

const silver = rig({
  body: "M -17 0 Q -6 -9 4 -10 Q 18 -10 25 0 Q 23 7 10 9 Q -8 10 -17 3 Z",
  tail: "M -15 1 Q -22 -1 -29 -9 Q -33 -5 -28 0 Q -31 5 -32 9 Q -25 10 -15 4 Z",
  dorsal: "M -12 -4 Q -7 -15 3 -16 L 11 -7 Z",
  ventral: "M -8 3 L -4 13 Q 4 14 10 7 Z",
  fin: "M 7 1 Q 0 0 -7 7 Q 2 10 7 5 Z",
  marks: [
    "M -17 2 Q -23 1 -28 -5 M -17 2 L -28 7", "M -12 4 Q 4 6 20 3 Q 9 11 -12 4 Z",
    "M -7 -3 Q 1 -8 10 -7", "M 7 -5 Q 10 -3 10 1",
    [line("silverFlank", "M -15 0 Q 1 -3 12 -1", "#ffffff9a", 1.4)],
  ],
  eye: [16, -1.8, 2.8], colors: ["#fcf4cd", "#b6d4bb", "#4d8283"], belly: -16,
});
// The shared pectoral rays are scaled with the minnow rather than protruding from its belly.
silver.children.find(({ id }) => id === "fin").children[1].d = "M 5 3 Q 1 4 -3 6";

function fish(profile, pace, beats, initialSide, reaction) {
  const finClip = (duration, frequency, swing) => ({
    duration, loop: "loop",
    osc: {
      "tail.rotation": [osc(swing, frequency, .08), osc(swing * .13, frequency * .53, .27)],
      "dorsal.rotation": osc(swing * .19, frequency, .92),
      "ventral.rotation": osc(swing * .27, frequency, .82),
      "fin.rotation": osc(swing * .52, frequency * .78, .76),
      "fin.scaleY": osc(.1, frequency * .78, .76),
    },
  });
  const clips = {
    glide: finClip(2.3, pace, beats),
    engaged: finClip(1.9, pace * 1.26, beats * 1.13),
    sprint: finClip(1.05, pace * 1.83, beats * 1.35),
    sleep: { duration: 1.42, loop: "once", tracks: {
      "eye.opacity": [key(0, 1), key(.7, 1), key(1.29, 0)],
      "glint.opacity": [key(0, 1), key(.7, 1), key(1.29, 0)],
      "closedEye.opacity": [key(0, 0), key(.7, 0), key(1.29, 1)],
      "fin.rotation": [key(0, 0), key(.58, -7), key(1.42, -4)],
    } },
  };
  const animation = { name: "swim", initial: "cruise",
    states: {
      cruise: { clip: "glide" }, [reaction]: { clip: "engaged" },
      chase: { clip: "sprint" }, scatter: { clip: "sprint", speed: 1.16 }, sleep: { clip: "sleep" },
    },
    transitions: [
      { from: "*", to: "sleep", when: "dark", duration: .86 },
      { from: "*", to: "scatter", when: "!dark && alarm", duration: .09 },
      { from: "*", to: "chase", when: "!dark && !alarm && hungry", duration: .23 },
      { from: "*", to: reaction, when: "!dark && !alarm && !hungry && notice", duration: .34 },
      { from: ["sleep", "scatter", "chase", reaction], to: "cruise",
        when: "!dark && !alarm && !hungry && !notice", duration: .64 },
    ] };
  return {
    nodes: [profile], clips,
    machine: {
      inputs: { dark: bool(), alarm: bool(), hungry: bool(), notice: bool(), heading: number(0), lift: number(0) },
      layers: [animation, {
        name: "turn", initial: initialSide,
        states: { right: {}, left: {} },
        transitions: [
          { from: "left", to: "right", when: "heading > 0.078" },
          { from: "right", to: "left", when: "heading < -0.078" },
        ],
      }],
    },
    bindings: [
      target("profile.scaleX", 'is("turn", "right") ? 1 : -1', .23),
      target("profile.rotation", 'clamp(lift * 7, -12, 12) * prop("profile.scaleX")', .22),
    ],
  };
}

const components = {
  emberfish: fish(amber, 1.33, 11, "right", "inspect"),
  veilangelfish: fish(violet, 1.28, 9, "left", "avoid"),
  mossgoby: fish(jade, .87, 9, "left", "amble"),
  needleminnow: fish(silver, 1.87, 12, "left", "school"),
};

const roster = [
  { id: "pip", of: "emberfish", x: 202, y: 176, minX: 94, maxX: 623, speed: .4, food: [1, 2, 3], reach: 437,
    dusk: [251, 339], retreat: [207, 257], xOsc: [osc(104, .076, 0), osc(18, .131, 0)], yOsc: [osc(35, .127, 0), osc(13, .196, 0)] },
  { id: "veil", of: "veilangelfish", x: 475, y: 184, minX: 78, maxX: 624, speed: .48, food: [2, 1, 3], reach: 202,
    dusk: [139, 341], retreat: [103, 291], xOsc: [osc(-94, .062, 0), osc(29, .109, 0)], yOsc: [osc(39, .092, 0), osc(22, .166, 0)] },
  { id: "moss", of: "mossgoby", x: 418, y: 294, minX: 113, maxX: 614, speed: .71, food: [3, 2, 1], reach: 134,
    dusk: [390, 375], retreat: [509, 324], xOsc: [osc(-107, .043, 0), osc(31, .089, 0)], yOsc: [osc(28, .077, 0), osc(14, .137, 0)] },
  { id: "silverOne", of: "needleminnow", x: 551, y: 125, minX: 91, maxX: 628, speed: .38, food: [2, 3, 1], reach: 380,
    dusk: [560, 324], retreat: [609, 192], xOsc: [osc(-135, .082, 0), osc(36, .168, 0)], yOsc: [osc(-24, .113, 0), osc(19, .197, 0)] },
  { id: "silverTwo", of: "needleminnow", x: 597, y: 143, minX: 137, maxX: 663, speed: .42, food: [3, 2, 1], reach: 380,
    dusk: [504, 345], retreat: [648, 212], xOsc: [osc(-135, .082, 0), osc(36, .168, 0)], yOsc: [osc(-24, .113, 0), osc(19, .197, 0)] },
];
const active = (index) => `is("bite${index}", "shown") && prop("pellet${index}.y") > 72`;
const alarm = 'is("glass", "scattered")';
const notice = {
  pip: "pointer.inside && pointer.y > 50 && pointer.y < 435",
  veil: 'pointer.inside && dist(pointer.x, pointer.y, wx("veil"), wy("veil")) < 170',
  moss: "false",
  silverOne: "pointer.inside && pointer.y < 200 && pointer.x > 300",
  silverTwo: "pointer.inside && pointer.y < 200 && pointer.x > 300",
};
const hasFood = ({ food, x, reach }) => `abs(_dropX - ${x}) < ${reach} && (${food.map((i) => "(" + active(i) + ")").join(" || ")})`;
function swimmer(spec) {
  const { id, of, x, y } = spec;
  return { id, type: "instance", of, x, y, inputs: {
    dark: "night", alarm, hungry: hasFood(spec), notice: notice[id],
    heading: `prop("${id}Delta.x")`, lift: `prop("${id}Delta.y")`,
  } };
}

const pellets = [
  { index: 1, offset: -16, drift: -11, release: .19, land: 3.45, y: 435, color: "#ffd892" },
  { index: 2, offset: 0, drift: 10, release: .3, land: 3.66, y: 441, color: "#f9ae72" },
  { index: 3, offset: 16, drift: 12, release: .41, land: 3.94, y: 437, color: "#ffe3a6" },
];
function pellet({ index, offset, color }) {
  return group("pellet" + index, [
    group("morsel" + index, [
      ellipse("foodAura" + index, 0, 0, 10, 10, radial(0, 0, 10, "#fbc67380", "#fbc67300")),
      path("foodGrain" + index, "M -3.8 1 L -2.4 -2.8 L 1.5 -3.4 L 3.7 -.3 L 2.3 3 L -1.2 3.1 Z",
        color, { stroke: stroke("#9d5750", 1) }),
      line("foodLight" + index, "M -2.2 .2 L -.8 -1.75 L 1 -1.4", "#fff1bd", 1.1),
    ], { opacity: 0 }),
    group("crumbs" + index, [
      ellipse("crumbWest" + index, -8, -2, 1.8, 1.5, color),
      ellipse("crumbEast" + index, 7, -5, 1.8, 1.5, color),
      ellipse("crumbLow" + index, 2, 7, 1.6, 1.6, "#ffecb1"),
      ellipse("crumbHigh" + index, -2, -8, 1.25, 1.25, "#ffecb1"),
    ], { opacity: 0 }),
  ], { x: offset, y: 58 });
}

const face = rect("glassBounds", 360, 240, 704, 456, "#00000000", { radius: 27 });
const art = group("tank", [
  wall,
  group("garden", [...rearFronds.map((args) => frond(...args)),
    fan("farCoral", 387, 391, .59, "#759e9f"), fan("rearCoral", 626, 381, .77, "#659993", true),
    ...dust("waterSpeck", 38, [18, 89], [684, 289], "#d1efc065", 857),
  ]),
  ...floor,
  ...dust("sandGrain", 50, [18, 404], [686, 48], "#f3dba5", 10168),
  pebble("purplePebble", 167, 421, .82, ["#b8abbc", "#716484"]),
  pebble("littlePebble", 151, 429, .41, ["#c3acb5", "#6c6480"]),
  pebble("farPebble", 449, 396, .56, ["#abb799", "#647d72"]),
  pebble("ochrePebble", 351, 434, .83, ["#e4c48b", "#a27d64"]),
  bubbleStone,
  bulbClusters(),
  bubbleEmitter("ventBubbles", 4.6, 2.4, [3.6, 4.4], [-100, -81], [67, 74]),
  bubbleEmitter("fineBubbles", 2.1, 3.1, [3.2, 4], [-105, -80], [71, 79]),
  ...pellets.map(pellet),
  ...[roster[3], roster[4], roster[1], roster[2], roster[0]].map(swimmer),
  foregroundStone,
  group("foregroundGarden", [
    ...frontFronds.map((args) => frond(...args, true)),
    fan("pinkFan", 106, 437, .76, vertical(-65, 0, "#e7ab96", "#b4797f", "#704e65")),
    fan("lowFan", 569, 433, .34, "#788bb0", true),
    pebble("frontPebble", 117, 441, .6, ["#d3c2b5", "#7d6e76"]),
    pebble("stoneChip", 516, 433, .55, ["#a4ae94", "#5d746e"]),
  ]),
  rect("nightVeil", 360, 240, W, H, vertical(45, 461, "#142440f5", "#121c37df", "#171d34cd"), { opacity: 0 }),
  group("lampPool", [
    ellipse("moonPool", 598, 114, 168, 149, radial(591, 86, 156, "#ffe5a777", "#ffdb9141", "#d1a09600")),
    path("moonBeam", "M 569 72 L 609 72 L 699 391 Q 589 424 426 401 Z",
      vertical(69, 420, "#ffe9a770", "#edcd9541", "#ffde8f00")),
    ellipse("duneHalo", 555, 399, 136, 25, radial(557, 397, 131, "#fcd88b68", "#fcd88b0a", "#fcd88b00")),
  ], { opacity: 0 }),
  group("lamp", [
    path("lampCord", "M 583 26 H 595 V 58 H 583 Z", vertical(25, 52, "#325a60", "#162f43")),
    ellipse("lampLight", 589, 79, 33, 9, radial(589, 76, 34, "#fff8be", "#ffd07b", "#d3a46b35"), { opacity: .26 }),
    path("lampShade", "M 554 77 L 563 61 Q 567 51 580 51 H 598 Q 611 51 615 61 L 624 77 Q 599 87 554 77 Z",
      vertical(49, 82, "#d0b284", "#90785c", "#504a4c"), { stroke: stroke("#283b47", 1.7) }),
    line("lampRim", "M 556 77 Q 585 83 622 77", "#efd7a8", 2.4),
    line("lampGleam", "M 566 65 Q 568 55 582 55 H 592", "#f6ddb394", 1.4),
  ]),
  path("waterline", "M -5 29 H 725 V 52 Q 641 59 572 50 T 420 54 T 265 51 T 113 55 T -5 52 Z",
    vertical(28, 57, "#112f3f", "#235969", "#84c8bd"), { opacity: .91 }),
  line("surface", "M -5 52 Q 51 60 113 55 T 265 51 T 420 54 T 572 50 T 725 52", "#b3ebd5d9", 1.8),
  ellipse("surfaceRipple", 0, 59, 15, 4.4, null,
    { origin: [0, 59], opacity: 0, stroke: stroke("#ffe6b3", 2) }),
  group("touch", [
    ellipse("touchOuter", 0, 0, 21, 18, null, { stroke: stroke("#ede8c2cc", 1.6) }),
    ellipse("touchInner", 0, 0, 12, 10, null, { scaleX: .36, scaleY: .36, stroke: stroke("#ddf4dbb0", 1.4) }),
  ], { opacity: 0, scaleX: .26, scaleY: .26 }),
  path("glassEdge", "M 15 34 L 26 25 L 14 375 L 8 401 Z M 693 105 L 706 76 L 711 351 L 703 385 Z",
    vertical(54, 409, "#d5eee638", "#d5eee600", "#d5eee619")),
], { clip: "glassBounds" });

function bulbClusters() {
  return group("benthicCoral", [
    fan("creamFan", 296, 404, .48, vertical(-64, 0, "#e2ba8f", "#b38c7a", "#687575"), true),
    fan("violetFan", 492, 404, .73, vertical(-65, 0, "#bfadc5", "#93819a", "#5c657e")),
    fan("violetBud", 472, 407, .43, "#8b829f", true),
  ]);
}

const nodes = [
  rect("cabinet", 360, 240, W, H, vertical(0, H, "#294a55", "#182e3c", "#162731"), { radius: 34 }),
  face, art,
  rect("glassRim", 360, 240, 704, 456, null, { radius: 27, stroke: stroke("#9dc5b7a8", 1.4) }),
  rect("hood", 360, 23, 702, 30, vertical(9, 38, "#31545c", "#203f4f", "#193341"), { radius: 14 }),
  line("hoodBevel", "M 37 13 H 683", "#77a29d8c", 1.4),
  line("hoodSeam", "M 25 36 H 695", "#121f31", 1.7),
  rect("base", 360, 458, 703, 24, vertical(446, 471, "#365560", "#223b48", "#172c38"), { radius: 11 }),
  line("baseBevel", "M 28 448 H 693", "#d7b58b83", 1.5),
  ...[26, 694].map((x, i) => ellipse("hoodRivet" + i, x, 22, 3.7, 3.7, "#899c96",
    { stroke: stroke("#1b3443", 1.5) })),
];

const clips = {
  drift: { duration: 6.1, loop: "loop", osc: {
    ...Object.fromEntries(roster.flatMap(({ id, xOsc, yOsc }) => [[id + ".x", xOsc], [id + ".y", yOsc]])),
    ...Object.fromEntries([...rearFronds, ...frontFronds].map(([id], i) =>
      [id + ".rotation", [osc(4.1 + (i % 3), .145 + (i % 5) * .019, i * .091 % 1), osc(1.6, .31, i * .147 % 1)]])),
    "shaftWide.opacity": { ...osc(.11, .186, .07), bias: -.12 },
    "shaftFar.opacity": { ...osc(.09, .127, .26), bias: -.1 },
    "causticNear.x": [osc(13, .144, .02), osc(3, .283, .31)],
    "causticFar.x": osc(8, .174, .46),
    "pinkFan.rotation": osc(3.4, .168, .18),
    "farCoral.rotation": osc(3.1, .16, .69),
  } },
  blackout: { duration: 1.45, loop: "once", tracks: {
    "nightVeil.opacity": [key(0, .8), key(1.45, .94)],
    "lampPool.opacity": [key(0, .7), key(1.45, 1)],
    "lampLight.opacity": [key(0, .73), key(1.45, 1)],
    "surface.opacity": .28, "waterline.opacity": .30,
    "ventBubbles.rate": 0, "fineBubbles.rate": 0,
  } },
  concussion: { duration: 1.6, loop: "once", tracks: {
    "glassEdge.opacity": [key(0, 1), key(.1, .44), key(.37, 1)],
  } },
  touchPulse: { duration: .52, loop: "once", tracks: {
    "touch.opacity": [key(0, 0), key(.065, .84, "outQuad"), key(.19, .56), key(.52, 0)],
    "touch.scale": [key(0, .26), key(.33, 1.1, "outCubic"), key(.52, 1.22)],
    "touchInner.scale": [key(0, .36), key(.17, .85, "outBack"), key(.52, 1.06)],
  } },
  drop: {
    duration: 4.92, loop: "once", tracks: {
      "surfaceRipple.opacity": [key(0, 0), key(.14, .89), key(.27, .67), key(.71, 0)],
      "surfaceRipple.scaleX": [key(0, .52), key(.4, 1.94, "outCubic"), key(.77, 2.2)],
    },
  },
};
for (const { index, offset, drift, release, land, y } of pellets) {
  const id = "pellet" + index;
  clips.drop.tracks[id + ".x"] = [
    key(0, offset), key(release, offset), key(land * .51, offset + drift * .67), key(land, offset + drift),
  ];
  clips.drop.tracks[id + ".y"] = [
    key(0, 58), key(release, 58), key(release + .34, 90, "inQuad"),
    key(land - .32, y - 25, "linear"), key(land, y, "outCubic"),
  ];
  clips["bite" + index] = { duration: .38, loop: "once", tracks: {
    [`morsel${index}.opacity`]: [key(0, .46), key(.15, 0)],
    [`morsel${index}.scale`]: [key(0, .79), key(.15, .24)],
    [`crumbs${index}.opacity`]: [key(0, 0), key(.07, 1, "outQuad"), key(.38, 0)],
    [`crumbs${index}.scale`]: [key(0, .5), key(.2, 1.5, "outCubic"), key(.38, 2)],
  } };
}

const layers = [
  { name: "light", initial: "day", states: { day: { clip: "drift" }, night: { clip: "blackout" } },
    transitions: [
      { from: "day", to: "night", when: "night", duration: 1.15 },
      { from: "night", to: "day", when: "!night", duration: 1.21 },
    ] },
  { name: "glass", initial: "calm",
    states: { calm: {}, scattered: { clip: "concussion", onEnter: [{ emit: "startled" }] } },
    transitions: [
      { from: "calm", to: "scattered", when: "!night && (_knock || (_reversal && pointer.inside && pointer.speed > 570))", duration: .09 },
      { from: "scattered", to: "calm", when: "night", duration: .29 },
      { from: "scattered", to: "calm", onDone: true, when: "!_reversal || pointer.speed < 360", duration: .36 },
    ] },
  { name: "touchPulse", initial: "rest", states: { rest: {}, pulse: { clip: "touchPulse" } },
    transitions: [
      { from: "rest", to: "pulse", when: "_press && !night", duration: .018 },
      { from: "pulse", to: "rest", onDone: true, duration: .22 },
    ] },
  { name: "meal", initial: "ready", states: {
    ready: {},
    center: { onEnter: [{ set: { _dropX: 360 } }, { fire: "_sprinkle" }] },
    surface: { onEnter: [{ set: { _dropX: "_releaseX" } }, { fire: "_sprinkle" }] },
    drop: { clip: "drop" },
  }, transitions: [
    { from: "ready", to: "surface", when: "!night && _waterRelease && !_pressFish", duration: .11 },
    { from: "ready", to: "center", when: "!night && feed", duration: .11 },
    { from: ["center", "surface"], to: "drop", when: "!night && _sprinkle", duration: .11 },
    { from: ["center", "surface", "drop"], to: "ready", when: "night", duration: .64 },
    { from: "drop", to: "ready", onDone: true, duration: .61 },
    { from: "drop", to: "ready", after: 1.3, duration: .46, when: pellets.map(({ index }) =>
      `is("bite${index}", "eaten") && prop("crumbs${index}.opacity") < .005 && prop("morsel${index}.opacity") < .005`).join(" && ") },
  ] },
];
for (const { index, release, land } of pellets) {
  const id = "pellet" + index;
  const drop = 'is("meal", "drop") && !night';
  const isNearMouth = roster.map(({ id: fishId, food }) => {
    const otherChoices = food.slice(0, food.indexOf(index)).map((i) => "!(" + active(i) + ")");
    const reach = fishId === "moss" ? 37 : fishId.startsWith("silver") ? 25 : 30;
    return "(" + [
      hasFood(roster.find(({ id }) => id === fishId)),
      ...otherChoices, `dist(wx("${fishId}"), wy("${fishId}"), wx("${id}"), wy("${id}")) < ${reach}`,
    ].join(" && ") + ")";
  });
  const contact = `!${alarm} && prop("${id}.y") > 88 && (${isNearMouth.join(" || ")})`;
  layers.push({
    name: "bite" + index,
    initial: "hidden",
    states: {
      hidden: { pose: "hide" + index },
      ready: { pose: "hide" + index },
      shown: { pose: "show" + index },
      eaten: { clip: "bite" + index, onEnter: [{ emit: "fed", data: { pellet: index } }] },
      landed: { pose: "show" + index },
      faded: { pose: "hide" + index },
    },
    transitions: [
      { from: "*", to: "hidden", when: `!(${drop})`, duration: .29 },
      { from: "hidden", to: "ready", when: drop, duration: .11 },
      { from: "ready", to: "shown", after: release, duration: .18 },
      { from: "shown", to: "eaten", when: contact, duration: .105 },
      { from: "shown", to: "landed", after: land - release + .04, duration: .16 },
      { from: "landed", to: "faded", after: .24, duration: .49 },
    ],
  });
}

const waterHit = "pointer.x > 18 && pointer.x < 702 && pointer.y > 44 && pointer.y < 443";
const tankActive = `!night && ${waterHit}`;
const pressAtPointer = { set: { _touchX: "pointer.x", _touchY: "pointer.y" } };
const pressWater = [pressAtPointer, { set: { _pressFish: false } }, { fire: "_press" }];
// Resolve the release in the machine, after any same-frame pointerdown has stored its target.
const startMeal = [{ set: { _releaseX: "clamp(pointer.x, 47, 668)" } }, { fire: "_waterRelease" }];
const waterClick = `${tankActive} && is("meal", "ready")`;
const listeners = [
  { on: "pointerdown", target: "stoneBody", when: tankActive, do: pressWater },
  { on: "click", target: "stoneBody", when: waterClick, do: startMeal },
  ...roster.flatMap(({ id }) => [
    { on: "pointerdown", target: id, when: tankActive, do: [
      pressAtPointer, { set: { _pressFish: true } }, { fire: "_press" }, { fire: "_knock" },
    ] },
    { on: "click", target: id, when: tankActive, do: [{ set: { _pressFish: true } }] },
  ]),
  { on: "pointerdown", when: tankActive, do: pressWater },
  { on: "click", when: waterClick, do: startMeal },
  // Keep a sample of the previous significant horizontal move. A fast single pass is harmless.
  { on: "pointermove", when: tankActive, do: [{ set: {
    _reversal: "_tracked && time - _lastSweep < .42 && _lastDX * (pointer.x - _lastX) < -650",
    _lastSweep: "_tracked && abs(pointer.x - _lastX) > 13 ? time : _lastSweep",
    _lastDX: "_tracked && abs(pointer.x - _lastX) > 13 ? clamp(pointer.x - _lastX, -120, 120) : _lastDX",
    _lastX: "pointer.x", _tracked: true,
  } }] },
  { on: "pointermove", when: `!(${tankActive})`, do: [{ set: { _tracked: false, _lastDX: 0, _reversal: false } }] },
  { on: "pointerleave", do: [{ set: { _tracked: false, _lastDX: 0, _reversal: false } }] },
];

const bindings = [
  target("distantWater.x", "pointer.inside ? (pointer.x - 360) * -.012 : 0", .73),
  target("distantWater.y", "pointer.inside ? (pointer.y - 240) * -.008 : 0", .73),
  target("garden.x", "pointer.inside ? (pointer.x - 360) * .024 : 0", .64),
  target("foregroundGarden.x", "pointer.inside ? (pointer.x - 360) * .033 : 0", .49),
  target("touch.x", "_touchX", .049), target("touch.y", "_touchY", .049),
  target("surfaceRipple.x", "_dropX", .105),
  ...pellets.map(({ index }) => target(`pellet${index}.x`, "_dropX", .15, "add")),
];
const ambientGoals = {
  pip: [
    "lerp(prop('pip.x'), clamp(pointer.x - 19, 94, 623), .9)",
    "lerp(prop('pip.y'), clamp(pointer.y + 6, 107, 337), .85)",
  ],
  veil: [
    "clamp(prop('veil.x') + clamp((wx('veil') - pointer.x) / 72, -1, 1) * 128, 91, 622)",
    "clamp(prop('veil.y') + clamp((wy('veil') - pointer.y) / 72, -1, 1) * 46, 128, 320)",
  ],
  moss: ["prop('moss.x')", "prop('moss.y')"],
  silverOne: ["prop('silverOne.x') - 29", "max(90, prop('silverOne.y') - 14)"],
  silverTwo: ["prop('silverTwo.x') - 29", "max(112, prop('silverTwo.y') - 14)"],
};

for (const spec of roster) {
  const { id, minX, maxX, speed, food, dusk, retreat } = spec;
  const findPellet = (axis, offset) =>
    food.reduceRight((fallback, i) => `(${active(i)}) ? prop("pellet${i}.${axis}") ${offset} : (${fallback})`, `prop("${id}.${axis}")`);
  const chaseX = findPellet("x", "");
  const chaseY = findPellet("y", "+ 12");
  // This empty group carries the same-step local displacement into child input mappings.
  // By the time mappings run, wx/wy already point at the new pose.
  nodes.push(group(id + "Delta", []));
  const motionGoal = (axis, i, chaseGoal) =>
    `night ? ${dusk[i]} : ${alarm} ? ${retreat[i]} : (${hasFood(spec)}) ? (${chaseGoal}) : (${notice[id]}) ? (${ambientGoals[id][i]}) : prop("${id}.${axis}")`;
  const displacement = (axis) => `2 * (prop("${id}.${axis}") - w${axis}("${id}"))`;
  const motionSignal = (axis) => {
    const delta = displacement(axis);
    return `sign(${delta}) * clamp(abs(${delta}) - .025, 0, 2)`;
  };
  bindings.push(
    target(id + ".x", `clamp(${motionGoal("x", 0, chaseX)}, ${minX}, ${maxX})`, speed),
    target(id + ".y", `clamp(${motionGoal("y", 1, chaseY)}, 91, 382)`, speed * .96),
    { target: id + "Delta.x", mode: "set", expr: motionSignal("x") },
    { target: id + "Delta.y", mode: "set", expr: motionSignal("y") },
  );
}

const doc = {
  wisp: "0.1",
  name: "Glasswater Aquarium",
  description: "Five fish inhabit a light-filled planted tank. Forward pointer movement, presses, releases and leave in artboard coordinates. Hover to watch Pip follow and Veil keep its distance. Tap open water to drop three pellets below the surface, tap a fish or quickly shake left and right to scatter the tank. Fire feed for a center batch. Set night (boolean, defaults false) to light the lamp and let the fish rest. Feed and glass gestures are active by day. Listen for fed (once per pellet eaten, data.pellet is 1–3) and startled (once per scatter). No string inputs.",
  artboard: { width: W, height: H, background: "$ink" }, palette, nodes, components, clips,
  poses: Object.fromEntries(pellets.flatMap(({ index }) => [
    ["hide" + index, { [`morsel${index}.opacity`]: 0 }],
    ["show" + index, { [`morsel${index}.opacity`]: 1 }],
  ])),
  machine: {
    inputs: {
      night: { ...bool(), note: "Dim the tank, light the lamp and settle the fish near the sand" },
      feed: trigger("Drop three pellets from the middle of the surface by day"),
      _dropX: number(360, "Internal: accepted feeding coordinate"),
      _touchX: number(360), _touchY: number(240), _pressFish: bool(),
      _lastX: number(360), _lastDX: number(0), _lastSweep: number(-1), _tracked: bool(), _reversal: bool(),
      _releaseX: number(360), _waterRelease: trigger(), _press: trigger(), _sprinkle: trigger(), _knock: trigger(),
    },
    layers, listeners,
  },
  bindings,
};

writeFileSync(new URL("aquarium.wisp.json", import.meta.url), JSON.stringify(doc, null, 2) + "\n");
