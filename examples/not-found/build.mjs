import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(__dirname, '../..');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  skyTop: '#080C1A',
  skyMid: '#131B36',
  skyBot: '#1E2A52',
  suit: '#F4F7FC',
  suitShade: '#D7E0F0',
  outline: '#161C2E',
  visor: '#131B2E',
  visorSheen: '#4D68A8',
  coral: '#F45D6E',
  amber: '#F6C244',
  cyan: '#4CE0D2',
  indigo: '#6C7CFF',
  star: '#FFF5D6',
};

function writeJson(rel, obj) {
  fs.writeFileSync(path.join(__dirname, rel), JSON.stringify(obj, null, 2) + '\n');
}

function embedFont(docFile) {
  const docPath = path.join(__dirname, docFile);
  const fontPath = path.join(wispRoot, 'test/fixtures/fonts/WispTestSans-Regular.ttf');
  execFileSync(
    process.execPath,
    [path.join(wispRoot, 'bin/wisp.mjs'), 'font', 'embed', docPath, '--name', 'ui', '--file', fontPath, '--from-doc'],
    { cwd: wispRoot, stdio: 'inherit' },
  );
}

writeJson('not-found.wisp.json', {
  wisp: '0.1',
  name: 'not-found-404',
  description:
    'Interactive 404 Not Found scene (480×340, Wisp 0.2-preview text). A lost little astronaut floats weightlessly in front of giant translucent 404 numerals; eyes, head, and helmet follow the pointer with layered springs and antenna/limb follow-through lag. Host contract — trigger: `tumble` (also fired on clicking the astronaut or artboard) triggers a full 360° zero-gravity somersault with star puffs and emits `tumbled`.',
  artboard: { width: 480, height: 340, background: '$skyTop' },
  palette: PALETTE,
  nodes: [
    // Deep cosmic gradient sky
    {
      id: 'spaceBg',
      type: 'rect',
      cx: 240,
      cy: 170,
      width: 480,
      height: 340,
      fill: {
        type: 'linear',
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 340,
        stops: [
          { offset: 0, color: '$skyTop' },
          { offset: 0.55, color: '$skyMid' },
          { offset: 1, color: '$skyBot' },
        ],
      },
    },
    // Distant ringed planet (far parallax)
    {
      id: 'planet',
      type: 'group',
      origin: [392, 74],
      children: [
        { id: 'planetRingBack', type: 'ellipse', cx: 392, cy: 74, rx: 46, ry: 12, rotation: -18, origin: [392, 74], fill: null, stroke: { color: '$indigo', width: 4 }, opacity: 0.45 },
        { id: 'planetBody', type: 'ellipse', cx: 392, cy: 74, rx: 24, ry: 24, fill: '#2B3A70' },
        { id: 'planetHighlight', type: 'ellipse', cx: 384, cy: 66, rx: 10, ry: 10, fill: '#4559A0', opacity: 0.55 },
      ],
    },
    // Twinkling starfield
    { id: 'star1', type: 'ellipse', origin: [68, 56], cx: 68, cy: 56, rx: 2.5, ry: 2.5, fill: '$star' },
    { id: 'star2', type: 'ellipse', origin: [148, 42], cx: 148, cy: 42, rx: 1.8, ry: 1.8, fill: '$cyan', opacity: 0.8 },
    { id: 'star3', type: 'ellipse', origin: [316, 48], cx: 316, cy: 48, rx: 2.2, ry: 2.2, fill: '$star' },
    { id: 'star4', type: 'ellipse', origin: [436, 174], cx: 436, cy: 174, rx: 2.4, ry: 2.4, fill: '$amber', opacity: 0.85 },
    { id: 'star5', type: 'ellipse', origin: [52, 246], cx: 52, cy: 246, rx: 2.2, ry: 2.2, fill: '$star' },
    { id: 'star6', type: 'ellipse', origin: [414, 286], cx: 414, cy: 286, rx: 2, ry: 2, fill: '$cyan', opacity: 0.75 },
    {
      id: 'bigStar',
      type: 'path',
      origin: [98, 118],
      d: 'M98 110 L100 116 L106 118 L100 120 L98 126 L96 120 L90 118 L96 116 Z',
      fill: '$amber',
    },

    // Giant backdrop "404" typography
    {
      id: 'num404',
      type: 'text',
      text: '404',
      font: 'ui',
      size: 168,
      at: [240, 226],
      align: 'center',
      letterSpacing: 6,
      fill: '#FFFFFF1A',
    },
    {
      id: 'subLabel',
      type: 'text',
      text: 'PAGE DRIFTED AWAY',
      font: 'ui',
      size: 11,
      at: [240, 314],
      align: 'center',
      letterSpacing: 2.2,
      fill: '#9FB0D6',
    },

    // Trailing severed tether line
    {
      id: 'tether',
      type: 'path',
      origin: [188, 198],
      d: 'M188 198 C142 214 134 256 88 266 C60 272 34 254 12 270',
      fill: null,
      stroke: { color: '#7D92C4', width: 3, cap: 'round', dash: [6, 6] },
      opacity: 0.65,
    },

    // Star-puff emitter on tumble
    {
      id: 'tumblePuffs',
      type: 'emitter',
      x: 240,
      y: 170,
      particle: { type: 'path', d: 'M0 -5 L1.6 -1.6 L5 0 L1.6 1.6 L0 5 L-1.6 1.6 L-5 0 L-1.6 -1.6 Z', fill: '$amber' },
      colors: ['$amber', '$cyan', '$coral', '#FFFFFF'],
      rate: 0,
      max: 30,
      life: [0.6, 1.0],
      speed: [55, 130],
      angle: [0, 360],
      gravity: [0, 0],
      drag: 0.94,
      spin: [-200, 200],
      scaleOverLife: [1.1, 0.15],
      opacityOverLife: [1, 0],
    },

    // Little Astronaut Rig (pivots at center of mass [240, 174] for zero-g somersault!)
    {
      id: 'astro',
      type: 'group',
      origin: [240, 174],
      children: [
        // Backpack (behind torso)
        { id: 'pack', type: 'rect', cx: 240, cy: 190, width: 64, height: 54, radius: 14, fill: '$suitShade', stroke: { color: '$outline', width: 2.5 } },

        // Left & right boots/legs (pivot at hips)
        {
          id: 'legL',
          type: 'group',
          origin: [224, 214],
          children: [
            { id: 'legLBody', type: 'rect', cx: 221, cy: 234, width: 18, height: 34, radius: 9, fill: '$suit', stroke: { color: '$outline', width: 2.5 } },
            { id: 'bootL', type: 'rect', cx: 219, cy: 250, width: 22, height: 13, radius: 6, fill: '$coral', stroke: { color: '$outline', width: 2.5 } },
          ],
        },
        {
          id: 'legR',
          type: 'group',
          origin: [256, 214],
          children: [
            { id: 'legRBody', type: 'rect', cx: 259, cy: 234, width: 18, height: 34, radius: 9, fill: '$suit', stroke: { color: '$outline', width: 2.5 } },
            { id: 'bootR', type: 'rect', cx: 261, cy: 250, width: 22, height: 13, radius: 6, fill: '$coral', stroke: { color: '$outline', width: 2.5 } },
          ],
        },

        // Left & right arms (pivot at shoulders)
        {
          id: 'armL',
          type: 'group',
          origin: [208, 176],
          children: [
            { id: 'armLBody', type: 'rect', cx: 192, cy: 184, width: 32, height: 16, radius: 8, rotation: -22, origin: [208, 176], fill: '$suit', stroke: { color: '$outline', width: 2.5 } },
            { id: 'gloveL', type: 'ellipse', cx: 176, cy: 190, rx: 9, ry: 9, fill: '$coral', stroke: { color: '$outline', width: 2.5 } },
          ],
        },
        {
          id: 'armR',
          type: 'group',
          origin: [272, 176],
          children: [
            { id: 'armRBody', type: 'rect', cx: 288, cy: 184, width: 32, height: 16, radius: 8, rotation: 22, origin: [272, 176], fill: '$suit', stroke: { color: '$outline', width: 2.5 } },
            { id: 'gloveR', type: 'ellipse', cx: 304, cy: 190, rx: 9, ry: 9, fill: '$coral', stroke: { color: '$outline', width: 2.5 } },
          ],
        },

        // Puffy torso + chest control panel
        { id: 'torso', type: 'rect', cx: 240, cy: 192, width: 52, height: 52, radius: 18, fill: '$suit', stroke: { color: '$outline', width: 2.5 } },
        { id: 'chestPanel', type: 'rect', cx: 240, cy: 188, width: 28, height: 18, radius: 5, fill: '$suitShade', stroke: { color: '$outline', width: 2 } },
        { id: 'led1', type: 'ellipse', cx: 233, cy: 188, rx: 3, ry: 3, fill: '$cyan' },
        { id: 'led2', type: 'ellipse', cx: 241, cy: 188, rx: 3, ry: 3, fill: '$amber' },
        { id: 'led3', type: 'rect', cx: 249, cy: 188, width: 5, height: 5, radius: 1.5, fill: '$coral' },
        { id: 'belt', type: 'rect', cx: 240, cy: 209, width: 50, height: 7, radius: 3, fill: '$indigo' },

        // Head & Helmet (pivots at neck [240, 158])
        {
          id: 'head',
          type: 'group',
          origin: [240, 158],
          children: [
            // Antenna on top of helmet with lagging swing
            {
              id: 'antenna',
              type: 'group',
              origin: [240, 92],
              children: [
                { id: 'antStem', type: 'path', d: 'M240 94 L240 74', stroke: { color: '$outline', width: 3, cap: 'round' } },
                { id: 'antTip', type: 'ellipse', cx: 240, cy: 70, rx: 6, ry: 6, fill: '$coral', stroke: { color: '$outline', width: 2 } },
              ],
            },
            // Helmet outer shell
            { id: 'helmet', type: 'ellipse', cx: 240, cy: 130, rx: 42, ry: 39, fill: '$suit', stroke: { color: '$outline', width: 2.8 } },
            // Ear pods
            { id: 'earL', type: 'rect', cx: 197, cy: 132, width: 10, height: 22, radius: 5, fill: '$indigo', stroke: { color: '$outline', width: 2.2 } },
            { id: 'earR', type: 'rect', cx: 283, cy: 132, width: 10, height: 22, radius: 5, fill: '$indigo', stroke: { color: '$outline', width: 2.2 } },
            // Dark reflective visor (also clip shape for eyes!)
            { id: 'visorClip', type: 'rect', cx: 240, cy: 132, width: 64, height: 46, radius: 22, fill: '$visor', stroke: { color: '$outline', width: 2.4 } },
            // Eyes group clipped to visor
            {
              id: 'eyesWrap',
              type: 'group',
              origin: [240, 132],
              clip: 'visorClip',
              children: [
                // Left eye
                {
                  id: 'eyeL',
                  type: 'group',
                  origin: [226, 133],
                  children: [
                    { id: 'eyeWhiteL', type: 'ellipse', cx: 226, cy: 133, rx: 9.5, ry: 10.5, fill: '#FFFFFF' },
                    {
                      id: 'pupilL',
                      type: 'group',
                      origin: [226, 133],
                      clip: 'eyeWhiteL',
                      children: [
                        { id: 'irisL', type: 'ellipse', cx: 226, cy: 133, rx: 5.5, ry: 6, fill: '$outline' },
                        { id: 'glintL', type: 'ellipse', cx: 224, cy: 130, rx: 2, ry: 2, fill: '#FFFFFF' },
                      ],
                    },
                  ],
                },
                // Right eye
                {
                  id: 'eyeR',
                  type: 'group',
                  origin: [254, 133],
                  children: [
                    { id: 'eyeWhiteR', type: 'ellipse', cx: 254, cy: 133, rx: 9.5, ry: 10.5, fill: '#FFFFFF' },
                    {
                      id: 'pupilR',
                      type: 'group',
                      origin: [254, 133],
                      clip: 'eyeWhiteR',
                      children: [
                        { id: 'irisR', type: 'ellipse', cx: 254, cy: 133, rx: 5.5, ry: 6, fill: '$outline' },
                        { id: 'glintR', type: 'ellipse', cx: 252, cy: 130, rx: 2, ry: 2, fill: '#FFFFFF' },
                      ],
                    },
                  ],
                },
                // Visor top glass reflection
                { id: 'visorHighlight', type: 'path', d: 'M216 116 C224 111 236 111 246 114', fill: null, stroke: { color: '#FFFFFF40', width: 3.5, cap: 'round' } },
              ],
            },
          ],
        },
      ],
    },
  ],
  clips: {
    zeroGFloat: {
      duration: 4.0,
      loop: 'loop',
      tracks: {
        'astro.y': [
          { t: 0, v: 0 },
          { t: 2.0, v: -14, ease: 'inOutSine' },
          { t: 4.0, v: 0, ease: 'inOutSine' },
        ],
        'astro.rotation': [
          { t: 0, v: -6 },
          { t: 2.0, v: 6, ease: 'inOutSine' },
          { t: 4.0, v: -6, ease: 'inOutSine' },
        ],
        'armL.rotation': [
          { t: 0, v: -6 },
          { t: 1.8, v: 12, ease: 'inOutSine' },
          { t: 4.0, v: -6, ease: 'inOutSine' },
        ],
        'armR.rotation': [
          { t: 0, v: 8 },
          { t: 2.2, v: -10, ease: 'inOutSine' },
          { t: 4.0, v: 8, ease: 'inOutSine' },
        ],
        'legL.rotation': [
          { t: 0, v: 5 },
          { t: 2.1, v: -10, ease: 'inOutSine' },
          { t: 4.0, v: 5, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0, v: -8 },
          { t: 1.9, v: 8, ease: 'inOutSine' },
          { t: 4.0, v: -8, ease: 'inOutSine' },
        ],
        'bigStar.scaleX': [
          { t: 0, v: 0.75 },
          { t: 2.0, v: 1.2, ease: 'inOutSine' },
          { t: 4.0, v: 0.75, ease: 'inOutSine' },
        ],
        'bigStar.scaleY': [
          { t: 0, v: 0.75 },
          { t: 2.0, v: 1.2, ease: 'inOutSine' },
          { t: 4.0, v: 0.75, ease: 'inOutSine' },
        ],
        'led1.opacity': [
          { t: 0, v: 1 },
          { t: 1.0, v: 0.3, ease: 'inOutSine' },
          { t: 2.0, v: 1, ease: 'inOutSine' },
          { t: 3.0, v: 0.3, ease: 'inOutSine' },
          { t: 4.0, v: 1, ease: 'inOutSine' },
        ],
        'antTip.opacity': [
          { t: 0, v: 1 },
          { t: 0.6, v: 0.45, ease: 'inOutSine' },
          { t: 1.2, v: 1, ease: 'inOutSine' },
          { t: 4.0, v: 1 },
        ],
      },
    },
    blink: {
      duration: 0.28,
      loop: 'once',
      tracks: {
        'eyeL.scaleY': [
          { t: 0, v: 1 },
          { t: 0.12, v: 0.14, ease: 'inQuad' },
          { t: 0.16, v: 0.14 },
          { t: 0.28, v: 1, ease: 'outSine' },
        ],
        'eyeR.scaleY': [
          { t: 0, v: 1 },
          { t: 0.12, v: 0.14, ease: 'inQuad' },
          { t: 0.16, v: 0.14 },
          { t: 0.28, v: 1, ease: 'outSine' },
        ],
      },
    },
    tumbleSpin: {
      duration: 1.45,
      loop: 'once',
      tracks: {
        // Full 360° spin (shortest-path 0.1.8 crossfade settles back to ~0° smoothly!)
        'astro.rotation': [
          { t: 0, v: 0 },
          { t: 0.22, v: -18, ease: 'inOutSine' },
          { t: 1.15, v: 374, ease: 'inOutCubic' },
          { t: 1.45, v: 360, ease: 'outSine' },
        ],
        'astro.y': [
          { t: 0, v: 0 },
          { t: 0.55, v: -26, ease: 'outSine' },
          { t: 1.45, v: 0, ease: 'inOutSine' },
        ],
        'armL.rotation': [
          { t: 0, v: 0 },
          { t: 0.45, v: 58, ease: 'outQuad' },
          { t: 1.05, v: 46, ease: 'inOutSine' },
          { t: 1.45, v: 0, ease: 'outSine' },
        ],
        'armR.rotation': [
          { t: 0, v: 0 },
          { t: 0.45, v: -58, ease: 'outQuad' },
          { t: 1.05, v: -46, ease: 'inOutSine' },
          { t: 1.45, v: 0, ease: 'outSine' },
        ],
        'legL.rotation': [
          { t: 0, v: 0 },
          { t: 0.5, v: 32, ease: 'outQuad' },
          { t: 1.45, v: 0, ease: 'inOutSine' },
        ],
        'legR.rotation': [
          { t: 0, v: 0 },
          { t: 0.5, v: -32, ease: 'outQuad' },
          { t: 1.45, v: 0, ease: 'inOutSine' },
        ],
        'tumblePuffs.rate': [
          { t: 0, v: 0 },
          { t: 0.2, v: 26, ease: 'hold' },
          { t: 0.7, v: 0, ease: 'hold' },
          { t: 1.45, v: 0 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      tumble: { type: 'trigger', note: 'Triggers a 360° zero-gravity somersault' },
    },
    layers: [
      {
        name: 'float',
        initial: 'drifting',
        states: {
          drifting: { clip: 'zeroGFloat' },
          tumbling: { clip: 'tumbleSpin', onEnter: [{ emit: 'tumbled' }] },
        },
        transitions: [
          { from: 'drifting', to: 'tumbling', when: 'tumble', duration: 0.16 },
          { from: 'tumbling', to: 'drifting', onDone: true, duration: 0.28 },
        ],
      },
      {
        name: 'blink',
        initial: 'open',
        states: {
          open: {},
          blinking: { clip: 'blink' },
        },
        transitions: [
          { from: 'open', to: 'blinking', after: [2.6, 4.8], when: 'is("float", "drifting")', duration: 0.06 },
          { from: 'blinking', to: 'open', onDone: true, duration: 0.06 },
        ],
      },
    ],
    listeners: [
      { on: 'click', do: [{ fire: 'tumble' }] },
    ],
  },
  bindings: [
    // Eyes track pointer fast inside visor
    { target: 'pupilL.x', expr: 'lookX("pupilL", 4.5, 240)', mode: 'add', spring: { smooth: 0.07 } },
    { target: 'pupilL.y', expr: 'lookY("pupilL", 4.5, 240)', mode: 'add', spring: { smooth: 0.07 } },
    { target: 'pupilR.x', expr: 'lookX("pupilR", 4.5, 240)', mode: 'add', spring: { smooth: 0.07 } },
    { target: 'pupilR.y', expr: 'lookY("pupilR", 4.5, 240)', mode: 'add', spring: { smooth: 0.07 } },
    // Head leads body with layered spring lag
    { target: 'head.rotation', expr: 'lookX("head", 11, 280)', mode: 'add', spring: { smooth: 0.18 }, clamp: [-11, 11] },
    { target: 'astro.x', expr: 'lookX("astro", 14, 300)', mode: 'add', spring: { smooth: 0.28 } },
    // Far planet opposite subtle parallax
    { target: 'planet.x', expr: 'lookX("planet", -8, 360)', mode: 'add', spring: { smooth: 0.35 } },
    // Antenna follow-through lag trailing head gaze & motion (avoids 360-deg unwrap impulse from tumbleSpin)
    { target: 'antenna.rotation', expr: 'prop("head.rotation") + prop("astro.x") * 0.4', spring: { stiffness: 100, damping: 8 }, output: 'lag', gain: 1.1, mode: 'add' },
  ],
});

embedFont('not-found.wisp.json');

writeJson('not-found.sim.json', {
  seed: 4,
  fps: 60,
  until: 3.4,
  steps: [
    { at: 0.0, pointer: [80, 90] },
    { at: 0.45, expect: { states: { float: 'drifting' }, values: { 'pupilL.x': { lt: -1.5 }, 'head.rotation': { lt: -1 } } } },
    { at: 0.65, pointer: [400, 120] },
    { at: 1.05, expect: { values: { 'pupilL.x': { gt: 1.5 } } } },
    { at: 1.2, click: [240, 174] },
    { at: 1.9, expect: { states: { float: 'tumbling' }, events: ['tumbled'], drawn: ['tumblePuffs#*'], values: { 'astro.rotation': { gt: 100 } } } },
    { at: 3.2, expect: { states: { float: 'drifting' } } },
  ],
});

console.log('Generated examples/not-found/*');
