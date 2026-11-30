import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Helper: convert top-left (x, y, w, h) into center-based Wisp RectNode
function rect(id, x, y, width, height, opts = {}) {
  return { id, type: 'rect', cx: x + width / 2, cy: y + height / 2, width, height, ...opts };
}

// Morph-compatible Mochi mouth paths (mouthShape: M C C C C; mouthInner: M C C Z)
const MOUTH = {
  calm: 'M262 276 C266 283 274 283 278 276 C282 283 290 283 294 276 C290 283 282 283 278 276 C274 283 266 283 262 276',
  calmInner: 'M272 280 C275 278 281 278 284 280 C281 282 275 282 272 280 Z',
  purr: 'M260 274 C266 284 274 284 278 277 C282 284 290 284 296 274 C290 285 282 285 278 278 C274 285 266 285 260 274',
  purrInner: 'M271 280 C275 278 281 278 285 280 C281 283 275 283 271 280 Z',
  open: 'M268 275 C271 271 275 270 278 270 C281 270 285 271 288 275 C288 286 284 290 278 290 C272 290 268 286 268 275',
  openInner: 'M271 283 C274 278 282 278 285 283 C282 288 274 288 271 283 Z',
  yawn: 'M260 274 C264 264 271 262 278 262 C285 262 292 264 296 274 C297 294 289 302 278 302 C267 302 259 294 260 274',
  yawnInner: 'M266 289 C271 280 285 280 290 289 C285 299 271 299 266 289 Z',
};

const doc = {
  wisp: '0.1',
  name: 'mochi',
  description:
    'Interactive flat-graphic twilight scene: Mochi the tuxedo cat lounges on a coral cushion tracking a spring-driven yarn ball cursor with eyes, dilating pupils, independent ears, and a proximity-twitching tail; bats when in reach, pounces on click, purrs on slow head strokes, yawns into sleep when still, and wakes ear-eye-head with whiskers drawing in.',
  artboard: { width: 720, height: 480, background: '#DCE6EE' },

  nodes: [
    // 1. Cozy cool twilight room backdrop
    {
      id: 'room',
      type: 'group',
      children: [
        rect('wall', 0, 0, 720, 344, { fill: '#DCE6EE' }),
        rect('wallTrim', 0, 334, 720, 10, { fill: '#C3D3E0' }),
        rect('floor', 0, 344, 720, 136, { fill: '#3E546A' }),
        { id: 'plank1', type: 'path', d: 'M0 378 L720 378', stroke: { color: '#35485C', width: 2 } },
        { id: 'plank2', type: 'path', d: 'M0 416 L720 416', stroke: { color: '#35485C', width: 2 } },
        { id: 'plank3', type: 'path', d: 'M0 454 L720 454', stroke: { color: '#35485C', width: 2 } },

        // Twilight window (upper-left)
        {
          id: 'windowGroup',
          type: 'group',
          children: [
            rect('winSky', 48, 36, 176, 196, { radius: 6, fill: '#1F3047' }),
            rect('winHorizon', 48, 168, 176, 64, { fill: '#2B4260' }),
            {
              id: 'moon',
              type: 'path',
              d: 'M104 72 C90 74 82 88 86 102 C90 116 106 122 119 116 C106 116 97 106 97 93 C97 83 100 76 104 72 Z',
              fill: '#F8E7A2',
            },
            {
              id: 'star1',
              origin: [158, 78],
              type: 'path',
              d: 'M158 70 L160 76 L166 78 L160 80 L158 86 L156 80 L150 78 L156 76 Z',
              fill: '#F8E7A2',
            },
            {
              id: 'star2',
              origin: [194, 114],
              type: 'path',
              d: 'M194 109 L195.5 112.5 L199 114 L195.5 115.5 L194 119 L192.5 115.5 L189 114 L192.5 112.5 Z',
              fill: '#DCEAF7',
            },
            { id: 'star3', origin: [130, 128], type: 'ellipse', cx: 130, cy: 128, rx: 2.5, ry: 2.5, fill: '#F8E7A2' },
            { id: 'moonBeam', type: 'path', d: 'M48 232 L224 232 L380 426 L124 426 Z', fill: '#EEF6FC', opacity: 0.11 },
            rect('winMullionV', 132, 36, 8, 196, { fill: '#F4F8FB' }),
            rect('winMullionH', 48, 130, 176, 8, { fill: '#F4F8FB' }),
            rect('winFrame', 48, 36, 176, 196, { radius: 6, stroke: { color: '#F4F8FB', width: 9 } }),
            rect('winSill', 36, 228, 200, 14, { radius: 4, fill: '#EEF4F8' }),
            rect('winSillShadow', 42, 242, 188, 5, { fill: '#BACAD7' }),
            {
              id: 'plant',
              origin: [82, 228],
              type: 'group',
              children: [
                { id: 'leaf1', type: 'path', d: 'M82 198 C66 184 54 166 64 152 C74 142 88 158 84 198 Z', fill: '#4D8373' },
                { id: 'leaf2', type: 'path', d: 'M84 198 C96 178 112 162 110 148 C104 138 86 154 82 198 Z', fill: '#659E8C' },
                { id: 'leaf3', type: 'path', d: 'M82 198 C74 172 78 144 86 138 C94 144 92 172 84 198 Z', fill: '#3F7062' },
                { id: 'pot', type: 'path', d: 'M64 198 L100 198 L95 228 L69 228 Z', fill: '#D87A5C' },
                rect('potRim', 61, 194, 42, 8, { radius: 3, fill: '#E58D70' }),
              ],
            },
          ],
        },

        // Framed Scandinavian wall print (upper-right)
        {
          id: 'wallArt',
          type: 'group',
          children: [
            rect('artMat', 526, 52, 132, 112, { radius: 4, fill: '#F4F8FB', stroke: { color: '#2B3B4E', width: 6 } }),
            { id: 'artSun', type: 'ellipse', cx: 612, cy: 90, rx: 18, ry: 18, fill: '#E87362' },
            { id: 'artHill1', type: 'path', d: 'M532 158 L576 102 L618 158 Z', fill: '#3B536D' },
            { id: 'artHill2', type: 'path', d: 'M578 158 L616 116 L652 158 Z', fill: '#64859E' },
          ],
        },

        // Woven oval floor rug
        { id: 'rugOuter', type: 'ellipse', cx: 368, cy: 414, rx: 298, ry: 48, fill: '#B6C9D8' },
        { id: 'rugInner', type: 'ellipse', cx: 368, cy: 414, rx: 266, ry: 38, stroke: { color: '#8FA9BC', width: 3 } },
      ],
    },

    // 2. Mochi's plush coral lounge cushion
    {
      id: 'cushion',
      origin: [250, 384],
      type: 'group',
      children: [
        { id: 'cushionShadow', type: 'ellipse', cx: 252, cy: 418, rx: 144, ry: 21, fill: '#253646', opacity: 0.42 },
        {
          id: 'cushionBase',
          type: 'path',
          d: 'M122 374 C122 344 176 336 250 336 C324 336 378 344 378 374 C382 406 332 420 250 420 C168 420 118 406 122 374 Z',
          fill: '#E36B5C',
        },
        {
          id: 'cushionShade',
          type: 'path',
          d: 'M124 384 C146 404 198 412 250 412 C302 412 354 404 376 384 C374 408 326 420 250 420 C174 420 126 408 124 384 Z',
          fill: '#C55042',
        },
        {
          id: 'cushionPiping',
          type: 'path',
          d: 'M130 368 C154 352 200 347 250 347 C300 347 346 352 370 368',
          stroke: { color: '#F59F90', width: 4, cap: 'round' },
        },
        { id: 'cushionDimple', type: 'ellipse', cx: 250, cy: 382, rx: 10, ry: 5.5, fill: '#B04134' },
        { id: 'cushionButton', type: 'ellipse', cx: 250, cy: 380, rx: 5.5, ry: 3.5, fill: '#F8E7A2' },
      ],
    },

    // Mochi ground shadow (follows leap lightly when pouncing!)
    {
      id: 'mochiShadow',
      origin: [250, 412],
      type: 'ellipse',
      cx: 250,
      cy: 412,
      rx: 84,
      ry: 14,
      fill: '#203040',
      opacity: 0,
    },
    // Normalized 0..1 pounce landing envelope (drives dynamic yarn-aimed pounce bindings)
    {
      id: 'pounceArc',
      type: 'group',
      children: [],
    },

    // 3. Mochi the Cat
    {
      id: 'mochi',
      origin: [250, 368],
      type: 'group',
      children: [
        // 3-segment articulated tail
        {
          id: 'tailBase',
          origin: [152, 344],
          type: 'group',
          children: [
            {
              id: 'tailBaseShape',
              type: 'path',
              d: 'M158 354 C126 352 102 326 102 292 C102 280 120 278 122 290 C124 314 140 332 162 336 Z',
              fill: '#242E40',
            },
            {
              id: 'tailMid',
              origin: [112, 288],
              type: 'group',
              children: [
                {
                  id: 'tailMidShape',
                  type: 'path',
                  d: 'M102 290 C96 262 90 236 102 214 C108 202 126 210 122 222 C114 242 118 264 122 288 Z',
                  fill: '#242E40',
                },
                {
                  id: 'tailTip',
                  origin: [112, 218],
                  type: 'group',
                  children: [
                    {
                      id: 'tailTipDark',
                      type: 'path',
                      d: 'M102 222 C104 202 114 184 132 178 C144 174 150 190 138 198 C126 206 122 214 120 226 Z',
                      fill: '#242E40',
                    },
                    {
                      id: 'tailTipCream',
                      type: 'path',
                      d: 'M116 190 C122 182 132 176 140 180 C148 184 146 196 136 200 C128 203 122 200 116 190 Z',
                      fill: '#F5F7FA',
                    },
                  ],
                },
              ],
            },
          ],
        },

        // Plump lounging cat body
        {
          id: 'body',
          origin: [250, 366],
          type: 'group',
          children: [
            {
              id: 'torsoMain',
              type: 'path',
              d: 'M146 356 C144 304 190 274 256 276 C312 278 344 308 342 356 C340 384 302 392 246 392 C188 392 148 384 146 356 Z',
              fill: '#242E40',
            },
            {
              id: 'torsoHighlight',
              type: 'path',
              d: 'M164 330 C176 298 212 286 254 288 C222 296 192 310 176 338 Z',
              fill: '#37465E',
            },
            { id: 'hindPaw', type: 'ellipse', cx: 176, cy: 374, rx: 24, ry: 14, fill: '#F5F7FA' },
            {
              id: 'chestBib',
              type: 'path',
              d: 'M258 294 C284 294 316 306 324 336 C328 354 316 374 292 378 C268 380 250 364 248 338 C246 314 248 294 258 294 Z',
              fill: '#F5F7FA',
            },
            {
              id: 'pawRest',
              origin: [272, 372],
              type: 'group',
              children: [
                { id: 'pawRestShape', type: 'ellipse', cx: 280, cy: 378, rx: 24, ry: 13, fill: '#F5F7FA' },
                { id: 'pawRestToe1', type: 'path', d: 'M292 372 L292 385', stroke: { color: '#C5D1DD', width: 2, cap: 'round' } },
                { id: 'pawRestToe2', type: 'path', d: 'M283 373 L283 386', stroke: { color: '#C5D1DD', width: 2, cap: 'round' } },
              ],
            },

            // Articulated batting front paw (pawBat > pawBatFore)
            {
              id: 'pawBat',
              origin: [322, 318],
              type: 'group',
              children: [
                {
                  id: 'pawBatUpper',
                  type: 'path',
                  d: 'M316 306 C332 302 350 314 360 334 C366 346 356 360 344 356 C330 352 316 336 310 322 C308 314 310 308 316 306 Z',
                  fill: '#242E40',
                },
                {
                  id: 'pawBatFore',
                  origin: [350, 344],
                  type: 'group',
                  children: [
                    {
                      id: 'pawBatForeDark',
                      type: 'path',
                      d: 'M344 332 C354 328 366 336 376 348 C382 356 374 370 362 368 C348 366 338 356 336 344 C336 338 339 334 344 332 Z',
                      fill: '#242E40',
                    },
                    { id: 'pawBatMitten', type: 'ellipse', cx: 374, cy: 360, rx: 18, ry: 14, fill: '#F5F7FA' },
                    { id: 'pawBeanMain', type: 'ellipse', cx: 377, cy: 361, rx: 6, ry: 4.5, fill: '#F097A3', opacity: 0.72 },
                    { id: 'pawBean1', type: 'ellipse', cx: 386, cy: 356, rx: 2.8, ry: 2.8, fill: '#F097A3', opacity: 0.72 },
                    { id: 'pawBean2', type: 'ellipse', cx: 382, cy: 352, rx: 2.8, ry: 2.8, fill: '#F097A3', opacity: 0.72 },
                    { id: 'pawBean3', type: 'ellipse', cx: 374, cy: 352, rx: 2.6, ry: 2.6, fill: '#F097A3', opacity: 0.72 },
                  ],
                },
              ],
            },

            // Head (child of body, pivot at neck (278, 286))
            {
              id: 'head',
              origin: [278, 286],
              type: 'group',
              children: [
                {
                  id: 'earL',
                  origin: [232, 214],
                  type: 'group',
                  children: [
                    { id: 'earLOuter', type: 'path', d: 'M218 228 L212 164 C212 156 220 154 228 160 L264 202 Z', fill: '#242E40' },
                    { id: 'earLInner', type: 'path', d: 'M222 218 L220 176 L250 204 Z', fill: '#EB94A0' },
                  ],
                },
                {
                  id: 'earR',
                  origin: [324, 214],
                  type: 'group',
                  children: [
                    { id: 'earROuter', type: 'path', d: 'M338 228 L344 164 C344 156 336 154 328 160 L292 202 Z', fill: '#242E40' },
                    { id: 'earRInner', type: 'path', d: 'M334 218 L336 176 L306 204 Z', fill: '#EB94A0' },
                  ],
                },
                {
                  id: 'headShape',
                  type: 'path',
                  d: 'M278 196 C318 196 344 218 344 252 C352 260 350 272 340 276 C332 296 308 308 278 308 C248 308 224 296 216 276 C206 272 204 260 212 252 C212 218 238 196 278 196 Z',
                  fill: '#242E40',
                },
                {
                  id: 'headSheen',
                  type: 'path',
                  d: 'M246 206 C264 198 292 198 310 206 C294 209 262 209 246 206 Z',
                  fill: '#3B4B66',
                },
                {
                  id: 'muzzle',
                  type: 'path',
                  d: 'M278 260 C294 260 318 268 320 286 C314 300 298 308 278 308 C258 308 242 300 236 286 C238 268 262 260 278 260 Z',
                  fill: '#F5F7FA',
                },
                { id: 'blushL', type: 'ellipse', cx: 230, cy: 274, rx: 13, ry: 7.5, fill: '#F29CA3', opacity: 0.35 },
                { id: 'blushR', type: 'ellipse', cx: 326, cy: 274, rx: 13, ry: 7.5, fill: '#F29CA3', opacity: 0.35 },

                // Left Eye (clips cleanly against visible eyeBaseL)
                {
                  id: 'eyeL',
                  origin: [252, 250],
                  type: 'group',
                  clip: 'eyeBaseL',
                  children: [
                    { id: 'eyeBaseL', type: 'ellipse', cx: 252, cy: 250, rx: 20, ry: 19, fill: '#F5C742' },
                    { id: 'eyeRingL', type: 'ellipse', cx: 252, cy: 250, rx: 16, ry: 15, fill: '#FBD764' },
                    {
                      id: 'irisL',
                      origin: [252, 250],
                      type: 'group',
                      children: [
                        { id: 'pupilL', origin: [252, 250], type: 'ellipse', cx: 252, cy: 250, rx: 7.5, ry: 13, fill: '#141923' },
                        { id: 'eyeShineL1', type: 'ellipse', cx: 247, cy: 243, rx: 4.2, ry: 4.2, fill: '#FFFFFF' },
                        { id: 'eyeShineL2', type: 'ellipse', cx: 258, cy: 256, rx: 2, ry: 2, fill: '#FFFFFF', opacity: 0.8 },
                      ],
                    },
                    rect('lidL', 228, 184, 48, 46, { fill: '#242E40' }),
                  ],
                },

                // Right Eye (clips cleanly against visible eyeBaseR)
                {
                  id: 'eyeR',
                  origin: [304, 250],
                  type: 'group',
                  clip: 'eyeBaseR',
                  children: [
                    { id: 'eyeBaseR', type: 'ellipse', cx: 304, cy: 250, rx: 20, ry: 19, fill: '#F5C742' },
                    { id: 'eyeRingR', type: 'ellipse', cx: 304, cy: 250, rx: 16, ry: 15, fill: '#FBD764' },
                    {
                      id: 'irisR',
                      origin: [304, 250],
                      type: 'group',
                      children: [
                        { id: 'pupilR', origin: [304, 250], type: 'ellipse', cx: 304, cy: 250, rx: 7.5, ry: 13, fill: '#141923' },
                        { id: 'eyeShineR1', type: 'ellipse', cx: 299, cy: 243, rx: 4.2, ry: 4.2, fill: '#FFFFFF' },
                        { id: 'eyeShineR2', type: 'ellipse', cx: 310, cy: 256, rx: 2, ry: 2, fill: '#FFFFFF', opacity: 0.8 },
                      ],
                    },
                    rect('lidR', 280, 184, 48, 46, { fill: '#242E40' }),
                  ],
                },

                // Happy curved purring eye arcs
                {
                  id: 'eyesPurr',
                  type: 'group',
                  visible: false,
                  children: [
                    { id: 'purrArcL', type: 'path', d: 'M234 252 C240 240 264 240 270 252', stroke: { color: '#F5C742', width: 4.5, cap: 'round' } },
                    { id: 'purrArcR', type: 'path', d: 'M286 252 C292 240 316 240 322 252', stroke: { color: '#F5C742', width: 4.5, cap: 'round' } },
                  ],
                },
                // Peaceful closed sleeping eye arcs
                {
                  id: 'eyesSleep',
                  type: 'group',
                  visible: false,
                  children: [
                    { id: 'sleepArcL', type: 'path', d: 'M236 252 C244 260 260 260 268 252', stroke: { color: '#9BAFC4', width: 3.5, cap: 'round' } },
                    { id: 'sleepArcR', type: 'path', d: 'M288 252 C296 260 312 260 320 252', stroke: { color: '#9BAFC4', width: 3.5, cap: 'round' } },
                  ],
                },

                // Coral nose
                {
                  id: 'nose',
                  type: 'path',
                  d: 'M272 267 L284 267 L278 274 Z',
                  fill: '#F08088',
                  stroke: { color: '#F08088', width: 2, join: 'round' },
                },

                // Morphable cat mouth
                {
                  id: 'mouth',
                  origin: [278, 278],
                  type: 'group',
                  children: [
                    { id: 'mouthShape', type: 'path', d: MOUTH.calm, fill: '#C84B5B', stroke: { color: '#242E40', width: 2.8, cap: 'round', join: 'round' } },
                    { id: 'mouthInner', type: 'path', d: MOUTH.calmInner, fill: '#F497A3', opacity: 0 },
                  ],
                },

                // 6 Graphic stroked whiskers (stroke.trimEnd animated on sleep & wake!)
                { id: 'whiskerL1', type: 'path', d: 'M234 268 Q208 263 184 264', stroke: { color: '#F5F7FA', width: 2.4, cap: 'round', trimEnd: 1 } },
                { id: 'whiskerL2', type: 'path', d: 'M234 276 Q206 277 180 282', stroke: { color: '#F5F7FA', width: 2.4, cap: 'round', trimEnd: 1 } },
                { id: 'whiskerL3', type: 'path', d: 'M236 284 Q212 290 190 298', stroke: { color: '#F5F7FA', width: 2.2, cap: 'round', trimEnd: 1 } },
                { id: 'whiskerR1', type: 'path', d: 'M322 268 Q348 263 372 264', stroke: { color: '#F5F7FA', width: 2.4, cap: 'round', trimEnd: 1 } },
                { id: 'whiskerR2', type: 'path', d: 'M322 276 Q350 277 376 282', stroke: { color: '#F5F7FA', width: 2.4, cap: 'round', trimEnd: 1 } },
                { id: 'whiskerR3', type: 'path', d: 'M320 284 Q344 290 366 298', stroke: { color: '#F5F7FA', width: 2.2, cap: 'round', trimEnd: 1 } },
              ],
            },
          ],
        },
      ],
    },

    // 4. Scene-space Emitters (bap stars, purr hearts, sleep zzz)
    {
      id: 'bapStars',
      type: 'emitter',
      x: 416,
      y: 288,
      particle: {
        type: 'path',
        d: 'M0 -14 L3.5 -3.5 L14 0 L3.5 3.5 L0 14 L-3.5 3.5 L-14 0 L-3.5 -3.5 Z',
        fill: '#F8E7A2',
      },
      colors: ['#F8E7A2', '#FF6B5B', '#7EE3D8', '#FFFFFF'],
      rate: 0,
      max: 24,
      life: [0.38, 0.62],
      speed: [95, 190],
      angle: [0, 360],
      spawnX: [-16, 16],
      spawnY: [-16, 16],
      gravity: [0, 85],
      drag: 1.5,
      spin: [-180, 180],
      scaleOverLife: [1.2, 0.2],
      opacityOverLife: [1, 0],
      note: 'Graphic sparkle star burst on bat strike and pounce landing',
    },
    {
      id: 'purrHearts',
      type: 'emitter',
      x: 278,
      y: 170,
      particle: {
        type: 'path',
        d: 'M0 10 C-10 2 -16 -5 -13 -12 C-10 -18 -2 -17 0 -10 C2 -17 10 -18 13 -12 C16 -5 10 2 0 10 Z',
        fill: '#FF7B8B',
      },
      colors: ['#FF5C77', '#E36B5C', '#FF93A5'],
      rate: 0,
      max: 18,
      life: [1.2, 1.8],
      speed: [38, 70],
      angle: [232, 308],
      spawnX: [-62, 62],
      spawnY: [-8, 12],
      gravity: [0, -18],
      drag: 0.4,
      spin: [-24, 24],
      scaleOverLife: [0.4, 1.05],
      opacityOverLife: [0.95, 0],
      note: 'Small gentle hearts floating up when Mochi purrs',
    },
    {
      id: 'zzz',
      type: 'emitter',
      x: 326,
      y: 196,
      particle: {
        type: 'path',
        d: 'M-7 -9 L7 -9 L-7 9 L7 9',
        stroke: { color: '#2B3E57', width: 3.8, cap: 'round', join: 'round' },
      },
      colors: ['#2B3E57', '#4D6A8A', '#6D8AA8'],
      rate: 0,
      max: 10,
      life: [1.8, 2.4],
      speed: [26, 40],
      angle: [248, 286],
      spawnX: [-12, 14],
      spawnY: [-6, 6],
      gravity: [0, -8],
      drag: 0.15,
      spin: [-12, 12],
      scaleOverLife: [0.55, 1.25],
      opacityOverLife: [0.9, 0],
      note: 'Floating Zzz particles during sleep',
    },

    // 5. The Yarn Ball (THE CURSOR! Spring-follows pointer.x/y with trailing stroked thread)
    {
      id: 'yarn',
      origin: [520, 300],
      type: 'group',
      children: [
        {
          id: 'yarnThread',
          origin: [520, 300],
          type: 'path',
          d: 'M520 302 C548 318 566 344 596 348 C624 352 642 332 668 342 C684 348 696 364 708 360',
          stroke: { color: '#FF5C5C', width: 4.5, cap: 'round', trimEnd: 0.92 },
        },
        {
          id: 'yarnBall',
          origin: [520, 300],
          type: 'group',
          children: [
            { id: 'yarnShadow', type: 'ellipse', cx: 523, cy: 306, rx: 24, ry: 22, fill: '#1D2B3B', opacity: 0.24 },
            { id: 'yarnCore', type: 'ellipse', cx: 520, cy: 300, rx: 24, ry: 24, fill: '#FF5C5C' },
            { id: 'yarnHi', type: 'path', d: 'M504 290 C508 280 520 278 530 282', stroke: { color: '#FF9888', width: 4, cap: 'round' } },
            { id: 'yarnWrap1', type: 'path', d: 'M498 294 C512 284 532 288 542 302', stroke: { color: '#C63538', width: 2.6, cap: 'round' } },
            { id: 'yarnWrap2', type: 'path', d: 'M500 310 C514 298 530 300 542 312', stroke: { color: '#C63538', width: 2.6, cap: 'round' } },
            { id: 'yarnWrap3', type: 'path', d: 'M508 278 C516 294 516 310 508 322', stroke: { color: '#D44042', width: 2.4, cap: 'round' } },
            { id: 'yarnWrap4', type: 'path', d: 'M526 278 C532 294 530 310 522 322', stroke: { color: '#FF8676', width: 2.2, cap: 'round' } },
          ],
        },
      ],
    },
  ],

  poses: {
    faceCalm: {
      'mouthShape.d': MOUTH.calm,
      'mouthInner.d': MOUTH.calmInner,
      'mouthInner.opacity': 0,
    },
    facePurr: {
      'mouthShape.d': MOUTH.purr,
      'mouthInner.d': MOUTH.purrInner,
      'mouthInner.opacity': 0.5,
    },
    faceOpen: {
      'mouthShape.d': MOUTH.open,
      'mouthInner.d': MOUTH.openInner,
      'mouthInner.opacity': 0.9,
    },
    faceYawn: {
      'mouthShape.d': MOUTH.yawn,
      'mouthInner.d': MOUTH.yawnInner,
      'mouthInner.opacity': 1,
    },
  },

  clips: {
    // 1. Always-on breathing + twilight twinkle + yarn thread ripple
    ambient: {
      duration: 2.8,
      loop: 'loop',
      tracks: {
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 1.2, v: 1.03, ease: 'inOutSine' },
          { t: 2.8, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 1.2, v: 0.986, ease: 'inOutSine' },
          { t: 2.8, v: 1.0, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0.4 },
          { t: 1.35, v: -2.6, ease: 'inOutSine' },
          { t: 2.8, v: 0.4, ease: 'inOutSine' },
        ],
        'star1.opacity': [
          { t: 0.0, v: 0.95 },
          { t: 1.4, v: 0.45, ease: 'inOutSine' },
          { t: 2.8, v: 0.95, ease: 'inOutSine' },
        ],
        'star2.opacity': [
          { t: 0.0, v: 0.5 },
          { t: 1.4, v: 0.95, ease: 'inOutSine' },
          { t: 2.8, v: 0.5, ease: 'inOutSine' },
        ],
        'yarnThread.stroke.trimEnd': [
          { t: 0.0, v: 0.95 },
          { t: 1.4, v: 0.82, ease: 'inOutSine' },
          { t: 2.8, v: 0.95, ease: 'inOutSine' },
        ],
      },
    },

    // 2. Always-on organic tail sway (add layer)
    tailSway: {
      duration: 4.0,
      loop: 'loop',
      osc: {
        'tailBase.rotation': { wave: 'sine', amp: 8, freq: 0.5, phase: 0 },
        'tailMid.rotation': { wave: 'sine', amp: 12, freq: 0.5, phase: 0.22 },
      },
    },

    // 3. Fast natural asymmetric blink (0.216 s: 0.07 s fast close, 0.036 s hold, 0.11 s outCubic reopen)
    blink: {
      duration: 0.216,
      loop: 'once',
      tracks: {
        'lidL.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 46, ease: 'inQuad' },
          { t: 0.106, v: 46, ease: 'linear' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
        'lidR.y': [
          { t: 0.0, v: 0 },
          { t: 0.07, v: 46, ease: 'inQuad' },
          { t: 0.106, v: 46, ease: 'linear' },
          { t: 0.216, v: 0, ease: 'outCubic' },
        ],
      },
    },

    // 4. Mood: WATCH (alert relaxed lounge watching the yarn)
    watch: {
      duration: 2.4,
      loop: 'loop',
      poses: [{ t: 0, pose: 'faceCalm' }],
      tracks: {
        'pawBat.rotation': [
          { t: 0.0, v: 0 },
          { t: 1.2, v: -3.5, ease: 'inOutSine' },
          { t: 2.4, v: 0, ease: 'inOutSine' },
        ],
      },
    },

    // 5. Mood: BAT (0.96 s once: anticipation wind-up -> crisp swipe strike + bapStars burst -> follow-through & settle)
    bat: {
      duration: 0.96,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'faceCalm' },
        { t: 0.16, pose: 'faceOpen', ease: 'outQuad' },
        { t: 0.68, pose: 'faceOpen', ease: 'linear' },
        { t: 0.96, pose: 'faceCalm', ease: 'inOutSine' },
      ],
      tracks: {
        // Anticipation coil back (+24° CW) -> fast strike (-66° CCW up-right!) -> follow-through -> settle
        'pawBat.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: 26, ease: 'inSine' },
          { t: 0.42, v: -66, ease: 'inOutSine' },
          { t: 0.62, v: -44, ease: 'outSine' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        'pawBatFore.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: 42, ease: 'inSine' },
          { t: 0.44, v: -32, ease: 'inOutSine' },
          { t: 0.66, v: 12, ease: 'outSine' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        'body.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: -5.5, ease: 'inSine' },
          { t: 0.42, v: 9.0, ease: 'inOutSine' },
          { t: 0.68, v: 3.0, ease: 'outSine' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        'body.x': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: -8, ease: 'inSine' },
          { t: 0.42, v: 18, ease: 'inOutSine' },
          { t: 0.72, v: 6, ease: 'outSine' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.2, v: 0.92, ease: 'inSine' },
          { t: 0.42, v: 1.08, ease: 'outQuad' },
          { t: 0.96, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.2, v: 1.07, ease: 'inSine' },
          { t: 0.42, v: 0.94, ease: 'outQuad' },
          { t: 0.96, v: 1.0, ease: 'inOutSine' },
        ],
        'earL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: -14, ease: 'inSine' },
          { t: 0.44, v: 10, ease: 'outQuad' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        'earR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: 14, ease: 'inSine' },
          { t: 0.44, v: -10, ease: 'outQuad' },
          { t: 0.96, v: 0, ease: 'inOutSine' },
        ],
        // Bap star burst right on strike impact (rate 34 * life 0.62 = 21 <= max 24!)
        'bapStars.rate': [
          { t: 0.0, v: 0 },
          { t: 0.34, v: 0, ease: 'hold' },
          { t: 0.38, v: 34, ease: 'linear' },
          { t: 0.52, v: 34, ease: 'linear' },
          { t: 0.56, v: 0, ease: 'linear' },
          { t: 0.96, v: 0 },
        ],
      },
    },

    // 6. Mood: POUNCE (1.85 s once: low hunter crouch + butt wiggle -> airborne leap dynamically aimed at wx("yarn")/wy("yarn") -> impact squash + landing stars -> settle back!)
    pounce: {
      duration: 1.85,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'faceCalm' },
        { t: 0.46, pose: 'faceOpen', ease: 'outQuad' },
        { t: 1.28, pose: 'faceOpen', ease: 'linear' },
        { t: 1.65, pose: 'faceCalm', ease: 'inOutSine' },
      ],
      tracks: {
        // Normalized 0..1 landing progress envelope: bindings scale wx("yarn")/wy("yarn") offset by pounceArc.x!
        'pounceArc.x': [
          { t: 0.0, v: 0 },
          { t: 0.46, v: 0, ease: 'linear' },
          { t: 0.96, v: 1, ease: 'inOutSine' },
          { t: 1.2, v: 1, ease: 'linear' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        // Vertical leap arc (crouch +16 -> apex -66 -> landing +18 -> return hop -20 -> cushion 0)
        'mochi.y': [
          { t: 0.0, v: 0 },
          { t: 0.2, v: 14, ease: 'inSine' },
          { t: 0.46, v: 16, ease: 'linear' },
          { t: 0.72, v: -64, ease: 'outQuad' },
          { t: 0.96, v: 18, ease: 'inQuad' },
          { t: 1.2, v: 18, ease: 'linear' },
          { t: 1.52, v: -20, ease: 'outSine' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        'mochiShadow.opacity': [
          { t: 0.0, v: 0 },
          { t: 0.56, v: 0.34, ease: 'outQuad' },
          { t: 0.96, v: 0.45, ease: 'inOutSine' },
          { t: 1.45, v: 0.22, ease: 'inOutSine' },
          { t: 1.85, v: 0, ease: 'inQuad' },
        ],
        'mochiShadow.scaleX': [
          { t: 0.0, v: 0.8 },
          { t: 0.72, v: 0.7, ease: 'inOutSine' },
          { t: 0.96, v: 1.15, ease: 'outQuad' },
          { t: 1.85, v: 0.8, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.2, v: 0.78, ease: 'inQuad' },
          { t: 0.46, v: 0.76, ease: 'linear' },
          { t: 0.72, v: 1.18, ease: 'outQuad' },
          { t: 0.96, v: 0.76, ease: 'inOutSine' },
          { t: 1.18, v: 1.04, ease: 'outSine' },
          { t: 1.52, v: 1.08, ease: 'inOutSine' },
          { t: 1.85, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.2, v: 1.18, ease: 'inQuad' },
          { t: 0.46, v: 1.2, ease: 'linear' },
          { t: 0.72, v: 0.88, ease: 'outQuad' },
          { t: 0.96, v: 1.22, ease: 'inOutSine' },
          { t: 1.18, v: 0.97, ease: 'outSine' },
          { t: 1.85, v: 1.0, ease: 'inOutSine' },
        ],
        'body.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.18, v: -6, ease: 'inSine' },
          { t: 0.28, v: 5, ease: 'inOutSine' },
          { t: 0.37, v: -6, ease: 'inOutSine' },
          { t: 0.46, v: 4, ease: 'inOutSine' },
          { t: 0.72, v: -12, ease: 'outQuad' },
          { t: 0.96, v: 7, ease: 'inOutSine' },
          { t: 1.22, v: 0, ease: 'outSine' },
          { t: 1.85, v: 0 },
        ],
        'pawBat.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: 22, ease: 'inSine' },
          { t: 0.46, v: 24, ease: 'linear' },
          { t: 0.74, v: -62, ease: 'outQuad' },
          { t: 0.98, v: -26, ease: 'inOutSine' },
          { t: 1.5, v: -10, ease: 'inOutSine' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        'pawBatFore.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: 36, ease: 'inSine' },
          { t: 0.46, v: 38, ease: 'linear' },
          { t: 0.74, v: -18, ease: 'outQuad' },
          { t: 1.0, v: 18, ease: 'inOutSine' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        'earL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: -24, ease: 'inOutSine' },
          { t: 0.72, v: -18, ease: 'inOutSine' },
          { t: 1.15, v: 8, ease: 'outSine' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        'earR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.22, v: 24, ease: 'inOutSine' },
          { t: 0.72, v: 18, ease: 'inOutSine' },
          { t: 1.15, v: -8, ease: 'outSine' },
          { t: 1.85, v: 0, ease: 'inOutSine' },
        ],
        'bapStars.rate': [
          { t: 0.0, v: 0 },
          { t: 0.92, v: 0, ease: 'hold' },
          { t: 0.96, v: 26, ease: 'linear' },
          { t: 1.08, v: 26, ease: 'linear' },
          { t: 1.12, v: 0, ease: 'linear' },
          { t: 1.85, v: 0 },
        ],
      },
    },

    // 7. Mood: BORED (1.9 s once -> sleep: half-lidded loss of interest -> big wide cat yawn -> curls down into sleep)
    bored: {
      duration: 1.9,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'faceCalm' },
        { t: 0.36, pose: 'faceCalm', ease: 'linear' },
        { t: 0.72, pose: 'faceYawn', ease: 'inOutSine' },
        { t: 1.24, pose: 'faceYawn', ease: 'linear' },
        { t: 1.62, pose: 'faceCalm', ease: 'inOutSine' },
      ],
      tracks: {
        'lidL.y': [
          { t: 0.0, v: 0 },
          { t: 0.35, v: 22, ease: 'outQuad' },
          { t: 0.75, v: 44, ease: 'inOutSine' },
          { t: 1.9, v: 46, ease: 'inOutSine' },
        ],
        'lidR.y': [
          { t: 0.0, v: 0 },
          { t: 0.35, v: 22, ease: 'outQuad' },
          { t: 0.75, v: 44, ease: 'inOutSine' },
          { t: 1.9, v: 46, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.36, v: 4, ease: 'inSine' },
          { t: 0.85, v: -16, ease: 'inOutSine' },
          { t: 1.25, v: -14, ease: 'linear' },
          { t: 1.9, v: -10, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0 },
          { t: 0.85, v: -7, ease: 'inOutSine' },
          { t: 1.9, v: 18, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 1.0 },
          { t: 0.85, v: 1.07, ease: 'inOutSine' },
          { t: 1.9, v: 0.89, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.0 },
          { t: 0.85, v: 0.96, ease: 'inOutSine' },
          { t: 1.9, v: 1.08, ease: 'inOutSine' },
        ],
        'body.y': [
          { t: 0.0, v: 0 },
          { t: 0.85, v: -3, ease: 'inOutSine' },
          { t: 1.9, v: 9, ease: 'inOutSine' },
        ],
        'earL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.85, v: -20, ease: 'inOutSine' },
          { t: 1.9, v: -26, ease: 'inOutSine' },
        ],
        'earR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.85, v: 20, ease: 'inOutSine' },
          { t: 1.9, v: 26, ease: 'inOutSine' },
        ],
        'whiskerL1.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
        'whiskerL2.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
        'whiskerL3.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
        'whiskerR1.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
        'whiskerR2.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
        'whiskerR3.stroke.trimEnd': [{ t: 0.0, v: 1 }, { t: 1.9, v: 0.65, ease: 'inOutSine' }],
      },
    },

    // 8. Mood: SLEEP (4.0 s seamless loop: curled low, slow deep breathing, closed sleep arcs, floating zzz, relaxed whiskers)
    sleep: {
      duration: 4.0,
      loop: 'loop',
      poses: [{ t: 0, pose: 'faceCalm' }],
      tracks: {
        'eyeL.visible': [{ t: 0.0, v: false }],
        'eyeR.visible': [{ t: 0.0, v: false }],
        'eyesSleep.visible': [{ t: 0.0, v: true }],
        'zzz.rate': [{ t: 0.0, v: 1.6 }],
        'body.scaleY': [
          { t: 0.0, v: 0.89 },
          { t: 1.8, v: 0.95, ease: 'inOutSine' },
          { t: 4.0, v: 0.89, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.08 },
          { t: 1.8, v: 1.05, ease: 'inOutSine' },
          { t: 4.0, v: 1.08, ease: 'inOutSine' },
        ],
        'body.y': [
          { t: 0.0, v: 9 },
          { t: 1.8, v: 6, ease: 'inOutSine' },
          { t: 4.0, v: 9, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 18 },
          { t: 1.95, v: 15, ease: 'inOutSine' },
          { t: 4.0, v: 18, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: -10 },
          { t: 2.0, v: -13, ease: 'inOutSine' },
          { t: 4.0, v: -10, ease: 'inOutSine' },
        ],
        'earL.rotation': [{ t: 0.0, v: -26 }],
        'earR.rotation': [{ t: 0.0, v: 26 }],
        'tailBase.rotation': [{ t: 0.0, v: -24 }],
        'tailMid.rotation': [{ t: 0.0, v: -20 }],
        'pawBat.rotation': [{ t: 0.0, v: 18 }],
        'pawBatFore.rotation': [{ t: 0.0, v: 28 }],
        'whiskerL1.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
        'whiskerL2.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
        'whiskerL3.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
        'whiskerR1.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
        'whiskerR2.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
        'whiskerR3.stroke.trimEnd': [{ t: 0.0, v: 0.65 }],
      },
    },

    // 9. Mood: WAKE (1.25 s once -> watch: EAR FIRST (0..0.32s) -> ONE EYE FIRST (lidR 0.34..0.58, lidL 0.54..0.82) -> THEN HEAD & WHISKERS DRAW IN!)
    wake: {
      duration: 1.25,
      loop: 'once',
      poses: [{ t: 0, pose: 'faceCalm' }],
      tracks: {
        'eyeL.visible': [
          { t: 0.0, v: false },
          { t: 0.3, v: true, ease: 'hold' },
        ],
        'eyeR.visible': [
          { t: 0.0, v: false },
          { t: 0.3, v: true, ease: 'hold' },
        ],
        'eyesSleep.visible': [
          { t: 0.0, v: true },
          { t: 0.3, v: false, ease: 'hold' },
        ],
        // Stage 1: Right ear perks up FIRST while still asleep!
        'earR.rotation': [
          { t: 0.0, v: 26 },
          { t: 0.24, v: -8, ease: 'outBack' },
          { t: 0.42, v: 4, ease: 'inOutSine' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'earL.rotation': [
          { t: 0.0, v: -26 },
          { t: 0.36, v: -22, ease: 'inOutSine' },
          { t: 0.68, v: 6, ease: 'outBack' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        // Stage 2: Right eye peeks open FIRST (0.30..0.56), left eye opens SECOND (0.54..0.84)!
        'lidR.y': [
          { t: 0.0, v: 46 },
          { t: 0.3, v: 46, ease: 'linear' },
          { t: 0.56, v: 0, ease: 'outQuad' },
          { t: 1.25, v: 0 },
        ],
        'lidL.y': [
          { t: 0.0, v: 46 },
          { t: 0.54, v: 46, ease: 'linear' },
          { t: 0.84, v: 0, ease: 'outQuad' },
          { t: 1.25, v: 0 },
        ],
        // Stage 3: Head lifts & body rises (0.60..1.18) with whiskers drawing cleanly out!
        'head.y': [
          { t: 0.0, v: 18 },
          { t: 0.58, v: 16, ease: 'linear' },
          { t: 1.0, v: -4, ease: 'outQuad' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: -10 },
          { t: 0.58, v: -9, ease: 'linear' },
          { t: 1.02, v: 4, ease: 'outQuad' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'body.scaleY': [
          { t: 0.0, v: 0.89 },
          { t: 0.58, v: 0.9, ease: 'linear' },
          { t: 0.98, v: 1.05, ease: 'outQuad' },
          { t: 1.25, v: 1.0, ease: 'inOutSine' },
        ],
        'body.scaleX': [
          { t: 0.0, v: 1.08 },
          { t: 0.58, v: 1.07, ease: 'linear' },
          { t: 0.98, v: 0.97, ease: 'outQuad' },
          { t: 1.25, v: 1.0, ease: 'inOutSine' },
        ],
        'body.y': [
          { t: 0.0, v: 9 },
          { t: 0.58, v: 8, ease: 'linear' },
          { t: 1.05, v: 0, ease: 'outQuad' },
          { t: 1.25, v: 0 },
        ],
        'tailBase.rotation': [
          { t: 0.0, v: -24 },
          { t: 0.62, v: -20, ease: 'linear' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'tailMid.rotation': [
          { t: 0.0, v: -20 },
          { t: 0.62, v: -16, ease: 'linear' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'pawBat.rotation': [
          { t: 0.0, v: 18 },
          { t: 0.62, v: 14, ease: 'linear' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'pawBatFore.rotation': [
          { t: 0.0, v: 28 },
          { t: 0.62, v: 22, ease: 'linear' },
          { t: 1.25, v: 0, ease: 'inOutSine' },
        ],
        'whiskerL1.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.62, v: 0.65, ease: 'linear' }, { t: 1.15, v: 1, ease: 'outQuad' }],
        'whiskerL2.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.66, v: 0.65, ease: 'linear' }, { t: 1.18, v: 1, ease: 'outQuad' }],
        'whiskerL3.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.7, v: 0.65, ease: 'linear' }, { t: 1.22, v: 1, ease: 'outQuad' }],
        'whiskerR1.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.62, v: 0.65, ease: 'linear' }, { t: 1.15, v: 1, ease: 'outQuad' }],
        'whiskerR2.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.66, v: 0.65, ease: 'linear' }, { t: 1.18, v: 1, ease: 'outQuad' }],
        'whiskerR3.stroke.trimEnd': [{ t: 0.0, v: 0.65 }, { t: 0.7, v: 0.65, ease: 'linear' }, { t: 1.22, v: 1, ease: 'outQuad' }],
      },
    },

    // 10. Mood: PURR (2.6 s once -> watch: happy curved arcs, rosy cheeks, gentle high-freq purr rumble, leaning head, small hearts!)
    purr: {
      duration: 2.6,
      loop: 'once',
      poses: [
        { t: 0.0, pose: 'faceCalm' },
        { t: 0.2, pose: 'facePurr', ease: 'inOutSine' },
        { t: 2.3, pose: 'facePurr', ease: 'linear' },
        { t: 2.6, pose: 'faceCalm', ease: 'inOutSine' },
      ],
      tracks: {
        'eyeL.visible': [{ t: 0.0, v: false }],
        'eyeR.visible': [{ t: 0.0, v: false }],
        'eyesPurr.visible': [{ t: 0.0, v: true }],
        'blushL.opacity': [
          { t: 0.0, v: 0.35 },
          { t: 0.28, v: 0.88, ease: 'outQuad' },
          { t: 2.25, v: 0.88, ease: 'linear' },
          { t: 2.6, v: 0.35, ease: 'inOutSine' },
        ],
        'blushR.opacity': [
          { t: 0.0, v: 0.35 },
          { t: 0.28, v: 0.88, ease: 'outQuad' },
          { t: 2.25, v: 0.88, ease: 'linear' },
          { t: 2.6, v: 0.35, ease: 'inOutSine' },
        ],
        'head.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.14, v: -4, ease: 'inSine' },
          { t: 0.42, v: 13, ease: 'inOutSine' },
          { t: 1.3, v: 9, ease: 'inOutSine' },
          { t: 2.15, v: 12, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'head.y': [
          { t: 0.0, v: 0 },
          { t: 0.35, v: 5, ease: 'inOutSine' },
          { t: 2.2, v: 4, ease: 'inOutSine' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'earL.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.35, v: -14, ease: 'inOutSine' },
          { t: 2.2, v: -14, ease: 'linear' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'earR.rotation': [
          { t: 0.0, v: 0 },
          { t: 0.35, v: 14, ease: 'inOutSine' },
          { t: 2.2, v: 14, ease: 'linear' },
          { t: 2.6, v: 0, ease: 'inOutSine' },
        ],
        'purrHearts.rate': [
          { t: 0.0, v: 0 },
          { t: 0.16, v: 4.8, ease: 'outQuad' },
          { t: 2.1, v: 4.8, ease: 'linear' },
          { t: 2.4, v: 0, ease: 'inQuad' },
          { t: 2.6, v: 0 },
        ],
      },
      osc: {
        // Gentle feline purr vibration!
        'body.scaleY': { wave: 'sine', amp: 0.016, freq: 9.0, phase: 0 },
        'body.scaleX': { wave: 'sine', amp: -0.012, freq: 9.0, phase: 0 },
        'body.y': { wave: 'sine', amp: 1.6, freq: 9.0, phase: 0.25 },
        'pawRest.y': { wave: 'sine', amp: 2.0, freq: 2.2, phase: 0 },
        'pawBat.rotation': { wave: 'sine', amp: 5.0, freq: 2.2, phase: 0.5 },
      },
      oscEnvelope: { in: 0.22, out: 0.28 },
    },
  },

  machine: {
    inputs: {
      // Required public triggers
      pounce: { type: 'trigger', note: 'Trigger Mochi hunter crouch and pounce toward the yarn' },
      yawn: { type: 'trigger', note: 'Trigger Mochi bored yawn into sleep' },
      // Internal helpers for clean state-machine coordination
      _bat: { type: 'trigger', note: 'Internal reach-zone paw bat trigger' },
      _purr: { type: 'trigger', note: 'Internal slow head-stroke purr trigger' },
      _wake: { type: 'trigger', note: 'Internal yarn-movement wake trigger' },
      _overHead: { type: 'bool', default: false, note: 'True while pointer hovers Mochi head' },
      _doubleBlink: { type: 'bool', default: false, note: 'Occasional double-blink flag' },
    },
    layers: [
      {
        name: 'ambient',
        mode: 'override',
        initial: 'on',
        states: { on: { clip: 'ambient' } },
      },
      {
        name: 'tail',
        mode: 'add',
        initial: 'sway',
        states: { sway: { clip: 'tailSway' } },
      },
      {
        name: 'mood',
        mode: 'override',
        initial: 'watch',
        states: {
          watch: { clip: 'watch', onEnter: [{ emit: 'mood', data: 'watch' }] },
          bat: { clip: 'bat', onEnter: [{ emit: 'mood', data: 'bat' }] },
          pounce: { clip: 'pounce', onEnter: [{ emit: 'mood', data: 'pounce' }] },
          bored: { clip: 'bored', onEnter: [{ emit: 'mood', data: 'bored' }] },
          sleep: { clip: 'sleep', onEnter: [{ emit: 'mood', data: 'sleep' }] },
          wake: { clip: 'wake', onEnter: [{ emit: 'mood', data: 'wake' }] },
          purr: { clip: 'purr', onEnter: [{ emit: 'mood', data: 'purr' }] },
        },
        transitions: [
          // Public triggers
          { from: '*', to: 'pounce', when: 'pounce', duration: 0.16, ease: 'inOutSine' },
          { from: '*', to: 'bored', when: 'yawn', duration: 0.24, ease: 'inOutSine' },

          // Interactive triggers
          { from: 'watch', to: 'bat', when: '_bat', duration: 0.12, ease: 'inOutSine' },
          { from: 'watch', to: 'purr', when: '_purr', duration: 0.22, ease: 'inOutSine' },
          { from: 'bored', to: 'purr', when: '_purr', duration: 0.22, ease: 'inOutSine' },
          { from: 'sleep', to: 'wake', when: '_wake', duration: 0.14, ease: 'inOutSine' },
          { from: 'bored', to: 'wake', when: '_wake', duration: 0.18, ease: 'inOutSine' },

          // Stillness -> bored -> sleep
          { from: 'watch', to: 'bored', when: 'pointer.idle > 6.0', after: 6.0, duration: 0.3, ease: 'inOutSine' },
          { from: 'bored', to: 'sleep', onDone: true, duration: 0.22, ease: 'inOutSine' },

          // Once clips return cleanly to watch
          { from: 'bat', to: 'watch', onDone: true, duration: 0.2, ease: 'inOutSine' },
          { from: 'pounce', to: 'watch', onDone: true, duration: 0.24, ease: 'inOutSine' },
          { from: 'wake', to: 'watch', onDone: true, duration: 0.22, ease: 'inOutSine' },
          { from: 'purr', to: 'watch', onDone: true, duration: 0.28, ease: 'inOutSine' },
        ],
      },
      {
        name: 'blink',
        mode: 'override',
        initial: 'open',
        states: {
          open: {},
          blink: {
            clip: 'blink',
            onExit: [{ set: { _doubleBlink: 'rand() < 0.2' } }],
          },
        },
        transitions: [
          {
            from: 'open',
            to: 'blink',
            when: '_doubleBlink && is("mood", "watch") && mix("mood", "watch") > 0.95',
            after: 0.24,
            duration: 0.034,
          },
          {
            from: 'open',
            to: 'blink',
            when: 'is("mood", "watch") && mix("mood", "watch") > 0.95',
            after: [2.6, 5.4],
            duration: 0.034,
          },
          { from: 'blink', to: 'open', onDone: true, duration: 0.034 },
        ],
      },
      // Reach-zone bat detector with clean cooldown so Mochi bats naturally when yarn enters reach
      {
        name: 'reach',
        mode: 'override',
        initial: 'far',
        states: {
          far: {},
          inReach: {},
          batted: { onEnter: [{ fire: '_bat' }] },
        },
        transitions: [
          {
            from: 'far',
            to: 'inReach',
            when: 'pointer.present && !_overHead && is("mood", "watch") && wx("yarn") > 325 && dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")) < 168 && pointer.idle < 1.2',
            duration: 0,
          },
          {
            from: 'inReach',
            to: 'far',
            when: '!pointer.present || _overHead || !is("mood", "watch") || wx("yarn") <= 325 || dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")) >= 180',
            duration: 0,
          },
          {
            from: 'inReach',
            to: 'batted',
            when: 'pointer.present && !_overHead && is("mood", "watch") && wx("yarn") > 325 && dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")) < 168',
            after: 0.14,
            duration: 0,
          },
          { from: 'batted', to: 'far', after: 1.5, duration: 0 },
        ],
      },
      // Slow head-stroke detector -> purr
      {
        name: 'petting',
        mode: 'override',
        initial: 'idle',
        states: {
          idle: {},
          stroking: {},
          purred: { onEnter: [{ fire: '_purr' }] },
        },
        transitions: [
          {
            from: 'idle',
            to: 'stroking',
            when: '_overHead && pointer.present && pointer.speed > 12 && pointer.speed < 520 && pointer.idle < 0.25 && (is("mood", "watch") || is("mood", "bored"))',
            duration: 0,
          },
          {
            from: 'stroking',
            to: 'idle',
            when: '!_overHead || !pointer.present || pointer.speed >= 520 || pointer.idle >= 0.3 || (!is("mood", "watch") && !is("mood", "bored"))',
            duration: 0,
          },
          {
            from: 'stroking',
            to: 'purred',
            when: '_overHead && pointer.present && pointer.speed > 12 && pointer.speed < 520 && pointer.idle < 0.25',
            after: 0.22,
            duration: 0,
          },
          { from: 'purred', to: 'idle', after: 2.2, duration: 0 },
        ],
      },
    ],
    listeners: [
      { on: 'pointerenter', target: 'head', do: [{ set: { _overHead: true } }] },
      { on: 'pointerleave', target: 'head', do: [{ set: { _overHead: false } }] },
      { on: 'pointermove', when: 'is("mood", "sleep") || is("mood", "bored")', do: [{ fire: '_wake' }] },
      { on: 'click', when: '!is("mood", "sleep")', do: [{ fire: 'pounce' }] },
    ],
  },

  bindings: [
    // 1. Yarn ball follows cursor with a lively physical spring + rolls with velocity
    {
      target: 'yarn.x',
      expr: 'pointer.present ? (pointer.x - 520) : 0',
      mode: 'set',
      spring: { stiffness: 175, damping: 16 },
      clamp: [-485, 170],
    },
    {
      target: 'yarn.y',
      expr: 'pointer.present ? (pointer.y - 300) : 0',
      mode: 'set',
      spring: { stiffness: 175, damping: 16 },
      clamp: [-265, 145],
    },
    {
      target: 'yarnBall.rotation',
      expr: 'pointer.present ? pointer.vx * 0.14 : 0',
      mode: 'set',
      spring: { stiffness: 65, damping: 11 },
      clamp: [-140, 140],
    },
    {
      target: 'yarnThread.rotation',
      expr: 'prop("yarn.x")',
      mode: 'add',
      spring: { stiffness: 65, damping: 7 },
      output: 'lag',
      gain: 0.28,
      clamp: [-28, 28],
    },

    // 2. Mochi's eyes aim directly at the yarn ball (suppressed in sleep/purr/bored)
    {
      target: 'irisL.x',
      expr: 'aimX("eyeL", wx("yarn"), wy("yarn"), 7.5, 180)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr") - 0.8 * mix("mood", "bored"), 0, 1)',
      spring: { smooth: 0.05 },
      clamp: [-7.5, 7.5],
    },
    {
      target: 'irisL.y',
      expr: 'aimY("eyeL", wx("yarn"), wy("yarn"), 6.5, 180)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr") - 0.8 * mix("mood", "bored"), 0, 1)',
      spring: { smooth: 0.05 },
      clamp: [-6.5, 6.5],
    },
    {
      target: 'irisR.x',
      expr: 'aimX("eyeR", wx("yarn"), wy("yarn"), 7.5, 180)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr") - 0.8 * mix("mood", "bored"), 0, 1)',
      spring: { smooth: 0.05 },
      clamp: [-7.5, 7.5],
    },
    {
      target: 'irisR.y',
      expr: 'aimY("eyeR", wx("yarn"), wy("yarn"), 6.5, 180)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr") - 0.8 * mix("mood", "bored"), 0, 1)',
      spring: { smooth: 0.05 },
      clamp: [-6.5, 6.5],
    },

    // 3. Pupils dilate wide when the yarn gets close (dist + map)
    {
      target: 'pupilL.scaleX',
      expr: 'map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 95, 340), 95, 340, 1.65, 0.85)',
      mode: 'set',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [0.8, 1.7],
    },
    {
      target: 'pupilL.scaleY',
      expr: 'map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 95, 340), 95, 340, 1.15, 0.95)',
      mode: 'set',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [0.9, 1.2],
    },
    {
      target: 'pupilR.scaleX',
      expr: 'map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 95, 340), 95, 340, 1.65, 0.85)',
      mode: 'set',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [0.8, 1.7],
    },
    {
      target: 'pupilR.scaleY',
      expr: 'map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 95, 340), 95, 340, 1.15, 0.95)',
      mode: 'set',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "purr"), 0, 1)',
      spring: { smooth: 0.14 },
      clamp: [0.9, 1.2],
    },

    // 4. Head tracks yarn with snappy spring (fast yarn fly-by makes head whip with ear lag!)
    {
      target: 'head.rotation',
      expr: 'aimX("head", wx("yarn"), wy("yarn"), 16, 210)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "bored") - 0.85 * mix("mood", "purr") - 0.7 * mix("mood", "wake"), 0, 1)',
      spring: { stiffness: 135, damping: 11.5 },
      clamp: [-18, 18],
    },
    {
      target: 'head.x',
      expr: 'aimX("head", wx("yarn"), wy("yarn"), 9, 210)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "bored") - 0.8 * mix("mood", "purr") - 0.7 * mix("mood", "wake"), 0, 1)',
      spring: { smooth: 0.11 },
      clamp: [-10, 10],
    },
    {
      target: 'head.y',
      expr: 'aimY("head", wx("yarn"), wy("yarn"), 7, 210)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "bored") - 0.8 * mix("mood", "purr") - 0.7 * mix("mood", "wake"), 0, 1)',
      spring: { smooth: 0.11 },
      clamp: [-8, 8],
    },

    // 5. Independent ear swivel toward yarn + crisp follow-through lag behind head!
    {
      target: 'earL.rotation',
      expr: 'aimX("earL", wx("yarn"), wy("yarn"), 14, 230) + aimY("earL", wx("yarn"), wy("yarn"), -6, 230)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "bored") - mix("mood", "purr") - mix("mood", "wake"), 0, 1)',
      spring: { stiffness: 115, damping: 9.5 },
      clamp: [-22, 22],
    },
    {
      target: 'earR.rotation',
      expr: 'aimX("earR", wx("yarn"), wy("yarn"), 14, 230) + aimY("earR", wx("yarn"), wy("yarn"), 6, 230)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - mix("mood", "bored") - mix("mood", "purr") - mix("mood", "wake"), 0, 1)',
      spring: { stiffness: 105, damping: 9.0 },
      clamp: [-22, 22],
    },
    {
      target: 'earL.rotation',
      expr: 'prop("head.rotation")',
      mode: 'add',
      spring: { stiffness: 86, damping: 7.0 },
      output: 'lag',
      gain: 0.78,
      clamp: [-20, 20],
    },
    {
      target: 'earR.rotation',
      expr: 'prop("head.rotation")',
      mode: 'add',
      spring: { stiffness: 82, damping: 6.8 },
      output: 'lag',
      gain: 0.78,
      clamp: [-20, 20],
    },

    // 6. Tail tip twitches faster and wider as yarn gets closer (suppressed in sleep!)
    {
      target: 'tailTip.rotation',
      expr: 'sin(time * map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 100, 360), 100, 360, 16, 4.5)) * map(clamp(dist(wx("head"), wy("head"), wx("yarn"), wy("yarn")), 100, 360), 100, 360, 26, 9)',
      mode: 'add',
      weight: 'clamp(1 - mix("mood", "sleep") - 0.7 * mix("mood", "bored"), 0, 1)',
      spring: { smooth: 0.05 },
      clamp: [-34, 34],
    },
    {
      target: 'pawBatFore.rotation',
      expr: 'prop("pawBat.rotation")',
      mode: 'add',
      spring: { stiffness: 82, damping: 7.2 },
      output: 'lag',
      gain: 0.52,
      clamp: [-26, 26],
    },

    // 7. Dynamic yarn-aimed pounce landing (leaps directly toward wx("yarn")/wy("yarn") instead of a fixed spot!)
    {
      target: 'mochi.x',
      expr: 'clamp(wx("yarn") - 275, -135, 245) * prop("pounceArc.x")',
      mode: 'add',
      spring: { smooth: 0.05 },
      clamp: [-140, 250],
    },
    {
      target: 'mochi.y',
      expr: 'clamp(wy("yarn") - 335, -70, 35) * prop("pounceArc.x")',
      mode: 'add',
      spring: { smooth: 0.05 },
      clamp: [-75, 40],
    },
    {
      target: 'mochiShadow.x',
      expr: 'clamp(wx("yarn") - 275, -135, 245) * prop("pounceArc.x")',
      mode: 'add',
      spring: { smooth: 0.05 },
      clamp: [-140, 250],
    },
    {
      target: 'bapStars.x',
      expr: 'lerp(416, clamp(wx("yarn"), 135, 565), prop("pounceArc.x"))',
      mode: 'set',
      spring: { smooth: 0.08 },
      clamp: [130, 570],
    },
    {
      target: 'bapStars.y',
      expr: 'lerp(288, clamp(wy("yarn") + 28, 220, 405), prop("pounceArc.x"))',
      mode: 'set',
      spring: { smooth: 0.08 },
      clamp: [215, 410],
    },
  ],
};

fs.writeFileSync(path.join(__dirname, 'mochi.wisp.json'), JSON.stringify(doc, null, 2));
console.log('✓ Built full examples/mochi/mochi.wisp.json');
