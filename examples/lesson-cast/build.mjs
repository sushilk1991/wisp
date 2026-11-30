/**
 * Original vector artwork and animation for the Lesson Cast.
 * Run node examples/lesson-cast/build.mjs from any working directory.
 */
import { readFileSync, writeFileSync } from "node:fs";

const ink = "#29253c";
const paper = "#fffaf1";
const font = readFileSync(new URL("../recap/fonts/Inter-Bold-subset.ttf", import.meta.url)).toString("base64");
const pen = (color, width = 3) => ({ color, width, cap: "round", join: "round" });
const path = (id, d, fill, stroke) => ({ id, type: "path", d, fill, ...(stroke && { stroke }) });
const ellipse = (id, cx, cy, rx, ry, fill) => ({ id, type: "ellipse", cx, cy, rx, ry, fill });
const rect = (id, cx, cy, width, height, radius, fill, stroke) => ({
  id, type: "rect", cx, cy, width, height, radius, fill, ...(stroke && { stroke }),
});
const group = (id, origin, children, rest = {}) => ({ id, type: "group", origin, children, ...rest });
const label = (id, text, x, y, size, fill = ink, options = {}) => ({
  id, type: "text", text, font: "inter", at: [x, y], size, fill, ...options,
});
const centered = (id, text, x, y, size, fill, options) => label(id, text, x, y, size, fill, { align: "center", ...options });
const star = (id, x, y, size, fill) => path(id,
  `M ${x} ${y - size} Q ${x + 1} ${y - 1} ${x + size} ${y} Q ${x + 1} ${y + 1} ${x} ${y + size} Q ${x - 1} ${y + 1} ${x - size} ${y} Q ${x - 1} ${y - 1} ${x} ${y - size} Z`, fill);
const keys = (...points) => points.map(([t, v, ease]) => ({ t, v, ...(ease && { ease }) }));
const once = (duration, tracks) => ({ duration, loop: "once", tracks });
const event = (emit) => ({ emit });
const trigger = (note) => ({ type: "trigger", note });
const gesture = ["cheer", "oops", "thinking", "wave"];

const cast = [
  {
    id: "tillo", name: "Tillo", language: "SPANISH", line: "Hola!", x: 130,
    panel: "#f8e5c6", accent: "#a64a22", shade: "#e5bd8d", spark: "#e68433",
    face: [-1, -63], shoulders: [[-37, -56], [38, -56]], limbs: "#984326", mitten: "#ffb243",
    feet: [
      path("footL", "M-25 -23 Q-31 -8 -39 -6 Q-42 2 -31 2 L-17 2 Q-11 -2 -14 -19 Z", "#9c432a"),
      path("footR", "M14 -20 Q12 -1 21 2 H33 Q43 1 39 -5 Q28 -8 27 -24 Z", "#9c432a"),
    ],
    shell: [
      ellipse("handle", 0, -124, 11, 14, "#a24b2b"),
      ellipse("handleHole", 0, -127, 5, 6, "#ffdf9a"),
      path("bell", "M-51 -34 C-43 -44 -44 -57 -39 -78 C-35 -99 -21 -114 0 -114 C24 -114 38 -99 42 -76 C46 -53 48 -43 55 -34 Q61 -24 49 -20 Q4 -9 -49 -20 Q-59 -23 -51 -34 Z", "#ffb34a", pen("#9b4829")),
      path("bellLight", "M-33 -61 C-29 -84 -20 -99 -6 -101 C-10 -95 -11 -86 -13 -75 Q-17 -63 -23 -58 Q-29 -54 -33 -61 Z", "#ffd988"),
      path("lip", "M-49 -33 Q-1 -46 53 -33 Q62 -26 49 -20 Q4 -9 -49 -20 Q-59 -24 -49 -33 Z", "#df692e", pen("#9b4829", 2.5)),
      path("metalEdge", "M-43 -29 Q-1 -39 46 -30", null, pen("#ffd27e", 3)),
      ellipse("clapper", 1, -15, 9, 6, "#9c432a"),
    ],
  },
  {
    id: "marn", name: "Marn", language: "FRENCH", line: "Bonjour!", x: 360,
    panel: "#dfebd8", accent: "#236052", shade: "#b6d1b6", spark: "#419878",
    face: [0, -74], shoulders: [[-30, -75], [34, -72]], limbs: "#286555", mitten: "#78c5a2",
    feet: [
      rect("footL", -17, -9, 16, 22, 7, "#286555"), rect("footR", 18, -9, 16, 22, 7, "#286555"),
    ],
    shell: [
      path("mailBody", "M-37 -25 V-99 Q-37 -125 -13 -129 H12 Q36 -127 38 -101 V-25 Q37 -18 29 -17 H-29 Q-37 -18 -37 -25 Z", "#6ec5a3", pen("#285f51")),
      path("mailSide", "M16 -129 Q36 -124 38 -101 V-25 Q37 -18 28 -17 H14 Q21 -23 21 -36 V-103 Q21 -120 16 -129 Z", "#49a78a"),
      path("mailRim", "M-29 -96 Q-28 -119 -9 -120 H10", null, pen("#a3e0bb", 4)),
      rect("slotBezel", -1, -101, 39, 12, 5, "#438c74"),
      rect("mailSlot", -1, -102, 31, 4, 2, "#264e47"),
      group("flag", [32, -96], [
        path("flagPost", "M32 -96 V-138", null, pen("#285f51", 4)),
        path("flagCloth", "M33 -140 L57 -135 L48 -124 L33 -127 Z", "#f47f63", pen("#914b44", 2)),
      ], { rotation: 13 }),
      rect("door", -2, -37, 46, 23, 5, "#81d3ab", pen("#4a997f", 1.5)),
      path("envelope", "M-14 -42 H11 V-32 H-14 Z M-14 -42 L-1.5 -35 L11 -42", null, pen("#317961", 1.6)),
      ellipse("flagRivet", 32, -95, 3.5, 3.5, "#285f51"),
    ],
  },
  {
    id: "fenn", name: "Fenn", language: "ITALIAN", line: "Ciao!", x: 590,
    panel: "#ebe2f7", accent: "#63448c", shade: "#cfb9e8", spark: "#9970cf",
    face: [0, -76], shoulders: [[-39, -72], [43, -72]], limbs: "#65438c", mitten: "#b58de5",
    feet: [],
    back: [
      group("tail", [4, -41], [
        path("tailCord", "M4 -41 C19 -25 58 -43 58 -23 C58 -9 32 -3 48 4", null, pen("#705298", 2.5)),
        path("bowUpper", "M38 -27 L28 -38 Q27 -40 24 -37 L28 -24 L35 -23 L47 -19 Q50 -19 48 -23 L42 -30 Z", "#ff9b6f", pen("#a65955", 1.3)),
        path("bowLower", "M51 -11 L61 -9 Q63 -8 61 -6 L51 -3 L46 -6 L39 -10 Q37 -12 40 -13 L48 -14 Z", "#f9c765", pen("#9d6d44", 1.3)),
      ]),
    ],
    shell: [
      path("kite", "M-57 -79 L-10 -142 Q-5 -150 2 -143 L58 -83 Q62 -78 56 -73 L7 -26 Q4 -22 -1 -25 L-56 -72 Q-62 -75 -57 -79 Z", "#b894ea", pen("#65438c")),
      path("fold", "M-4 -141 L11 -80 L56 -77 L5 -27 L11 -80 L-56 -76 Z", "#a278d6"),
      path("silk", "M-47 -83 L-7 -135 L7 -81 Z", "#d5b9f6"),
      path("kiteSeam", "M-53 -77 L10 -80 L52 -78 M-5 -139 L10 -80 L5 -28", null, pen("#8058ac", 1.8)),
      path("facePatch", "M-30 -79 Q-26 -93 -1 -93 Q22 -93 30 -79 Q32 -58 4 -54 Q-27 -54 -30 -79 Z", "#d0aaf0"),
      path("corner", "M-19 -115 L-9 -130 L-5 -115 Z", "#fff0fc"),
    ],
  },
];

// All mouths use the same cubic segments so both host lip-sync and authored expressions morph.
function mouthAt(y, width, upper, lower, corner = 0) {
  const x = width * 0.58;
  return `M${-width} ${y + corner} C${-x} ${y + upper} ${x} ${y + upper} ${width} ${y + corner} C${x} ${y + lower} ${-x} ${y + lower} ${-width} ${y + corner} Z`;
}

function rig(character, index) {
  const [fx, fy] = character.face;
  const mouthY = fy + 13;
  const shapes = [
    mouthAt(mouthY, 8, -0.55, 2.2, -1.5),
    mouthAt(mouthY, 5, -2.5, 5.5),
    mouthAt(mouthY, 12, -3.5, 10, -2),
    mouthAt(mouthY, 5, -7.5, 9),
  ];
  const [closed, small, wide, round] = shapes;
  const delight = mouthAt(mouthY, 13, -1, 13, -5);
  const wince = mouthAt(mouthY, 8, -8, -1, 2.5);
  const pucker = mouthAt(mouthY - 1, 4, -1.3, 3.8, 1);
  const arm = (side, [x, y], dx, dy) => group(`arm${side}`, [x, y], [
    path(`sleeve${side}`, `M${x} ${y} Q${x + dx} ${y + 5} ${x + dx} ${y + dy}`, null, pen(character.limbs, 7)),
    ellipse(`hand${side}`, x + dx, y + dy, 6, 7, character.mitten),
    path(`thumb${side}`, `M${x + dx} ${y + dy + 6} l${dx < 0 ? -3 : 3} -4`, null, pen(character.limbs, 1.5)),
  ]);
  const eyes = (side, x, y) => group(`eye${side}`, [x, y], [
    ellipse(`eyeWhite${side}`, x, y, 7, 9, paper),
    ellipse(`pupil${side}`, x + 1, y + 1, 3.9, 5.8, ink),
    ellipse(`glint${side}`, x + 2, y - 1.3, 1.2, 1.5, "#fff"),
  ]);
  const waveSide = index === 1 ? "L" : "R";
  const waveFlourish = waveSide === "L"
    ? "M-65 -108 q-7 3 -8 10 M-70 -114 q-10 5 -12 13"
    : "M66 -108 q7 3 8 10 M71 -114 q10 5 12 13";
  const nodes = [
    ellipse("shadow", 0, 3, index === 2 ? 33 : 42, 6, character.shade),
    group("body", [0, 0], [
      ...(character.back ?? []), ...character.feet,
      arm("L", character.shoulders[0], -22, 19), arm("R", character.shoulders[1], 22, 16),
      ...character.shell,
      group("face", [fx, fy], [
        ellipse("cheekL", fx - 20, fy + 10, 5.5, 2.9, index === 1 ? "#f3a685" : "#f18c88"),
        ellipse("cheekR", fx + 20, fy + 10, 5.5, 2.9, index === 1 ? "#f3a685" : "#f18c88"),
        eyes("L", fx - 11, fy), eyes("R", fx + 11, fy),
        group("browL", [fx - 12, fy - 13], [path("browLineL", `M${fx - 16} ${fy - 12} q4 -3 8 -0.5`, null, pen(character.limbs, 1.8))]),
        group("browR", [fx + 12, fy - 13], [path("browLineR", `M${fx + 8} ${fy - 12.5} q4 -2.5 8 .5`, null, pen(character.limbs, 1.8))]),
        path("mouth", closed, ink),
      ]),
    ], index === 2 ? { y: -5 } : {}),
    group("confetti", [0, -90], [
      star("sparkL", -59, -111, 9, character.spark), star("sparkR", 62, -113, 11, character.spark),
      ellipse("sparkDotL", -72, -89, 3, 3, character.spark), ellipse("sparkDotR", 71, -97, 3, 3, character.spark),
    ], { opacity: 0 }),
    { ...path("waveLines", waveFlourish, null, pen(character.accent, 2)), opacity: 0 },
    group("thought", [55, -113], [
      ellipse("thoughtDot", 44, -104, 2.5, 2.5, character.accent),
      ellipse("thoughtCloud", 58, -119, 12, 10, paper),
      path("question", "M54 -122 Q54 -126 59 -125 Q64 -124 62 -120 L58 -117", null, pen(character.accent, 1.5)),
      ellipse("questionDot", 58, -113.5, 1, 1, character.accent),
    ], { opacity: 0 }),
  ];

  // The shoulder pivots ride the body. The optional accessories lag that same body.
  const direction = waveSide === "L" ? 1 : -1;
  const swing = (deg) => deg * direction;
  const effort = [1, 0.82, 1.13][index];
  const clips = {
    breathe: { duration: [2.2, 2.56, 2.84][index], tracks: {}, osc: {
      "body.scaleY": { amp: 0.025, freq: 1 / [2.2, 2.56, 2.84][index], phase: index * 0.17 },
      "body.rotation": { amp: [0.65, 0.3, 2.8][index], freq: 0.33, phase: index * 0.13 },
      ...(index === 2 && { "body.y": { amp: 2.8, freq: 0.45 } }),
    } },
    blink: once(0.22, Object.fromEntries(["L", "R"].map((side) => [
      `eye${side}.scaleY`, keys([0, 1], [0.09, 0.08], [0.13, 0.08], [0.22, 1]),
    ]))),
    talk: {
      duration: 0.74, loop: "loop", tracks: {
        "mouth.d": keys([0, closed], [0.18, wide], [0.33, small], [0.46, round], [0.59, wide], [0.74, closed]),
        "body.rotation": keys([0, 0], [0.21, -3 * effort], [0.49, 2.5 * effort], [0.74, 0]),
        [`arm${waveSide}.rotation`]: keys([0, 0], [0.24, swing(36)], [0.51, swing(28)], [0.74, 0]),
      },
    },
    cheer: once(1.46, {
      "body.y": keys([0, 0], [0.14, 3], [0.43, -22 * effort, "outCubic"], [0.52, -19 * effort], [0.77, 0, "inQuad"], [0.9, -4], [1.46, 0]),
      "body.scaleY": keys([0, 1], [0.14, 0.92], [0.36, 1.025], [0.68, 1], [0.77, 0.94], [0.95, 1.02], [1.46, 1]),
      "body.rotation": keys([0, 0], [0.16, -3], [0.46, index === 1 ? 9 : -9], [0.82, 3], [1.1, 0]),
      "armL.rotation": keys([0, 0], [0.18, -9], [0.43, 119], [0.76, 100], [1.1, 47], [1.46, 0]),
      "armR.rotation": keys([0, 0], [0.16, 8], [0.42, -120], [0.76, -94], [1.17, -54], [1.46, 0]),
      "mouth.d": keys([0, closed], [0.28, delight], [0.89, delight], [1.46, closed]),
      "confetti.y": keys([0.2, 11], [0.55, -5, "outCubic"], [1.15, -12]),
      "confetti.opacity": keys([0.19, 0], [0.44, 1], [0.7, 1], [1.19, 0]),
      "shadow.scaleX": keys([0, 1], [0.44, 0.65], [0.77, 1]),
    }),
    oops: once(1.35, {
      "body.rotation": keys([0, 0], [0.14, 3], [0.34, -12 * effort], [0.48, 7], [0.65, -7], [0.93, -5], [1.35, 0]),
      "body.scaleY": keys([0, 1], [0.34, 0.86], [0.77, 0.89], [1.35, 1]),
      "armL.rotation": keys([0, 0], [0.35, 24], [0.78, 21], [1.35, 0]),
      "armR.rotation": keys([0, 0], [0.35, -26], [0.79, -25], [1.35, 0]),
      "mouth.d": keys([0, closed], [0.32, wince], [0.92, wince], [1.35, closed]),
      "eyeL.scaleY": keys([0, 1], [0.33, 0.66], [0.77, 0.83], [1.24, 1]),
      "eyeR.scaleY": keys([0, 1], [0.33, 0.81], [0.77, 0.93], [1.24, 1]),
      "browL.rotation": keys([0, 0], [0.31, -24], [0.82, -24], [1.35, 0]),
      "browR.rotation": keys([0, 0], [0.31, 24], [0.82, 24], [1.35, 0]),
    }),
    thinking: once(1.84, {
      "body.rotation": keys([0, 0], [0.46, index === 1 ? -12 : 12], [1.42, index === 1 ? -12 : 12], [1.84, 0]),
      "mouth.d": keys([0, closed], [0.44, pucker], [1.42, pucker], [1.84, closed]),
      "pupilL.y": keys([0, 0], [0.28, -3], [1.42, -3], [1.84, 0]),
      "pupilR.y": keys([0, 0], [0.28, -3], [1.42, -3], [1.84, 0]),
      [`arm${waveSide}.rotation`]: keys([0, 0], [0.46, swing(74)], [1.42, swing(74)], [1.84, 0]),
      "thought.opacity": keys([0.19, 0], [0.49, 1], [1.42, 1], [1.84, 0]),
      "thought.y": keys([0, 4], [0.57, -3], [1.42, -4], [1.84, -8]),
    }),
    wave: once(1.62, {
      [`arm${waveSide}.rotation`]: keys([0, 0], [0.14, swing(-8)], [0.39, swing(120)], [0.57, swing(96)], [0.77, swing(124)], [0.96, swing(98)], [1.13, swing(121)], [1.62, 0]),
      "body.rotation": keys([0, 0], [0.41, swing(-7)], [1.12, swing(-6)], [1.62, 0]),
      "mouth.d": keys([0, closed], [0.4, delight], [1.16, delight], [1.62, closed]),
      "waveLines.opacity": keys([0.24, 0], [0.43, 0.9], [0.62, 0.28], [0.79, 0.9], [0.97, 0.28], [1.14, 0.85], [1.41, 0]),
    }),
    ...Object.fromEntries(shapes.map((d, i) => [`mouth${i}`, { duration: 1, tracks: { "mouth.d": d } }])),
  };
  if (index === 1) clips.cheer.tracks["flag.rotation"] = keys([0, 0], [0.27, -23], [0.51, 13], [0.83, -8], [1.05, 4], [1.4, 0]);
  if (index === 2) {
    clips.breathe.osc["tail.rotation"] = { amp: 4, freq: 0.48, phase: 0.82 };
    clips.cheer.tracks["tail.rotation"] = keys([0, 0], [0.27, 14], [0.46, -12], [0.76, 17], [1.08, -8], [1.46, 0]);
  }
  return {
    nodes, clips,
    machine: {
      inputs: {
        speak: trigger("Play one line. The clip mouths syllables automatically when viseme is -1."),
        hush: trigger("End the current acting state so a different character can take the floor."),
        viseme: { type: "number", min: -1, max: 3, default: -1, note: "-1 auto; 0 closed, 1 small, 2 wide, 3 round. Set during speech." },
        ...Object.fromEntries(gesture.map((name) => [name, trigger(`Play ${name}, then return to idle.`)])),
      },
      layers: [
        { name: "ambient", initial: "breathe", states: { breathe: { clip: "breathe" } }, transitions: [] },
        {
          name: "acting", initial: "idle",
          states: { idle: {}, talk: { clip: "talk" }, ...Object.fromEntries(gesture.map((name) => [name, { clip: name }])) },
          transitions: [
            ...gesture.map((name) => ({ from: "*", to: name, when: name, duration: 0.15 })),
            { from: "*", to: "talk", when: "speak", duration: 0.13 },
            { from: "talk", to: "idle", when: "hush", duration: 0.15 },
            { from: "talk", to: "idle", after: 1.48, duration: 0.18 },
            ...gesture.map((name) => ({ from: name, to: "idle", onDone: true, duration: 0.24 })),
          ],
        },
        {
          name: "phonemes", initial: "automatic",
          states: { automatic: {}, manual: { blend: { input: "viseme", clips: shapes.map((_, i) => ({ clip: `mouth${i}`, at: i })) } } },
          transitions: [
            { from: "automatic", to: "manual", when: 'viseme >= 0 && is("acting", "talk")', duration: 0.12 },
            { from: "manual", to: "automatic", when: 'viseme < 0 || !is("acting", "talk")', duration: 0.12 },
          ],
        },
        {
          name: "eyelids", initial: "open", states: { open: {}, blink: { clip: "blink" } },
          transitions: [
            { from: "open", to: "blink", after: [2.25 + index * 0.35, 3.1 + index * 0.43], when: 'is("acting", "idle")', duration: 0.025 },
            { from: "blink", to: "open", onDone: true, duration: 0.025 },
          ],
        },
      ],
    },
  };
}

const speaker = Object.fromEntries(cast.map(({ id, name }) => [id, `speak${name}`]));
const castDrives = [["viseme", "Viseme"], ["thinking", "Think"], ["wave", "Wave"]];
const panelTop = 105;
const floor = 301;
const restNodes = [
  path("headerRule", "M25 89 H695", null, pen("#d7ccbc", 1.5)),
  star("schoolMark", 43, 48, 18, "#a75033"),
  ellipse("schoolMarkDot", 43, 48, 3, 3, "#f5efe5"),
  label("eyebrow", "POSTCARD CLUB", 73, 37, 13, "#774736", { letterSpacing: 2.1 }),
  label("title", "A world of hellos", 72, 69, 30),
  rect("lessonPill", 616, 48, 150, 31, 15.5, "#e9ddcd"),
  centered("lesson", "LESSON 01", 616, 53, 13, "#714e40", { letterSpacing: 1.9 }),
  ...cast.flatMap((c) => [
    rect(`${c.id}Card`, c.x, 221, 208, 232, 20, c.panel),
    path(`${c.id}Rule`, `M${c.x - 82} 310 h164`, null, pen(c.shade, 1.4)),
    ellipse(`${c.id}DotA`, c.x - 77, panelTop + 51, 2, 2, c.shade),
    ellipse(`${c.id}DotB`, c.x + 78, panelTop + 60, 3.5, 3.5, c.shade),
    star(`${c.id}Stamp`, c.x + 77, 132, 8, c.shade),
    label(`${c.id}Name`, c.name, c.x - 82, 328, 15),
    label(`${c.id}Language`, c.language, c.x + 82, 327, 11, c.accent, { align: "right", letterSpacing: 0.8 }),
    {
      id: c.id, type: "instance", of: c.id, x: c.x, y: floor,
      inputs: {
        speak: speaker[c.id], cheer: "right", oops: "wrong",
        hush: cast.filter((other) => other !== c).map((other) => speaker[other.id]).join(" || "),
        ...Object.fromEntries(castDrives.map(([input, suffix]) => [input, `${c.id}${suffix}`])),
      },
    },
  ]),
  rect("quizShadow", 360, 410, 668, 113, 21, "#dfd2c2"),
  rect("quiz", 360, 405, 668, 113, 21, "#fff9f0", pen("#dacebc", 1.6)),
  label("questionLabel", "THE QUICK QUIZ", 47, 374, 12, "#794e3d", { letterSpacing: 1.45 }),
  label("questionText", "Which is French?", 46, 406, 26),
  // One text node swaps the message while button paint crossfades.
  label("quizFeedback", "${quizLine}", 47, 435, 14, "#655a66", { maxWidth: 225 }),
  rect("answerHola", 372, 405, 157, 61, 14, "#f4e8d5", pen("#e1cdb2", 1.6)),
  rect("answerBonjour", 575, 405, 215, 61, 14, "#f4e8d5", pen("#e1cdb2", 1.6)),
  centered("answerHolaText", "Hola", 372, 413, 24, ink, { note: "Wrong answer." }),
  centered("answerBonjourText", "Bonjour", 575, 413, 24, ink, { note: "Right answer." }),
  ...cast.map((c) => group(`${c.id}Bubble`, [c.x, 136], [
    path(`${c.id}BubbleTail`, `M${c.x - 9} 143 L${c.x + 1} 155 L${c.x + 12} 142 Z`, paper),
    rect(`${c.id}BubbleCard`, c.x, 129, 130, 36, 18, paper),
    centered(`${c.id}BubbleText`, "${" + c.id + "Line}", c.x, 136, 21, c.accent, { maxWidth: 111 }),
  ], { opacity: 0 })),
];

const pose = (id, values) => Object.fromEntries(Object.entries(values).map(([prop, value]) => [`${id}.${prop}`, value]));
const speechClips = Object.fromEntries(cast.map((c) => [c.id, once(1.48, {
  [`${c.id}Bubble.opacity`]: keys([0, 0], [0.19, 1], [1.22, 1], [1.48, 0]),
  [`${c.id}Bubble.y`]: keys([0, 7], [0.26, 0, "outCubic"], [1.25, 0], [1.48, -3]),
})]));
const speechStates = Object.fromEntries(cast.map((c) => [c.id, { clip: c.id, onEnter: [event(`${c.id}Spoke`)] }]));
const speakInputs = Object.fromEntries(cast.map((c) => [speaker[c.id], trigger(`Have ${c.name} speak and show ${c.id}Line.`)]));
const quizPrompt = "Pick a greeting.";
const quizText = (quizLine) => ({ set: { quizLine } });
const lines = Object.fromEntries(cast.map((c) => [`${c.id}Line`, {
  type: "string", default: c.line, maxLength: 32, note: `${c.name}'s bubble text (Latin script).`,
}]));
const doc = {
  wisp: "0.1", name: "Lesson Cast",
  description: "Tap a cast card to show its greeting and play that character's speech. Tap Hola for a retry or Bonjour for a correct answer; the entire cast reacts. No host wiring is required for pointer input. Hosts can fire speakTillo, speakMarn, speakFenn, wrong, or right directly and set the tilloLine, marnLine and fennLine strings (up to 32 Latin-script characters). During speech set tilloViseme, marnViseme or fennViseme to 0 closed, 1 small, 2 wide or 3 round for lip-sync, or leave them at -1 for automatic mouthing. Fire tilloThink, marnThink or fennThink for thinking, and tilloWave, marnWave or fennWave for a wave. The scene emits tilloSpoke, marnSpoke, fennSpoke, answerWrong and answerRight on state entry.",
  artboard: { width: 720, height: 480, background: "#f5efe5" },
  fonts: { inter: { data: font } },
  components: Object.fromEntries(cast.map((c, i) => [c.id, rig(c, i)])),
  nodes: restNodes,
  poses: {
    retry: { ...pose("answerHola", { fill: "#fadad0", "stroke.color": "#dc9282" }), "quizFeedback.fill": "#a4493c" },
    correct: { ...pose("answerBonjour", { fill: "#cce6d2", "stroke.color": "#7daf93" }), "quizFeedback.fill": "#226152" },
  },
  clips: speechClips,
  machine: {
    inputs: {
      ...lines, ...speakInputs, wrong: trigger("Show retry feedback."), right: trigger("Celebrate the correct answer."),
      quizLine: { type: "string", default: quizPrompt, maxLength: 32, note: "Feedback text set by the quiz states." },
      ...Object.fromEntries(cast.flatMap((c) => [
        [`${c.id}Viseme`, { type: "number", min: -1, max: 3, default: -1, note: "-1 auto; 0 closed, 1 small, 2 wide, 3 round." }],
        [`${c.id}Think`, trigger(`Make ${c.name} think.`)],
        [`${c.id}Wave`, trigger(`Make ${c.name} wave.`)],
      ])),
    },
    layers: [
      { name: "speaker", initial: "none", states: { none: {}, ...speechStates }, transitions: [
        { from: cast.map((c) => c.id), to: "none", when: "right || wrong", duration: 0.14 },
        ...cast.map((c) => ({ from: "*", to: c.id, when: speaker[c.id], duration: 0.08 })),
        ...cast.map((c) => ({ from: c.id, to: "none", onDone: true, duration: 0.12 })),
      ] },
      { name: "quiz", initial: "ready", states: {
        ready: { onEnter: [quizText(quizPrompt)] },
        retry: { pose: "retry", onEnter: [quizText("Try again!"), event("answerWrong")] },
        correct: { pose: "correct", onEnter: [quizText("Oui! You got it."), event("answerRight")] },
      }, transitions: [
        { from: "*", to: "correct", when: "right", duration: 0.2 },
        { from: "*", to: "retry", when: "wrong", duration: 0.2 },
        { from: "correct", to: "ready", after: 3.2, duration: 0.27 },
        { from: "retry", to: "ready", after: 3, duration: 0.27 },
      ] },
    ],
    listeners: [
      ...cast.flatMap((c) => [c.id, `${c.id}Card`].map((target) => ({ on: "click", target, do: [{ fire: speaker[c.id] }] }))),
      { on: "click", target: "answerHola", do: [{ fire: "wrong" }] },
      { on: "click", target: "answerBonjour", do: [{ fire: "right" }] },
    ],
  },
};
writeFileSync(new URL("./lesson-cast.wisp.json", import.meta.url), JSON.stringify(doc, null, 2) + "\n");
