/**
 * Shared reusable Wisp component definition for Kibo, the plush coral-tangerine mascot.
 *
 * Centered at local origin (0, 0), ground plane at y = +104, spanning roughly
 * x: -125..+135, y: -172..+114 across all 7 moods.
 *
 * Host contract (component inputs):
 *   - mood          number 0..6 (default 0): 0=idle, 1=wave, 2=think, 3=cheer, 4=sulk, 5=sleep, 6=surprise
 *   - followPointer bool        (default true): track pointer with eyes, 2.5D face shift, body lean & ear lag
 *   - lookX         number -1..1 (default 0): manual horizontal gaze (-1..1) when followPointer is false
 *   - lookY         number -1..1 (default 0): manual vertical gaze (-1..1) when followPointer is false
 *   - poke          trigger: play a bouncy squish-hop reaction with a star burst (also fired by clicking Kibo)
 *
 * Emitted events:
 *   - "mood"   (data: "idle" | "wave" | "think" | "cheer" | "sulk" | "sleep" | "surprise")
 *   - "poked"  (when clicked or triggered)
 */

// Morph-compatible mouth paths: M C C C C Z (4 cubics, closed, non-crossing across all 42 mood pairs)
export const MOUTH = {
  idle: 'M -13 10 C -7 18, 7 18, 13 10 C 13 10.6, 13 10.6, 13 10.6 C 7 18.8, -7 18.8, -13 10.6 C -13 10.6, -13 10.6, -13 10 Z',
  wave: 'M -16 9 C -8 12, 8 12, 16 9 C 16 18, 10 25, 0 25 C -10 25, -16 18, -16 9 C -16 9, -16 9, -16 9 Z',
  think: 'M -4 14 C 1 11, 7 11, 12 14 C 12 14.5, 12 14.5, 12 14.5 C 7 11.8, 1 11.8, -4 14.5 C -4 14.5, -4 14.5, -4 14 Z',
  cheer: 'M -19 7 C -9 10, 9 10, 19 7 C 20 20, 13 30, 0 30 C -13 30, -20 20, -19 7 C -19 7, -19 7, -19 7 Z',
  sulk: 'M -12 19 C -6 11, 6 11, 12 19 C 12 19.6, 12 19.6, 12 19.6 C 6 11.8, -6 11.8, -12 19.6 C -12 19.6, -12 19.6, -12 19 Z',
  sleep: 'M -8 13 C -4 17, 4 17, 8 13 C 8 13.5, 8 13.5, 8 13.5 C 4 17.6, -4 17.6, -8 13.5 C -8 13.5, -8 13.5, -8 13 Z',
  surprise: 'M -9 10 C -5 5, 5 5, 9 10 C 12 16, 9 25, 0 25 C -9 25, -12 16, -9 10 C -9 10, -9 10, -9 10 Z',
};

function radial(cx, cy, r, stops, fx = cx, fy = cy) {
  return { type: 'radial', cx, cy, r, fx, fy, stops };
}

function linear(x1, y1, x2, y2, stops) {
  return { type: 'linear', x1, y1, x2, y2, stops };
}

function makeEye(side) {
  const s = side === 'L' ? -1 : 1;
  const cx = 27 * s;
  const cy = -16;
  const whiteId = `eyeWhite${side}`;
  return {
    id: `eye${side}`,
    type: 'group',
    origin: [cx, cy],
    children: [
      {
        id: whiteId,
        type: 'ellipse',
        cx,
        cy,
        rx: 18.5,
        ry: 20.5,
        fill: radial(cx - 4, cy - 6, 25, [
          { offset: 0, color: '#FFFFFF' },
          { offset: 0.78, color: '#FDF9F6' },
          { offset: 1, color: '#EAE1EE' },
        ]),
      },
      {
        id: `iris${side}`,
        type: 'group',
        origin: [cx, cy],
        clip: whiteId,
        children: [
          {
            id: `irisBase${side}`,
            type: 'ellipse',
            origin: [cx, cy + 1],
            cx,
            cy: cy + 1,
            rx: 13.2,
            ry: 14.8,
            fill: radial(cx, cy + 7, 16, [
              { offset: 0, color: '#61396C' },
              { offset: 0.55, color: '#271734' },
              { offset: 1, color: '#170D21' },
            ]),
          },
          {
            id: `pupil${side}`,
            type: 'ellipse',
            origin: [cx, cy + 1],
            cx,
            cy: cy + 1,
            rx: 7.6,
            ry: 8.6,
            fill: '#12091A',
          },
          {
            id: `catchBig${side}`,
            type: 'ellipse',
            origin: [cx - 5, cy - 6],
            cx: cx - 5,
            cy: cy - 6,
            rx: 4.6,
            ry: 5.3,
            rotation: -16,
            fill: '#FFFFFF',
          },
          {
            id: `catchSmall${side}`,
            type: 'ellipse',
            cx: cx + 5.5,
            cy: cy + 6.5,
            rx: 2.2,
            ry: 2.2,
            fill: '#FFFFFF',
            opacity: 0.92,
          },
        ],
      },
      {
        id: `lidUpper${side}`,
        type: 'group',
        origin: [cx, cy - 20],
        y: -48,
        clip: whiteId,
        children: [
          {
            id: `lidUpperFill${side}`,
            type: 'rect',
            cx,
            cy: cy - 2,
            width: 46,
            height: 46,
            fill: linear(cx, cy - 25, cx, cy + 21, [
              { offset: 0, color: '#FF8A61' },
              { offset: 1, color: '#F06342' },
            ]),
          },
          {
            id: `lidUpperRim${side}`,
            type: 'path',
            d: `M ${cx - 22} ${cy + 20} Q ${cx} ${cy + 24} ${cx + 22} ${cy + 20}`,
            stroke: { color: '#261830', width: 3.4, cap: 'round' },
          },
        ],
      },
      {
        id: `lidLower${side}`,
        type: 'group',
        origin: [cx, cy + 20],
        y: 30,
        clip: whiteId,
        children: [
          {
            id: `lidLowerFill${side}`,
            type: 'rect',
            cx,
            cy: cy + 16,
            width: 46,
            height: 28,
            fill: '#FF7D54',
          },
        ],
      },
      {
        id: `eyeArch${side}`,
        type: 'path',
        d: `M ${cx - 18.5} ${cy - 3} C ${cx - 14} ${cy - 21.5}, ${cx + 14} ${cy - 21.5}, ${cx + 18.5} ${cy - 3}`,
        stroke: { color: '#261830', width: 3.5, cap: 'round' },
      },
    ],
  };
}

export function buildMascotComponent() {
  const gazeWeight =
    'clamp(1 - mix("mood", "sleep") - mix("mood", "cheer") - 0.85 * mix("mood", "think") - 0.55 * mix("mood", "sulk"), 0, 1)';

  return {
    nodes: [
      // 1. Ground shadow (anchored on floor plane y = 104; shrinks/lightens during jumps)
      {
        id: 'groundShadow',
        type: 'ellipse',
        origin: [0, 104],
        cx: 0,
        cy: 104,
        rx: 76,
        ry: 14,
        fill: radial(0, 104, 76, [
          { offset: 0, color: 'rgba(66, 38, 58, 0.28)' },
          { offset: 0.65, color: 'rgba(66, 38, 58, 0.14)' },
          { offset: 1, color: 'rgba(66, 38, 58, 0)' },
        ]),
      },

      // 2. Ambient radial glow behind character (lights up in cheer & surprise)
      {
        id: 'haloGlow',
        type: 'ellipse',
        origin: [0, -4],
        cx: 0,
        cy: -4,
        rx: 122,
        ry: 116,
        opacity: 0,
        fill: radial(0, -4, 122, [
          { offset: 0, color: 'rgba(255, 214, 102, 0.54)' },
          { offset: 0.55, color: 'rgba(255, 166, 102, 0.20)' },
          { offset: 1, color: 'rgba(255, 166, 102, 0)' },
        ]),
      },

      // 3. Outer poke reaction wrapper (override layer multiplies cleanly with mood rig)
      {
        id: 'pokeRig',
        type: 'group',
        origin: [0, 102],
        children: [
          // Main Kibo character rig (anchored at floor [0, 102] for clean squash & stretch)
          {
            id: 'kiboRig',
            type: 'group',
            origin: [0, 102],
            children: [
              // Peeking fluffy cream-tipped tail on lower right
              {
                id: 'tailGroup',
                type: 'group',
                origin: [46, 66],
                children: [
                  {
                    id: 'tailBase',
                    type: 'path',
                    d: 'M 38 68 C 62 78, 94 68, 102 42 C 106 28, 94 18, 80 26 C 70 32, 60 46, 40 52 Z',
                    fill: radial(82, 38, 54, [
                      { offset: 0, color: '#FF9A72' },
                      { offset: 0.55, color: '#F56845' },
                      { offset: 1, color: '#C9412A' },
                    ]),
                  },
                  {
                    id: 'tailTip',
                    type: 'path',
                    d: 'M 78 30 C 86 20, 102 22, 102 38 C 100 47, 92 52, 83 48 C 78 44, 74 36, 78 30 Z',
                    fill: radial(90, 34, 20, [
                      { offset: 0, color: '#FFFDF8' },
                      { offset: 1, color: '#F6DFC4' },
                    ]),
                  },
                ],
              },

              // Stubby grounded feet
              {
                id: 'footL',
                type: 'group',
                origin: [-32, 88],
                children: [
                  {
                    id: 'footLShape',
                    type: 'path',
                    d: 'M -54 91 C -56 81, -40 76, -24 81 C -13 85, -12 95, -19 101 C -29 105, -52 103, -54 91 Z',
                    fill: linear(-34, 78, -34, 104, [
                      { offset: 0, color: '#D44B34' },
                      { offset: 1, color: '#9E3124' },
                    ]),
                  },
                  {
                    id: 'footLShine',
                    type: 'ellipse',
                    cx: -38,
                    cy: 88,
                    rx: 7.5,
                    ry: 3.5,
                    rotation: -10,
                    origin: [-38, 88],
                    fill: '#FF9E7B',
                    opacity: 0.35,
                  },
                ],
              },
              {
                id: 'footR',
                type: 'group',
                origin: [32, 88],
                children: [
                  {
                    id: 'footRShape',
                    type: 'path',
                    d: 'M 54 91 C 56 81, 40 76, 24 81 C 13 85, 12 95, 19 101 C 29 105, 52 103, 54 91 Z',
                    fill: linear(34, 78, 34, 104, [
                      { offset: 0, color: '#D44B34' },
                      { offset: 1, color: '#9E3124' },
                    ]),
                  },
                  {
                    id: 'footRShine',
                    type: 'ellipse',
                    cx: 38,
                    cy: 88,
                    rx: 7.5,
                    ry: 3.5,
                    rotation: 10,
                    origin: [38, 88],
                    fill: '#FF9E7B',
                    opacity: 0.35,
                  },
                ],
              },

              // Left stubby paddle arm (behind torso, rounded shoulder extending clearly outside silhouette)
              {
                id: 'armL',
                type: 'group',
                origin: [-62, 22],
                children: [
                  {
                    id: 'armLShape',
                    type: 'path',
                    d: 'M -52 12 C -72 10, -96 32, -94 52 C -92 65, -77 70, -64 60 C -52 50, -42 28, -52 12 Z',
                    fill: radial(-74, 30, 48, [
                      { offset: 0, color: '#FF9B72' },
                      { offset: 0.55, color: '#F56946' },
                      { offset: 1, color: '#CC432C' },
                    ]),
                  },
                  {
                    id: 'pawTipL',
                    type: 'path',
                    d: 'M -90 47 C -93 56, -84 65, -74 61 C -68 57, -70 46, -79 44 C -84 43, -88 44, -90 47 Z',
                    fill: '#FFF6E8',
                    opacity: 0.94,
                  },
                ],
              },

              // Right stubby paddle arm (also cleanly behind torso — zero shoulder seam in ANY mood!)
              {
                id: 'armR',
                type: 'group',
                origin: [62, 22],
                children: [
                  {
                    id: 'armRShape',
                    type: 'path',
                    d: 'M 52 12 C 72 10, 96 32, 94 52 C 92 65, 77 70, 64 60 C 52 50, 42 28, 52 12 Z',
                    fill: radial(74, 30, 48, [
                      { offset: 0, color: '#FF9B72' },
                      { offset: 0.55, color: '#F56946' },
                      { offset: 1, color: '#CC432C' },
                    ]),
                  },
                  {
                    id: 'pawTipR',
                    type: 'path',
                    d: 'M 90 47 C 93 56, 84 65, 74 61 C 68 57, 70 46, 79 44 C 84 43, 88 44, 90 47 Z',
                    fill: '#FFF6E8',
                    opacity: 0.94,
                  },
                ],
              },

              // Main plush pear-bean body + seamless ears + face
              {
                id: 'bodyGroup',
                type: 'group',
                origin: [0, 84],
                children: [
                  // Left ear — deep rounded base centered around pivot [-40, -56] tucked inside skull so zero corner ever pokes out!
                  {
                    id: 'earL',
                    type: 'group',
                    origin: [-40, -56],
                    children: [
                      {
                        id: 'earLOuter',
                        type: 'path',
                        d: 'M -64 -48 C -76 -78, -82 -114, -64 -126 C -46 -136, -24 -106, -18 -56 C -16 -36, -54 -28, -64 -48 Z',
                        fill: radial(-56, -98, 72, [
                          { offset: 0, color: '#FFA47B' },
                          { offset: 0.55, color: '#F76B47' },
                          { offset: 1, color: '#CF452E' },
                        ]),
                      },
                      {
                        id: 'earLInner',
                        type: 'path',
                        d: 'M -56 -56 C -65 -78, -68 -104, -59 -112 C -49 -118, -34 -96, -29 -64 C -28 -49, -50 -45, -56 -56 Z',
                        fill: linear(-56, -112, -38, -58, [
                          { offset: 0, color: '#FFD8C7' },
                          { offset: 1, color: '#FF9E8D' },
                        ]),
                      },
                    ],
                  },

                  // Right ear — exact mirror with deep rounded base inside skull
                  {
                    id: 'earR',
                    type: 'group',
                    origin: [40, -56],
                    children: [
                      {
                        id: 'earROuter',
                        type: 'path',
                        d: 'M 64 -48 C 76 -78, 82 -114, 64 -126 C 46 -136, 24 -106, 18 -56 C 16 -36, 54 -28, 64 -48 Z',
                        fill: radial(48, -98, 72, [
                          { offset: 0, color: '#FFA47B' },
                          { offset: 0.55, color: '#F76B47' },
                          { offset: 1, color: '#CF452E' },
                        ]),
                      },
                      {
                        id: 'earRInner',
                        type: 'path',
                        d: 'M 56 -56 C 65 -78, 68 -104, 59 -112 C 49 -118, 34 -96, 29 -64 C 28 -49, 50 -45, 56 -56 Z',
                        fill: linear(56, -112, 38, -58, [
                          { offset: 0, color: '#FFD8C7' },
                          { offset: 1, color: '#FF9E8D' },
                        ]),
                      },
                    ],
                  },

                  // Crown plush curl tuft
                  {
                    id: 'headTuft',
                    type: 'path',
                    origin: [0, -76],
                    d: 'M -11 -72 C -15 -92, -2 -106, 13 -101 C 6 -93, 7 -85, 17 -85 C 12 -76, 3 -70, -11 -72 Z',
                    fill: linear(-4, -104, 6, -72, [
                      { offset: 0, color: '#FFB086' },
                      { offset: 1, color: '#F06342' },
                    ]),
                  },

                  // Plump pear-chibi torso (rounder cheeks & plush hips, sunlit radial shading)
                  {
                    id: 'torso',
                    type: 'path',
                    d: 'M 0 -78 C 46 -78, 68 -50, 72 -8 C 76 26, 84 58, 64 80 C 48 95, 24 96, 0 96 C -24 96, -48 95, -64 80 C -84 58, -76 26, -72 -8 C -68 -50, -46 -78, 0 -78 Z',
                    fill: radial(-24, -36, 152, [
                      { offset: 0, color: '#FFB88C' },
                      { offset: 0.44, color: '#FF7851' },
                      { offset: 0.85, color: '#E8563A' },
                      { offset: 1, color: '#C83F2A' },
                    ], -28, -42),
                  },

                  // Soft sunlit crown highlight
                  {
                    id: 'bodyHighlight',
                    type: 'ellipse',
                    origin: [-24, -54],
                    cx: -24,
                    cy: -54,
                    rx: 21,
                    ry: 9,
                    rotation: -18,
                    fill: '#FFF6EB',
                    opacity: 0.34,
                  },

                  // Warm cream plush belly patch
                  {
                    id: 'bellyPatch',
                    type: 'path',
                    d: 'M 0 28 C 30 28, 51 44, 49 67 C 47 85, 28 92, 0 92 C -28 92, -47 85, -49 67 C -51 44, -30 28, 0 28 Z',
                    fill: radial(-8, 46, 58, [
                      { offset: 0, color: '#FFFDF8' },
                      { offset: 0.72, color: '#FAECD8' },
                      { offset: 1, color: '#EED1B2' },
                    ]),
                  },

                  // 2.5D shifting face group
                  {
                    id: 'faceGroup',
                    type: 'group',
                    origin: [0, -14],
                    children: [
                      // Soft rosy cheek blush
                      {
                        id: 'blushL',
                        type: 'ellipse',
                        cx: -47,
                        cy: 4,
                        rx: 15.5,
                        ry: 9,
                        opacity: 0.65,
                        fill: radial(-47, 4, 15.5, [
                          { offset: 0, color: 'rgba(255, 78, 108, 0.52)' },
                          { offset: 1, color: 'rgba(255, 78, 108, 0)' },
                        ]),
                      },
                      {
                        id: 'blushR',
                        type: 'ellipse',
                        cx: 47,
                        cy: 4,
                        rx: 15.5,
                        ry: 9,
                        opacity: 0.65,
                        fill: radial(47, 4, 15.5, [
                          { offset: 0, color: 'rgba(255, 78, 108, 0.52)' },
                          { offset: 1, color: 'rgba(255, 78, 108, 0)' },
                        ]),
                      },

                      // Open glossy expressive eyes
                      {
                        id: 'eyesOpen',
                        type: 'group',
                        children: [makeEye('L'), makeEye('R')],
                      },

                      // Joyful crescent eyes (^ ^) for cheer
                      {
                        id: 'eyesHappy',
                        type: 'group',
                        opacity: 0,
                        children: [
                          {
                            id: 'eyeHappyL',
                            type: 'path',
                            d: 'M -42 -11 C -36 -26, -18 -26, -12 -11',
                            stroke: { color: '#24172F', width: 5.5, cap: 'round' },
                          },
                          {
                            id: 'eyeHappyR',
                            type: 'path',
                            d: 'M 12 -11 C 18 -26, 36 -26, 42 -11',
                            stroke: { color: '#24172F', width: 5.5, cap: 'round' },
                          },
                        ],
                      },

                      // Peaceful sleeping arcs (u u) for sleep
                      {
                        id: 'eyesSleep',
                        type: 'group',
                        opacity: 0,
                        children: [
                          {
                            id: 'eyeSleepL',
                            type: 'path',
                            d: 'M -41 -16 C -35 -5, -19 -5, -13 -16',
                            stroke: { color: '#24172F', width: 4.8, cap: 'round' },
                          },
                          {
                            id: 'eyeSleepR',
                            type: 'path',
                            d: 'M 13 -16 C 19 -5, 35 -5, 41 -16',
                            stroke: { color: '#24172F', width: 4.8, cap: 'round' },
                          },
                        ],
                      },

                      // Expressive brows
                      {
                        id: 'browL',
                        type: 'path',
                        origin: [-27, -43],
                        d: 'M -39 -41 C -32 -47, -21 -47, -15 -42',
                        stroke: { color: '#612324', width: 5, cap: 'round' },
                      },
                      {
                        id: 'browR',
                        type: 'path',
                        origin: [27, -43],
                        d: 'M 15 -42 C 21 -47, 32 -47, 39 -41',
                        stroke: { color: '#612324', width: 5, cap: 'round' },
                      },

                      // Cute little button nose
                      {
                        id: 'noseGroup',
                        type: 'group',
                        children: [
                          {
                            id: 'nose',
                            type: 'path',
                            d: 'M -5 -3 C -3 -6, 3 -6, 5 -3 C 6 0, 3 4, 0 4 C -3 4, -6 0, -5 -3 Z',
                            fill: '#2B182E',
                          },
                          {
                            id: 'noseShine',
                            type: 'ellipse',
                            cx: -1.6,
                            cy: -3.2,
                            rx: 1.5,
                            ry: 0.9,
                            fill: '#9C7B9F',
                          },
                        ],
                      },

                      // Morphable mouth + clipped rosy tongue
                      {
                        id: 'mouthGroup',
                        type: 'group',
                        origin: [0, 14],
                        children: [
                          {
                            id: 'mouthPath',
                            type: 'path',
                            d: MOUTH.idle,
                            fill: '#5E1E31',
                            stroke: { color: '#2B182E', width: 3.4, cap: 'round', join: 'round' },
                          },
                          {
                            id: 'mouthTongue',
                            type: 'ellipse',
                            cx: 0,
                            cy: 25,
                            rx: 11.5,
                            ry: 7,
                            fill: '#FF7D92',
                            clip: 'mouthPath',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },

      // 4. Mood-specific props & deterministic emitters (clear of Kibo's head & ears)

      // Wave twinkle sparkle beside waving right paw
      {
        id: 'waveSparkle',
        type: 'group',
        origin: [116, -42],
        opacity: 0,
        children: [
          {
            id: 'waveStarBig',
            type: 'path',
            d: 'M 116 -54 L 119 -45 L 128 -42 L 119 -39 L 116 -30 L 113 -39 L 104 -42 L 113 -45 Z',
            fill: '#FFD166',
          },
          {
            id: 'waveStarDot',
            type: 'ellipse',
            cx: 102,
            cy: -60,
            rx: 3.4,
            ry: 3.4,
            fill: '#FF9B72',
          },
        ],
      },

      // Thinking bubble + animated stroke-trim spinner ring (cleanly offset to upper right of ear)
      {
        id: 'thinkGroup',
        type: 'group',
        origin: [110, -96],
        opacity: 0,
        children: [
          {
            id: 'thinkDot1',
            type: 'ellipse',
            origin: [84, -46],
            cx: 84,
            cy: -46,
            rx: 4.5,
            ry: 4.5,
            fill: '#FFFDF9',
            stroke: { color: '#E2D4C5', width: 2 },
          },
          {
            id: 'thinkDot2',
            type: 'ellipse',
            origin: [100, -68],
            cx: 100,
            cy: -68,
            rx: 7,
            ry: 7,
            fill: '#FFFDF9',
            stroke: { color: '#E2D4C5', width: 2 },
          },
          {
            id: 'thinkBubble',
            type: 'ellipse',
            origin: [122, -102],
            cx: 122,
            cy: -102,
            rx: 24,
            ry: 24,
            fill: '#FFFDF9',
            stroke: { color: '#E2D4C5', width: 2.5 },
          },
          {
            id: 'thinkTrack',
            type: 'ellipse',
            cx: 122,
            cy: -102,
            rx: 12,
            ry: 12,
            stroke: { color: '#F0E3D6', width: 4 },
          },
          {
            id: 'thinkSpinner',
            type: 'path',
            d: 'M 122 -114 A 12 12 0 1 1 121.99 -114 Z',
            stroke: { color: '#FF7650', width: 4, cap: 'round', trimStart: 0, trimEnd: 0.34, trimOffset: 0 },
          },
        ],
      },

      // Sulk storm cloud + raindrop emitter (clean breathing room above crown)
      {
        id: 'sulkCloud',
        type: 'group',
        origin: [0, -148],
        opacity: 0,
        children: [
          {
            id: 'rain',
            type: 'emitter',
            x: 0,
            y: -128,
            particle: {
              type: 'path',
              d: 'M 0 -7 C 3.5 -1, 4.5 2.5, 0 7 C -4.5 2.5, -3.5 -1, 0 -7 Z',
              fill: '#65B5F7',
            },
            rate: 0,
            max: 24,
            life: [0.65, 0.95],
            speed: [75, 115],
            angle: [84, 96],
            spawnX: [-38, 38],
            gravity: [0, 170],
            scaleOverLife: [1.0, 0.75],
            opacityOverLife: [0.95, 0],
          },
          {
            id: 'cloudBody',
            type: 'path',
            d: 'M -38 -130 C -50 -130, -56 -140, -48 -150 C -44 -155, -36 -156, -30 -154 C -26 -166, -10 -172, 6 -168 C 18 -165, 25 -156, 27 -150 C 37 -152, 50 -146, 50 -136 C 50 -128, 42 -126, 34 -126 L -34 -126 C -36 -126, -37 -128, -38 -130 Z',
            fill: linear(0, -172, 0, -126, [
              { offset: 0, color: '#8E9FB8' },
              { offset: 1, color: '#586984' },
            ]),
          },
          {
            id: 'cloudHighlight',
            type: 'ellipse',
            cx: -6,
            cy: -158,
            rx: 14,
            ry: 5,
            fill: '#C8D6EA',
            opacity: 0.45,
          },
        ],
      },

      // Surprise shock rays radiating cleanly outside ears & crown
      {
        id: 'surpriseMarks',
        type: 'group',
        origin: [0, -124],
        opacity: 0,
        children: [
          {
            id: 'shockL',
            type: 'path',
            d: 'M -96 -112 L -114 -128',
            stroke: { color: '#FFD166', width: 6, cap: 'round' },
          },
          {
            id: 'shockL2',
            type: 'path',
            d: 'M -104 -82 L -124 -86',
            stroke: { color: '#FF7650', width: 5, cap: 'round' },
          },
          {
            id: 'shockTop',
            type: 'path',
            d: 'M 0 -146 L 0 -168',
            stroke: { color: '#FFD166', width: 6.5, cap: 'round' },
          },
          {
            id: 'shockR',
            type: 'path',
            d: 'M 96 -112 L 114 -128',
            stroke: { color: '#FFD166', width: 6, cap: 'round' },
          },
          {
            id: 'shockR2',
            type: 'path',
            d: 'M 104 -82 L 124 -86',
            stroke: { color: '#FF7650', width: 5, cap: 'round' },
          },
        ],
      },

      // Cheer multi-color confetti emitter (bursts cleanly above & around Kibo's ears)
      {
        id: 'confetti',
        type: 'emitter',
        x: 0,
        y: -120,
        particle: {
          type: 'rect',
          cx: 0,
          cy: 0,
          width: 8,
          height: 11,
          radius: 2,
          fill: '#FFD166',
        },
        colors: ['#FFD166', '#FF5D8F', '#32C7B2', '#7E6BFF', '#FF8E4B'],
        rate: 0,
        max: 52,
        life: [0.85, 1.3],
        speed: [110, 200],
        angle: [208, 332],
        spawnX: [-72, 72],
        gravity: [0, 290],
        drag: 0.45,
        spin: [-260, 260],
        scaleOverLife: [1.05, 0.72],
        opacityOverLife: [1, 0],
      },

      // Sleep drifting Z emitter
      {
        id: 'zzz',
        type: 'emitter',
        x: 46,
        y: -58,
        particle: {
          type: 'path',
          d: 'M -6 -7 L 6 -7 L -6 7 L 6 7',
          stroke: { color: '#7D76B5', width: 3.6, cap: 'round', join: 'round' },
        },
        rate: 0,
        max: 8,
        life: [1.8, 2.3],
        speed: [26, 38],
        angle: [264, 294],
        spawnX: [-6, 10],
        gravity: [0, -10],
        spin: [-10, 10],
        scaleOverLife: [0.58, 1.28],
        opacityOverLife: [0.95, 0],
      },

      // Click / poke star burst emitter
      {
        id: 'pokeStars',
        type: 'emitter',
        x: 0,
        y: -76,
        particle: {
          type: 'path',
          d: 'M 0 -8 L 2.2 -2.2 L 8 0 L 2.2 2.2 L 0 8 L -2.2 2.2 L -8 0 L -2.2 -2.2 Z',
          fill: '#FFD166',
        },
        colors: ['#FFD166', '#FF8A5C', '#FF5D8F', '#FFF0A8'],
        rate: 0,
        max: 38,
        life: [0.42, 0.70],
        speed: [115, 205],
        angle: [195, 345],
        spawnX: [-42, 42],
        gravity: [0, 220],
        drag: 0.75,
        spin: [-180, 180],
        scaleOverLife: [1.1, 0.3],
        opacityOverLife: [1, 0],
      },
    ],

    clips: {
      // Layer 1: Living idle — two asymmetric breaths + one subtle weight-shift sway + tail wag
      ambient: {
        duration: 4.4,
        loop: 'loop',
        tracks: {
          'bodyGroup.scaleY': [
            { t: 0, v: 1 },
            { t: 0.92, v: 1.042, ease: 'inOutSine' },
            { t: 2.2, v: 1, ease: 'inOutSine' },
            { t: 3.12, v: 1.042, ease: 'inOutSine' },
            { t: 4.4, v: 1, ease: 'inOutSine' },
          ],
          'bodyGroup.scaleX': [
            { t: 0, v: 1 },
            { t: 0.92, v: 0.978, ease: 'inOutSine' },
            { t: 2.2, v: 1, ease: 'inOutSine' },
            { t: 3.12, v: 0.978, ease: 'inOutSine' },
            { t: 4.4, v: 1, ease: 'inOutSine' },
          ],
          'faceGroup.y': [
            { t: 0, v: 0 },
            { t: 1.02, v: -2.4, ease: 'inOutSine' },
            { t: 2.2, v: 0, ease: 'inOutSine' },
            { t: 3.22, v: -2.4, ease: 'inOutSine' },
            { t: 4.4, v: 0, ease: 'inOutSine' },
          ],
          'bodyGroup.rotation': [
            { t: 0, v: 0 },
            { t: 1.1, v: 2.2, ease: 'inOutSine' },
            { t: 2.2, v: 0, ease: 'inOutSine' },
            { t: 3.3, v: -2.2, ease: 'inOutSine' },
            { t: 4.4, v: 0, ease: 'inOutSine' },
          ],
          'armL.rotation': [
            { t: 0, v: 0 },
            { t: 1.0, v: -4.5, ease: 'inOutSine' },
            { t: 2.2, v: 0, ease: 'inOutSine' },
            { t: 3.2, v: -4.5, ease: 'inOutSine' },
            { t: 4.4, v: 0, ease: 'inOutSine' },
          ],
          'armR.rotation': [
            { t: 0, v: 0 },
            { t: 1.0, v: 4.5, ease: 'inOutSine' },
            { t: 2.2, v: 0, ease: 'inOutSine' },
            { t: 3.2, v: 4.5, ease: 'inOutSine' },
            { t: 4.4, v: 0, ease: 'inOutSine' },
          ],
        },
        osc: {
          'tailGroup.rotation': { wave: 'sine', amp: 7, freq: 0.52, phase: 0.1 },
        },
      },

      // Mood 1: Wave (friendly hello — big outward waving arm + happy tilt + twinkle sparkle)
      wave: {
        duration: 1.4,
        loop: 'loop',
        tracks: {
          'kiboRig.rotation': [
            { t: 0, v: -6 },
            { t: 0.35, v: -9, ease: 'inOutSine' },
            { t: 0.7, v: -5, ease: 'inOutSine' },
            { t: 1.05, v: -9, ease: 'inOutSine' },
            { t: 1.4, v: -6, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 1.0 },
            { t: 0.35, v: 1.05, ease: 'inOutSine' },
            { t: 0.7, v: 0.97, ease: 'inOutSine' },
            { t: 1.05, v: 1.05, ease: 'inOutSine' },
            { t: 1.4, v: 1.0, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 1.0 },
            { t: 0.35, v: 0.96, ease: 'inOutSine' },
            { t: 0.7, v: 1.03, ease: 'inOutSine' },
            { t: 1.05, v: 0.96, ease: 'inOutSine' },
            { t: 1.4, v: 1.0, ease: 'inOutSine' },
          ],
          'armR.rotation': [
            { t: 0, v: -76 },
            { t: 0.24, v: -106, ease: 'inOutSine' },
            { t: 0.56, v: -62, ease: 'inOutSine' },
            { t: 0.88, v: -106, ease: 'inOutSine' },
            { t: 1.18, v: -64, ease: 'inOutSine' },
            { t: 1.4, v: -76, ease: 'inOutSine' },
          ],
          'armL.rotation': [
            { t: 0, v: 16 },
            { t: 0.7, v: 26, ease: 'inOutSine' },
            { t: 1.4, v: 16, ease: 'inOutSine' },
          ],
          'earL.rotation': [
            { t: 0, v: 5 },
            { t: 0.7, v: 11, ease: 'inOutSine' },
            { t: 1.4, v: 5, ease: 'inOutSine' },
          ],
          'earR.rotation': [
            { t: 0, v: -12 },
            { t: 0.35, v: -18, ease: 'inOutSine' },
            { t: 1.05, v: -8, ease: 'inOutSine' },
            { t: 1.4, v: -12, ease: 'inOutSine' },
          ],
          'browL.y': -4,
          'browR.y': -5,
          'blushL.opacity': 0.92,
          'blushR.opacity': 0.92,
          'mouthPath.d': MOUTH.wave,
          'waveSparkle.opacity': 1,
          'waveSparkle.scale': [
            { t: 0, v: 0.82 },
            { t: 0.35, v: 1.18, ease: 'inOutSine' },
            { t: 0.7, v: 0.78, ease: 'inOutSine' },
            { t: 1.05, v: 1.18, ease: 'inOutSine' },
            { t: 1.4, v: 0.82, ease: 'inOutSine' },
          ],
          'waveSparkle.rotation': [
            { t: 0, v: -10 },
            { t: 0.7, v: 14, ease: 'inOutSine' },
            { t: 1.4, v: -10, ease: 'inOutSine' },
          ],
        },
        osc: {
          'tailGroup.rotation': { wave: 'sine', amp: 15, freq: 2.1, phase: 0 },
        },
      },

      // Mood 2: Think (loading — looks up-right, curious tilt, tapping paw, thought bubble + spinner)
      think: {
        duration: 2.0,
        loop: 'loop',
        tracks: {
          'kiboRig.rotation': [
            { t: 0, v: 5 },
            { t: 1.0, v: 7.5, ease: 'inOutSine' },
            { t: 2.0, v: 5, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 0.97 },
            { t: 1.0, v: 0.99, ease: 'inOutSine' },
            { t: 2.0, v: 0.97, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 1.03 },
            { t: 1.0, v: 1.01, ease: 'inOutSine' },
            { t: 2.0, v: 1.03, ease: 'inOutSine' },
          ],
          'earL.rotation': [
            { t: 0, v: -26 },
            { t: 1.0, v: -20, ease: 'inOutSine' },
            { t: 2.0, v: -26, ease: 'inOutSine' },
          ],
          'earR.rotation': [
            { t: 0, v: -6 },
            { t: 1.0, v: -12, ease: 'inOutSine' },
            { t: 2.0, v: -6, ease: 'inOutSine' },
          ],
          'armR.rotation': [
            { t: 0, v: -66 },
            { t: 0.45, v: -78, ease: 'inOutSine' },
            { t: 0.95, v: -62, ease: 'inOutSine' },
            { t: 1.45, v: -78, ease: 'inOutSine' },
            { t: 2.0, v: -66, ease: 'inOutSine' },
          ],
          'armL.rotation': -10,
          'irisL.x': 7.0,
          'irisL.y': -6.4,
          'irisR.x': 7.0,
          'irisR.y': -6.4,
          'lidUpperL.y': -31,
          'lidUpperR.y': -34,
          'browL.y': 2,
          'browL.rotation': 9,
          'browR.y': -6,
          'browR.rotation': -9,
          'mouthPath.d': MOUTH.think,
          'thinkGroup.opacity': 1,
          'thinkGroup.y': [
            { t: 0, v: 0 },
            { t: 1.0, v: -5, ease: 'inOutSine' },
            { t: 2.0, v: 0, ease: 'inOutSine' },
          ],
          'thinkDot1.scale': [
            { t: 0, v: 0.85 },
            { t: 0.35, v: 1.2, ease: 'inOutSine' },
            { t: 0.8, v: 0.85, ease: 'inOutSine' },
            { t: 2.0, v: 0.85 },
          ],
          'thinkDot2.scale': [
            { t: 0, v: 0.88 },
            { t: 0.3, v: 0.88 },
            { t: 0.65, v: 1.18, ease: 'inOutSine' },
            { t: 1.1, v: 0.88, ease: 'inOutSine' },
            { t: 2.0, v: 0.88 },
          ],
          'thinkSpinner.stroke.trimOffset': [
            { t: 0, v: 0 },
            { t: 1.0, v: 1, ease: 'linear' },
            { t: 2.0, v: 2, ease: 'linear' },
          ],
        },
        osc: {
          'tailGroup.rotation': { wave: 'sine', amp: 4, freq: 0.45, phase: 0.2 },
        },
      },

      // Mood 3: Cheer (success — full squash & stretch jump, happy crescent eyes, confetti burst)
      cheer: {
        duration: 1.4,
        loop: 'loop',
        tracks: {
          'kiboRig.y': [
            { t: 0, v: 0 },
            { t: 0.16, v: 2, ease: 'inQuad' },
            { t: 0.48, v: -44, ease: 'outQuad' },
            { t: 0.82, v: 0, ease: 'inQuad' },
            { t: 1.08, v: -12, ease: 'outSine' },
            { t: 1.4, v: 0, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 0.94 },
            { t: 0.16, v: 0.82, ease: 'inQuad' },
            { t: 0.32, v: 1.15, ease: 'outQuad' },
            { t: 0.54, v: 1.04, ease: 'inOutSine' },
            { t: 0.82, v: 0.83, ease: 'inQuad' },
            { t: 1.08, v: 1.07, ease: 'outBack' },
            { t: 1.4, v: 0.94, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 1.06 },
            { t: 0.16, v: 1.21, ease: 'inQuad' },
            { t: 0.32, v: 0.88, ease: 'outQuad' },
            { t: 0.54, v: 0.96, ease: 'inOutSine' },
            { t: 0.82, v: 1.2, ease: 'inQuad' },
            { t: 1.08, v: 0.94, ease: 'outBack' },
            { t: 1.4, v: 1.06, ease: 'inOutSine' },
          ],
          'groundShadow.scaleX': [
            { t: 0, v: 1.04 },
            { t: 0.16, v: 1.16, ease: 'inQuad' },
            { t: 0.48, v: 0.58, ease: 'outQuad' },
            { t: 0.82, v: 1.18, ease: 'inQuad' },
            { t: 1.08, v: 0.86, ease: 'outSine' },
            { t: 1.4, v: 1.04, ease: 'inOutSine' },
          ],
          'groundShadow.opacity': [
            { t: 0, v: 1 },
            { t: 0.48, v: 0.42, ease: 'outQuad' },
            { t: 0.82, v: 1, ease: 'inQuad' },
            { t: 1.4, v: 1 },
          ],
          'armL.rotation': [
            { t: 0, v: 106 },
            { t: 0.44, v: 132, ease: 'outBack' },
            { t: 0.82, v: 98, ease: 'inOutSine' },
            { t: 1.12, v: 122, ease: 'outSine' },
            { t: 1.4, v: 106, ease: 'inOutSine' },
          ],
          'armR.rotation': [
            { t: 0, v: -106 },
            { t: 0.44, v: -132, ease: 'outBack' },
            { t: 0.82, v: -98, ease: 'inOutSine' },
            { t: 1.12, v: -122, ease: 'outSine' },
            { t: 1.4, v: -106, ease: 'inOutSine' },
          ],
          'earL.rotation': [
            { t: 0, v: 12 },
            { t: 0.48, v: 20, ease: 'outQuad' },
            { t: 0.86, v: 6, ease: 'inOutSine' },
            { t: 1.4, v: 12, ease: 'inOutSine' },
          ],
          'earR.rotation': [
            { t: 0, v: -12 },
            { t: 0.48, v: -20, ease: 'outQuad' },
            { t: 0.86, v: -6, ease: 'inOutSine' },
            { t: 1.4, v: -12, ease: 'inOutSine' },
          ],
          'footL.rotation': [
            { t: 0, v: 0 },
            { t: 0.48, v: -16, ease: 'outQuad' },
            { t: 0.82, v: 0, ease: 'inQuad' },
            { t: 1.4, v: 0 },
          ],
          'footR.rotation': [
            { t: 0, v: 0 },
            { t: 0.48, v: 16, ease: 'outQuad' },
            { t: 0.82, v: 0, ease: 'inQuad' },
            { t: 1.4, v: 0 },
          ],
          'eyesOpen.opacity': 0,
          'eyesHappy.opacity': 1,
          'browL.y': -7,
          'browR.y': -7,
          'blushL.opacity': 1,
          'blushR.opacity': 1,
          'mouthPath.d': MOUTH.cheer,
          'haloGlow.opacity': [
            { t: 0, v: 0.45 },
            { t: 0.48, v: 0.82, ease: 'outSine' },
            { t: 1.4, v: 0.45, ease: 'inOutSine' },
          ],
          'confetti.rate': [
            { t: 0, v: 12 },
            { t: 0.34, v: 32, ease: 'outQuad' },
            { t: 0.72, v: 12, ease: 'inOutSine' },
            { t: 1.4, v: 12 },
          ],
        },
        osc: {
          'tailGroup.rotation': { wave: 'sine', amp: 18, freq: 2.6, phase: 0.2 },
        },
      },

      // Mood 4: Sulk (offline / error — drooped ears, heavy sigh, rain cloud + drops)
      sulk: {
        duration: 2.8,
        loop: 'loop',
        tracks: {
          'kiboRig.y': [
            { t: 0, v: 5 },
            { t: 1.2, v: 8, ease: 'inOutSine' },
            { t: 2.8, v: 5, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 0.91 },
            { t: 1.2, v: 0.87, ease: 'inOutSine' },
            { t: 2.8, v: 0.91, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 1.09 },
            { t: 1.2, v: 1.13, ease: 'inOutSine' },
            { t: 2.8, v: 1.09, ease: 'inOutSine' },
          ],
          'groundShadow.scaleX': 1.15,
          'earL.rotation': [
            { t: 0, v: -64 },
            { t: 1.2, v: -70, ease: 'inOutSine' },
            { t: 2.8, v: -64, ease: 'inOutSine' },
          ],
          'earR.rotation': [
            { t: 0, v: 64 },
            { t: 1.2, v: 70, ease: 'inOutSine' },
            { t: 2.8, v: 64, ease: 'inOutSine' },
          ],
          'armL.rotation': -14,
          'armR.rotation': 14,
          'tailGroup.rotation': 24,
          'irisL.y': 4.8,
          'irisR.y': 4.8,
          'lidUpperL.y': -26,
          'lidUpperR.y': -26,
          'browL.y': 4,
          'browL.rotation': -18,
          'browR.y': 4,
          'browR.rotation': 18,
          'blushL.opacity': 0.2,
          'blushR.opacity': 0.2,
          'mouthPath.d': MOUTH.sulk,
          'sulkCloud.opacity': 1,
          'sulkCloud.y': [
            { t: 0, v: 0 },
            { t: 1.4, v: 4, ease: 'inOutSine' },
            { t: 2.8, v: 0, ease: 'inOutSine' },
          ],
          'rain.rate': 9,
        },
      },

      // Mood 5: Sleep (cozy curled rest, deep slow breath, closed u u eyes, floating Zs)
      sleep: {
        duration: 3.6,
        loop: 'loop',
        tracks: {
          'kiboRig.y': 7,
          'kiboRig.rotation': [
            { t: 0, v: -5 },
            { t: 1.8, v: -7.5, ease: 'inOutSine' },
            { t: 3.6, v: -5, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 0.90 },
            { t: 1.6, v: 0.97, ease: 'inOutSine' },
            { t: 3.6, v: 0.90, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 1.11 },
            { t: 1.6, v: 1.04, ease: 'inOutSine' },
            { t: 3.6, v: 1.11, ease: 'inOutSine' },
          ],
          'groundShadow.scaleX': 1.12,
          'earL.rotation': -44,
          'earR.rotation': 44,
          'armL.rotation': -10,
          'armR.rotation': 10,
          'tailGroup.rotation': 14,
          'eyesOpen.opacity': 0,
          'eyesSleep.opacity': 1,
          'browL.y': 5,
          'browR.y': 5,
          'blushL.opacity': 0.72,
          'blushR.opacity': 0.72,
          'mouthPath.d': MOUTH.sleep,
          'zzz.rate': 1.8,
        },
      },

      // Mood 6: Surprise (tall startled hover, bolted ears, huge wide eyes + small irises/pupils, O-mouth, shock rays)
      surprise: {
        duration: 1.2,
        loop: 'loop',
        tracks: {
          'kiboRig.y': [
            { t: 0, v: -14 },
            { t: 0.24, v: -24, ease: 'outBack' },
            { t: 0.65, v: -12, ease: 'inOutSine' },
            { t: 1.2, v: -14, ease: 'inOutSine' },
          ],
          'kiboRig.scaleY': [
            { t: 0, v: 1.12 },
            { t: 0.24, v: 1.18, ease: 'outQuad' },
            { t: 0.65, v: 1.10, ease: 'inOutSine' },
            { t: 1.2, v: 1.12, ease: 'inOutSine' },
          ],
          'kiboRig.scaleX': [
            { t: 0, v: 0.90 },
            { t: 0.24, v: 0.86, ease: 'outQuad' },
            { t: 0.65, v: 0.92, ease: 'inOutSine' },
            { t: 1.2, v: 0.90, ease: 'inOutSine' },
          ],
          'groundShadow.scaleX': 0.74,
          'groundShadow.opacity': 0.62,
          'earL.rotation': [
            { t: 0, v: 16 },
            { t: 0.24, v: 21, ease: 'outQuad' },
            { t: 0.65, v: 14, ease: 'inOutSine' },
            { t: 1.2, v: 16, ease: 'inOutSine' },
          ],
          'earR.rotation': [
            { t: 0, v: -16 },
            { t: 0.24, v: -21, ease: 'outQuad' },
            { t: 0.65, v: -14, ease: 'inOutSine' },
            { t: 1.2, v: -16, ease: 'inOutSine' },
          ],
          'armL.rotation': [
            { t: 0, v: 54 },
            { t: 0.24, v: 66, ease: 'outQuad' },
            { t: 0.65, v: 50, ease: 'inOutSine' },
            { t: 1.2, v: 54, ease: 'inOutSine' },
          ],
          'armR.rotation': [
            { t: 0, v: -54 },
            { t: 0.24, v: -66, ease: 'outQuad' },
            { t: 0.65, v: -50, ease: 'inOutSine' },
            { t: 1.2, v: -54, ease: 'inOutSine' },
          ],
          'eyeL.scaleX': 1.12,
          'eyeL.scaleY': 1.15,
          'eyeR.scaleX': 1.12,
          'eyeR.scaleY': 1.15,
          'irisBaseL.scaleX': 0.78,
          'irisBaseL.scaleY': 0.78,
          'irisBaseR.scaleX': 0.78,
          'irisBaseR.scaleY': 0.78,
          'pupilL.scaleX': 0.62,
          'pupilL.scaleY': 0.62,
          'pupilR.scaleX': 0.62,
          'pupilR.scaleY': 0.62,
          'browL.y': -11,
          'browR.y': -11,
          'mouthPath.d': MOUTH.surprise,
          'haloGlow.opacity': 0.42,
          'surpriseMarks.opacity': 1,
          'surpriseMarks.scale': [
            { t: 0, v: 0.96 },
            { t: 0.24, v: 1.12, ease: 'outBack' },
            { t: 0.65, v: 0.94, ease: 'inOutSine' },
            { t: 1.2, v: 0.96, ease: 'inOutSine' },
          ],
        },
      },

      // Layer 3: Random blink (crisp smooth close, brief hold, soft reopen)
      blink: {
        duration: 0.24,
        loop: 'once',
        tracks: {
          'lidUpperL.y': [
            { t: 0, v: -48 },
            { t: 0.085, v: -2, ease: 'inOutSine' },
            { t: 0.125, v: -2 },
            { t: 0.24, v: -48, ease: 'outSine' },
          ],
          'lidUpperR.y': [
            { t: 0, v: -48 },
            { t: 0.085, v: -2, ease: 'inOutSine' },
            { t: 0.125, v: -2 },
            { t: 0.24, v: -48, ease: 'outSine' },
          ],
          'lidLowerL.y': [
            { t: 0, v: 30 },
            { t: 0.105, v: 20, ease: 'inOutSine' },
            { t: 0.24, v: 30, ease: 'outSine' },
          ],
          'lidLowerR.y': [
            { t: 0, v: 30 },
            { t: 0.105, v: 20, ease: 'inOutSine' },
            { t: 0.24, v: 30, ease: 'outSine' },
          ],
        },
      },

      // Layer 4 (override on pokeRig): Click / poke reaction — juicy multiplicative squash-hop + star burst
      pokePop: {
        duration: 0.64,
        loop: 'once',
        tracks: {
          'pokeRig.scaleY': [
            { t: 0, v: 1 },
            { t: 0.09, v: 0.85, ease: 'inQuad' },
            { t: 0.24, v: 1.13, ease: 'outBack' },
            { t: 0.44, v: 0.96, ease: 'inOutSine' },
            { t: 0.64, v: 1, ease: 'outSine' },
          ],
          'pokeRig.scaleX': [
            { t: 0, v: 1 },
            { t: 0.09, v: 1.17, ease: 'inQuad' },
            { t: 0.24, v: 0.89, ease: 'outBack' },
            { t: 0.44, v: 1.04, ease: 'inOutSine' },
            { t: 0.64, v: 1, ease: 'outSine' },
          ],
          'pokeRig.y': [
            { t: 0, v: 0 },
            { t: 0.09, v: 3, ease: 'inQuad' },
            { t: 0.26, v: -22, ease: 'outQuad' },
            { t: 0.46, v: 0, ease: 'inQuad' },
            { t: 0.55, v: -4, ease: 'outSine' },
            { t: 0.64, v: 0, ease: 'inOutSine' },
          ],
          'pokeRig.rotation': [
            { t: 0, v: 0 },
            { t: 0.14, v: -7, ease: 'inOutSine' },
            { t: 0.34, v: 6, ease: 'inOutSine' },
            { t: 0.50, v: -2, ease: 'inOutSine' },
            { t: 0.64, v: 0, ease: 'outSine' },
          ],
          'pokeStars.rate': [
            { t: 0, v: 0 },
            { t: 0.06, v: 42, ease: 'linear' },
            { t: 0.18, v: 42, ease: 'linear' },
            { t: 0.26, v: 0, ease: 'linear' },
            { t: 0.64, v: 0 },
          ],
        },
      },
    },

    machine: {
      inputs: {
        mood: {
          type: 'number',
          default: 0,
          min: 0,
          max: 6,
          note: '0=idle, 1=wave, 2=think, 3=cheer, 4=sulk, 5=sleep, 6=surprise',
        },
        followPointer: {
          type: 'bool',
          default: true,
          note: 'When true, eyes, face, body, and ears track the pointer with soft spring lag',
        },
        lookX: {
          type: 'number',
          default: 0,
          min: -1,
          max: 1,
          note: 'Manual horizontal gaze (-1..1) used when followPointer is false or pointer is absent',
        },
        lookY: {
          type: 'number',
          default: 0,
          min: -1,
          max: 1,
          note: 'Manual vertical gaze (-1..1) used when followPointer is false or pointer is absent',
        },
        poke: {
          type: 'trigger',
          note: 'Play a joyful squish-hop reaction and sparkle burst (also fired by clicking the mascot)',
        },
      },
      layers: [
        {
          name: 'ambient',
          mode: 'override',
          initial: 'alive',
          states: {
            alive: { clip: 'ambient' },
          },
          transitions: [],
        },
        {
          name: 'mood',
          mode: 'override',
          initial: 'idle',
          states: {
            idle: { onEnter: [{ emit: 'mood', data: 'idle' }] },
            wave: { clip: 'wave', onEnter: [{ emit: 'mood', data: 'wave' }] },
            think: { clip: 'think', onEnter: [{ emit: 'mood', data: 'think' }] },
            cheer: { clip: 'cheer', onEnter: [{ emit: 'mood', data: 'cheer' }] },
            sulk: { clip: 'sulk', onEnter: [{ emit: 'mood', data: 'sulk' }] },
            sleep: { clip: 'sleep', onEnter: [{ emit: 'mood', data: 'sleep' }] },
            surprise: { clip: 'surprise', onEnter: [{ emit: 'mood', data: 'surprise' }] },
          },
          transitions: [
            { from: '*', to: 'idle', when: 'round(mood) == 0', duration: 0.34, ease: 'inOutSine' },
            { from: '*', to: 'wave', when: 'round(mood) == 1', duration: 0.32, ease: 'inOutSine' },
            { from: '*', to: 'think', when: 'round(mood) == 2', duration: 0.34, ease: 'inOutSine' },
            { from: '*', to: 'cheer', when: 'round(mood) == 3', duration: 0.30, ease: 'inOutSine' },
            { from: '*', to: 'sulk', when: 'round(mood) == 4', duration: 0.38, ease: 'inOutSine' },
            { from: '*', to: 'sleep', when: 'round(mood) == 5', duration: 0.46, ease: 'inOutSine' },
            { from: '*', to: 'surprise', when: 'round(mood) == 6', duration: 0.28, ease: 'inOutSine' },
          ],
        },
        {
          name: 'blink',
          mode: 'override',
          initial: 'open',
          states: {
            open: {},
            blink: { clip: 'blink' },
          },
          transitions: [
            {
              from: 'open',
              to: 'blink',
              after: [2.4, 5.2],
              when: '!is("mood", "cheer") && !is("mood", "sleep") && !is("mood", "surprise")',
              duration: 0.055,
            },
            { from: 'blink', to: 'open', onDone: true, duration: 0.055 },
          ],
        },
        {
          name: 'react',
          mode: 'override',
          initial: 'ready',
          states: {
            ready: {},
            poked: { clip: 'pokePop', onEnter: [{ emit: 'poked' }] },
          },
          transitions: [
            { from: 'ready', to: 'poked', when: 'poke', duration: 0.06 },
            { from: 'poked', to: 'ready', onDone: true, duration: 0.14 },
          ],
        },
      ],
      listeners: [
        {
          on: 'click',
          target: 'kiboRig',
          do: [{ fire: 'poke' }],
        },
      ],
    },

    bindings: [
      // 1. Eyes lead (fastest spring, strictly clipped inside sclera)
      {
        target: 'irisL.x',
        expr: 'followPointer && pointer.present ? lookX("eyeL", 7.5, 220) : clamp(lookX, -1, 1) * 7.5',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.06 },
      },
      {
        target: 'irisL.y',
        expr: 'followPointer && pointer.present ? lookY("eyeL", 6.5, 220) : clamp(lookY, -1, 1) * 6.5',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.06 },
      },
      {
        target: 'irisR.x',
        expr: 'followPointer && pointer.present ? lookX("eyeR", 7.5, 220) : clamp(lookX, -1, 1) * 7.5',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.06 },
      },
      {
        target: 'irisR.y',
        expr: 'followPointer && pointer.present ? lookY("eyeR", 6.5, 220) : clamp(lookY, -1, 1) * 6.5',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.06 },
      },

      // 2. 2.5D face parallax shift (trails eyes)
      {
        target: 'faceGroup.x',
        expr: 'followPointer && pointer.present ? lookX("faceGroup", 7.5, 260) : clamp(lookX, -1, 1) * 7.5',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.14 },
      },
      {
        target: 'faceGroup.y',
        expr: 'followPointer && pointer.present ? lookY("faceGroup", 5.0, 260) : clamp(lookY, -1, 1) * 5.0',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.14 },
      },

      // 3. Body leans gently toward gaze (trails face)
      {
        target: 'bodyGroup.rotation',
        expr: '(followPointer && pointer.present ? lookX("bodyGroup", 9, 280) : clamp(lookX, -1, 1) * 9) * 0.65',
        mode: 'add',
        weight: gazeWeight,
        spring: { smooth: 0.24 },
        clamp: [-8, 8],
      },

      // 4. Organic follow-through lag on ears, tuft, and tail
      {
        target: 'earL.rotation',
        expr: 'prop("bodyGroup.rotation")',
        mode: 'add',
        spring: { stiffness: 105, damping: 8 },
        output: 'lag',
        gain: 1.15,
      },
      {
        target: 'earR.rotation',
        expr: 'prop("bodyGroup.rotation")',
        mode: 'add',
        spring: { stiffness: 100, damping: 7.8 },
        output: 'lag',
        gain: 1.15,
      },
      {
        target: 'headTuft.rotation',
        expr: 'prop("bodyGroup.rotation")',
        mode: 'add',
        spring: { stiffness: 82, damping: 6.8 },
        output: 'lag',
        gain: 1.6,
      },
      {
        target: 'tailGroup.rotation',
        expr: 'prop("bodyGroup.rotation")',
        mode: 'add',
        spring: { stiffness: 76, damping: 7 },
        output: 'lag',
        gain: 1.2,
      },
    ],
  };
}
