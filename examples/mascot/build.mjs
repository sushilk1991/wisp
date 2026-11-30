import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMascotComponent } from './mascot-component.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WISP = path.join(ROOT, 'bin/wisp.mjs');
const FONT_FILE = path.join(ROOT, 'test/fixtures/fonts/WispTestSans-Regular.ttf');

function rect(id, x, y, width, height, opts = {}) {
  return { id, type: 'rect', cx: x + width / 2, cy: y + height / 2, width, height, ...opts };
}

function embedFont(docPath) {
  execFileSync(
    process.execPath,
    [WISP, 'font', 'embed', docPath, '--name', 'ui', '--file', FONT_FILE, '--from-doc'],
    { cwd: ROOT, stdio: 'inherit' },
  );
}

// ---------------------------------------------------------------------------
// 1. examples/mascot/mascot.wisp.json — Hero showcase (480x480)
// ---------------------------------------------------------------------------
function buildHeroDoc() {
  return {
    wisp: '0.1',
    name: 'mascot',
    description:
      'Kibo, a reusable product mascot built as a Wisp component ("mascot") and placed on a 480x480 stage. ' +
      'Host contract: set `mood` (number 0..6: 0=idle, 1=wave, 2=think, 3=cheer, 4=sulk, 5=sleep, 6=surprise) to transition smoothly between any two moods; ' +
      'set `followPointer` (bool, default true) to toggle pointer-following gaze, or set `lookX`/`lookY` (-1..1) for manual gaze; ' +
      'fire `poke` (or click Kibo directly) for a bouncy squish-hop reaction and sparkle burst. ' +
      'Emits `mood` (with mood name) and `poked` (with source "kibo").',
    artboard: { width: 480, height: 480, background: '#FFF7EE' },

    components: {
      mascot: buildMascotComponent(),
    },

    nodes: [
      {
        id: 'stageBackdrop',
        type: 'group',
        children: [
          {
            id: 'stageGlow',
            type: 'ellipse',
            cx: 240,
            cy: 268,
            rx: 210,
            ry: 196,
            fill: {
              type: 'radial',
              cx: 240,
              cy: 260,
              r: 210,
              stops: [
                { offset: 0, color: '#FFEBD6' },
                { offset: 0.62, color: '#FFF4E6' },
                { offset: 1, color: '#FFF7EE' },
              ],
            },
          },
          { id: 'bgDot1', type: 'ellipse', cx: 78, cy: 96, rx: 7, ry: 7, fill: '#FFD5BD', opacity: 0.72 },
          { id: 'bgDot2', type: 'ellipse', cx: 404, cy: 112, rx: 5.5, ry: 5.5, fill: '#FFD98E', opacity: 0.78 },
          { id: 'bgDot3', type: 'ellipse', cx: 92, cy: 386, rx: 4.5, ry: 4.5, fill: '#C9E7DF', opacity: 0.8 },
          { id: 'bgDot4', type: 'ellipse', cx: 392, cy: 368, rx: 6, ry: 6, fill: '#F8C6D0', opacity: 0.72 },
        ],
      },
      {
        id: 'kibo',
        type: 'instance',
        of: 'mascot',
        x: 240,
        y: 286,
        scaleX: 1.24,
        scaleY: 1.24,
        inputs: {
          mood: 'mood',
          followPointer: 'followPointer',
          lookX: 'lookX',
          lookY: 'lookY',
          poke: 'poke',
        },
      },
    ],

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
          note: 'Follow pointer with eyes, face parallax, body lean, and ear lag',
        },
        lookX: {
          type: 'number',
          default: 0,
          min: -1,
          max: 1,
          note: 'Manual horizontal gaze (-1..1) when followPointer is false',
        },
        lookY: {
          type: 'number',
          default: 0,
          min: -1,
          max: 1,
          note: 'Manual vertical gaze (-1..1) when followPointer is false',
        },
        poke: {
          type: 'trigger',
          note: 'Trigger Kibo squish-hop reaction and sparkle burst (also fired on click)',
        },
      },
      layers: [],
    },
  };
}

// ---------------------------------------------------------------------------
// 2. examples/mascot/mascot-everywhere.wisp.json — Four product moments (960x540)
// ---------------------------------------------------------------------------
function buildEverywhereDoc() {
  const cardW = 212;
  const cardH = 400;
  const cardY = 104;
  const gap = 16;
  const startX = 32;

  const cards = [
    {
      key: 'welcome',
      input: 'welcomeMood',
      defaultMood: 1,
      badge: 'WELCOME',
      badgeBg: '#FFE3CC',
      badgeFg: '#B84A24',
      stageBg: '#FFF3E8',
      title: 'Welcome back!',
      sub: 'Your workspace is ready',
      cta: 'Get started',
      ctaBg: '#FF724C',
      ctaFg: '#FFFFFF',
      ctaStroke: null,
      mascotY: 254,
      mascotScale: 0.62,
      kind: 'welcome',
    },
    {
      key: 'loading',
      input: 'loadingMood',
      defaultMood: 2,
      badge: 'SYNCING',
      badgeBg: '#FCEBC2',
      badgeFg: '#8E6212',
      stageBg: '#FFF9EB',
      title: 'Syncing files...',
      sub: 'Checking 14 updates',
      cta: null,
      mascotDx: -10,
      mascotY: 254,
      mascotScale: 0.60,
      kind: 'loading',
    },
    {
      key: 'success',
      input: 'successMood',
      defaultMood: 3,
      badge: 'COMPLETE',
      badgeBg: '#CEF4E2',
      badgeFg: '#16704C',
      stageBg: '#EDFBF4',
      title: 'All shipped!',
      sub: 'Build passed in 12s',
      cta: 'View deploy',
      ctaBg: '#229D6C',
      ctaFg: '#FFFFFF',
      ctaStroke: null,
      mascotY: 260,
      mascotScale: 0.58,
      kind: 'success',
    },
    {
      key: 'offline',
      input: 'offlineMood',
      defaultMood: 4,
      badge: 'OFFLINE',
      badgeBg: '#DCE4F0',
      badgeFg: '#465872',
      stageBg: '#F0F4FA',
      title: 'Connection lost',
      sub: 'Retrying automatically',
      cta: 'Try again',
      ctaBg: '#FFFFFF',
      ctaFg: '#3B4B63',
      ctaStroke: { color: '#CBD5E3', width: 1.5 },
      mascotY: 256,
      mascotScale: 0.57,
      kind: 'offline',
    },
  ];

  const cardNodes = cards.map((c, idx) => {
    const x = startX + idx * (cardW + gap);
    const cx = x + cardW / 2;
    const stageX = x + 12;
    const stageY = cardY + 12;
    const stageW = cardW - 24;
    const stageH = 222;
    const btnY = cardY + 340;
    const btnW = cardW - 36;
    const btnH = 38;
    const btnX = x + 18;

    const footerNodes =
      c.kind === 'loading'
        ? [
            // Animated syncing progress bar inside loading card
            rect('loadingTrack', btnX, btnY + 12, btnW, 12, { radius: 6, fill: '#F3EAE0' }),
            {
              id: 'loadingClip',
              type: 'rect',
              cx: btnX + btnW / 2,
              cy: btnY + 18,
              width: btnW,
              height: 12,
              radius: 6,
              fill: '#F3EAE0',
            },
            {
              id: 'loadingFill',
              type: 'rect',
              cx: btnX + 36,
              cy: btnY + 18,
              width: 72,
              height: 12,
              radius: 6,
              fill: '#FF8A54',
              clip: 'loadingClip',
            },
            rect('loadingBtn', btnX, btnY, btnW, btnH, {
              radius: 12,
              fill: '#FF8A54',
              opacity: 0.01,
              note: 'Click target to cycle loading card mood',
            }),
          ]
        : [
            {
              id: `${c.key}Btn`,
              type: 'group',
              children: [
                rect(`${c.key}BtnBg`, btnX, btnY, btnW, btnH, {
                  radius: 12,
                  fill: c.ctaBg,
                  ...(c.ctaStroke ? { stroke: c.ctaStroke } : {}),
                }),
                {
                  id: `${c.key}BtnLabel`,
                  type: 'text',
                  text: c.cta,
                  font: 'ui',
                  size: 13.5,
                  at: [cx, btnY + 24],
                  align: 'center',
                  fill: c.ctaFg,
                },
              ],
            },
          ];

    return {
      id: `${c.key}Card`,
      type: 'group',
      children: [
        // Card elevation shadow
        rect(`${c.key}Shadow`, x + 2, cardY + 8, cardW, cardH, {
          radius: 22,
          fill: 'rgba(56, 38, 48, 0.08)',
        }),
        // Card surface
        rect(`${c.key}Surface`, x, cardY, cardW, cardH, {
          radius: 22,
          fill: '#FFFFFF',
          stroke: { color: '#EDE2D6', width: 1.5 },
        }),
        // Tinted mascot stage inside card
        rect(`${c.key}Stage`, stageX, stageY, stageW, stageH, {
          radius: 16,
          fill: c.stageBg,
        }),
        // Status pill badge
        rect(`${c.key}BadgeBg`, stageX + 10, stageY + 10, 74, 22, {
          radius: 11,
          fill: c.badgeBg,
        }),
        {
          id: `${c.key}BadgeText`,
          type: 'text',
          text: c.badge,
          font: 'ui',
          size: 9.5,
          letterSpacing: 0.9,
          at: [stageX + 47, stageY + 24.5],
          align: 'center',
          fill: c.badgeFg,
        },
        // Instance of the EXACT SAME mascot component!
        {
          id: `${c.key}Mascot`,
          type: 'instance',
          of: 'mascot',
          x: cx + (c.mascotDx ?? 0),
          y: c.mascotY,
          scaleX: c.mascotScale,
          scaleY: c.mascotScale,
          clip: `${c.key}Stage`,
          inputs: {
            mood: c.input,
            followPointer: 'followPointer',
          },
        },
        // Card title & subtitle
        {
          id: `${c.key}Title`,
          type: 'text',
          text: c.title,
          font: 'ui',
          size: 18,
          at: [cx, cardY + 282],
          align: 'center',
          fill: '#261C2E',
        },
        {
          id: `${c.key}Sub`,
          type: 'text',
          text: c.sub,
          font: 'ui',
          size: 12.5,
          at: [cx, cardY + 306],
          align: 'center',
          fill: '#75687A',
        },
        ...footerNodes,
      ],
    };
  });

  return {
    wisp: '0.1',
    name: 'mascot-everywhere',
    description:
      'Four product moments side by side on a 960x540 artboard, each placing an independent instance of the same reusable "mascot" component: ' +
      'welcome (wave), loading (think), success (cheer), and offline (sulk). ' +
      'Host contract: set `welcomeMood`, `loadingMood`, `successMood`, or `offlineMood` (numbers 0..6) to switch any card\'s mood independently; ' +
      'set `followPointer` (bool, default true) to toggle synchronized cursor gaze across all four instances. ' +
      'Clicking any mascot pokes that instance (emits `poked` with its instance source); clicking a card button cycles that card\'s mood and emits `cardAction`.',
    artboard: { width: 960, height: 540, background: '#FAF4EC' },
    fonts: { ui: { data: '' } },

    components: {
      mascot: buildMascotComponent(),
    },

    nodes: [
      // Header bar
      {
        id: 'header',
        type: 'group',
        children: [
          {
            id: 'titleText',
            type: 'text',
            text: 'Create it once. Use it everywhere.',
            font: 'ui',
            size: 26,
            at: [32, 52],
            align: 'left',
            fill: '#261C2E',
          },
          {
            id: 'subtitleText',
            type: 'text',
            text: 'Four instances of one mascot component: independent moods, live pointer gaze, click to poke.',
            font: 'ui',
            size: 13.5,
            at: [32, 76],
            align: 'left',
            fill: '#7A6B7D',
          },
          rect('pillTagBg', 748, 30, 180, 28, { radius: 14, fill: '#FFE7D6' }),
          {
            id: 'pillTagText',
            type: 'text',
            text: '1 COMPONENT  /  4 INSTANCES',
            font: 'ui',
            size: 9.5,
            letterSpacing: 0.6,
            at: [838, 47.5],
            align: 'center',
            fill: '#B84A24',
          },
        ],
      },
      ...cardNodes,
    ],

    clips: {
      syncBar: {
        duration: 2.0,
        loop: 'loop',
        tracks: {
          'loadingFill.x': [
            { t: 0, v: -44 },
            { t: 1.0, v: 148, ease: 'inOutSine' },
            { t: 2.0, v: -44, ease: 'inOutSine' },
          ],
        },
      },
    },

    machine: {
      inputs: {
        welcomeMood: { type: 'number', default: 1, min: 0, max: 6, note: 'Mood (0..6) for the Welcome card instance' },
        loadingMood: { type: 'number', default: 2, min: 0, max: 6, note: 'Mood (0..6) for the Loading card instance' },
        successMood: { type: 'number', default: 3, min: 0, max: 6, note: 'Mood (0..6) for the Success card instance' },
        offlineMood: { type: 'number', default: 4, min: 0, max: 6, note: 'Mood (0..6) for the Offline card instance' },
        followPointer: { type: 'bool', default: true, note: 'All four instances track the pointer in local space' },
      },
      layers: [
        {
          name: 'chrome',
          mode: 'override',
          initial: 'active',
          states: { active: { clip: 'syncBar' } },
          transitions: [],
        },
      ],
      listeners: [
        {
          on: 'click',
          target: 'welcomeBtn',
          do: [{ set: { welcomeMood: '(round(welcomeMood) + 1) % 7' } }, { emit: 'cardAction', data: 'welcome' }],
        },
        {
          on: 'click',
          target: 'loadingBtn',
          do: [{ set: { loadingMood: '(round(loadingMood) + 1) % 7' } }, { emit: 'cardAction', data: 'loading' }],
        },
        {
          on: 'click',
          target: 'successBtn',
          do: [{ set: { successMood: '(round(successMood) + 1) % 7' } }, { emit: 'cardAction', data: 'success' }],
        },
        {
          on: 'click',
          target: 'offlineBtn',
          do: [{ set: { offlineMood: '(round(offlineMood) + 1) % 7' } }, { emit: 'cardAction', data: 'offline' }],
        },
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// 3. examples/mascot/mascot-onboarding.wisp.json — 3-screen phone onboarding (390x844)
// ---------------------------------------------------------------------------
function buildOnboardingDoc() {
  const W = 390;

  return {
    wisp: '0.1',
    name: 'mascot-onboarding',
    description:
      'Three-screen mobile onboarding (390x844) reusing the same "mascot" component on every screen in a different mood: ' +
      'page 0 welcome (wave), page 1 smart sync (think), page 2 celebration (cheer). ' +
      'Host contract: set `page` (number 0..2) to navigate between screens with spring parallax, or click the bottom CTA button and pagination dots; ' +
      'clicking Kibo on any screen pokes that instance. Emits `advance`, `started`, `mood`, and `poked`.',
    artboard: { width: W, height: 844, background: '#FFF8F1' },
    fonts: { ui: { data: '' } },

    components: {
      mascot: buildMascotComponent(),
    },

    nodes: [
      // Parallax background blobs (0.55x screen width per page)
      {
        id: 'bgStrip',
        type: 'group',
        children: [
          {
            id: 'blob0',
            type: 'ellipse',
            cx: 90,
            cy: 140,
            rx: 190,
            ry: 170,
            fill: {
              type: 'radial',
              cx: 90,
              cy: 140,
              r: 190,
              stops: [
                { offset: 0, color: 'rgba(255, 209, 173, 0.55)' },
                { offset: 1, color: 'rgba(255, 209, 173, 0)' },
              ],
            },
          },
          {
            id: 'blob1',
            type: 'ellipse',
            cx: 360,
            cy: 340,
            rx: 200,
            ry: 190,
            fill: {
              type: 'radial',
              cx: 360,
              cy: 340,
              r: 200,
              stops: [
                { offset: 0, color: 'rgba(255, 231, 168, 0.52)' },
                { offset: 1, color: 'rgba(255, 231, 168, 0)' },
              ],
            },
          },
          {
            id: 'blob2',
            type: 'ellipse',
            cx: 650,
            cy: 190,
            rx: 210,
            ry: 190,
            fill: {
              type: 'radial',
              cx: 650,
              cy: 190,
              r: 210,
              stops: [
                { offset: 0, color: 'rgba(182, 240, 214, 0.56)' },
                { offset: 1, color: 'rgba(182, 240, 214, 0)' },
              ],
            },
          },
        ],
      },

      // Main horizontal 3-screen strip (1.0x screen width per page)
      {
        id: 'screenStrip',
        type: 'group',
        children: [
          // Screen 0: Welcome (waving Kibo)
          {
            id: 'screen0',
            type: 'group',
            x: 0,
            children: [
              rect('s0Pill', 32, 92, 108, 26, { radius: 13, fill: '#FFE4CE' }),
              { id: 's0Eyebrow', type: 'text', text: 'MEET KIBO', font: 'ui', size: 10.5, letterSpacing: 1.1, at: [86, 109], align: 'center', fill: '#B84A24' },
              { id: 's0Head1', type: 'text', text: 'A friendly guide', font: 'ui', size: 34, at: [32, 168], align: 'left', fill: '#261C2E' },
              { id: 's0Head2', type: 'text', text: 'for every step.', font: 'ui', size: 34, at: [32, 208], align: 'left', fill: '#261C2E' },
              { id: 's0Sub', type: 'text', text: 'One character that adapts to every moment.', font: 'ui', size: 15, at: [32, 244], align: 'left', fill: '#75687A' },
              {
                id: 's0Medallion',
                type: 'ellipse',
                cx: 195,
                cy: 472,
                rx: 132,
                ry: 132,
                fill: '#FFFFFF',
                stroke: { color: '#F3E6D8', width: 2 },
              },
              {
                id: 'obWelcome',
                type: 'instance',
                of: 'mascot',
                x: 195,
                y: 486,
                scaleX: 0.96,
                scaleY: 0.96,
                inputs: { mood: 1, followPointer: true },
              },
            ],
          },

          // Screen 1: Smart Sync (thinking Kibo + mini task cards)
          {
            id: 'screen1',
            type: 'group',
            x: W,
            children: [
              rect('s1Pill', 32, 92, 122, 26, { radius: 13, fill: '#FCEBC2' }),
              { id: 's1Eyebrow', type: 'text', text: 'STAY IN FLOW', font: 'ui', size: 10.5, letterSpacing: 1.1, at: [93, 109], align: 'center', fill: '#8E6212' },
              { id: 's1Head1', type: 'text', text: 'Smart check-ins,', font: 'ui', size: 34, at: [32, 168], align: 'left', fill: '#261C2E' },
              { id: 's1Head2', type: 'text', text: 'zero clutter.', font: 'ui', size: 34, at: [32, 208], align: 'left', fill: '#261C2E' },
              { id: 's1Sub', type: 'text', text: 'Watch progress sync calmly in real time.', font: 'ui', size: 15, at: [32, 244], align: 'left', fill: '#75687A' },
              {
                id: 's1Medallion',
                type: 'ellipse',
                cx: 195,
                cy: 422,
                rx: 112,
                ry: 112,
                fill: '#FFFFFF',
                stroke: { color: '#F3E8D0', width: 2 },
              },
              {
                id: 'obThink',
                type: 'instance',
                of: 'mascot',
                x: 184,
                y: 438,
                scaleX: 0.78,
                scaleY: 0.78,
                inputs: { mood: 2, followPointer: true },
              },
              // Two clean task preview cards under Kibo
              rect('taskCard1', 36, 560, 318, 52, { radius: 14, fill: '#FFFFFF', stroke: { color: '#EFE5DA', width: 1.5 } }),
              { id: 'taskDot1', type: 'ellipse', cx: 64, cy: 586, rx: 10, ry: 10, fill: '#D5F5E6' },
              { id: 'taskCheck1', type: 'path', d: 'M 59 586 L 63 590 L 70 582', stroke: { color: '#1F9D6B', width: 2.5, cap: 'round', join: 'round' } },
              { id: 'taskText1', type: 'text', text: 'Morning focus session', font: 'ui', size: 14.5, at: [86, 591], align: 'left', fill: '#261C2E' },
              rect('taskCard2', 36, 624, 318, 52, { radius: 14, fill: '#FFFFFF', stroke: { color: '#EFE5DA', width: 1.5 } }),
              { id: 'taskDot2', type: 'ellipse', cx: 64, cy: 650, rx: 10, ry: 10, fill: '#FFE7D4' },
              { id: 'taskDot2In', type: 'ellipse', cx: 64, cy: 650, rx: 4, ry: 4, fill: '#FF7650' },
              { id: 'taskText2', type: 'text', text: 'Sync workspace notes', font: 'ui', size: 14.5, at: [86, 655], align: 'left', fill: '#261C2E' },
            ],
          },

          // Screen 2: Celebrate (cheering Kibo with confetti)
          {
            id: 'screen2',
            type: 'group',
            x: W * 2,
            children: [
              rect('s2Pill', 32, 92, 92, 26, { radius: 13, fill: '#CEF4E2' }),
              { id: 's2Eyebrow', type: 'text', text: 'ALL SET', font: 'ui', size: 10.5, letterSpacing: 1.1, at: [78, 109], align: 'center', fill: '#16704C' },
              { id: 's2Head1', type: 'text', text: 'Ready to build', font: 'ui', size: 34, at: [32, 168], align: 'left', fill: '#261C2E' },
              { id: 's2Head2', type: 'text', text: 'something great?', font: 'ui', size: 34, at: [32, 208], align: 'left', fill: '#261C2E' },
              { id: 's2Sub', type: 'text', text: 'Kibo is cheering you on from day one.', font: 'ui', size: 15, at: [32, 244], align: 'left', fill: '#75687A' },
              {
                id: 's2Medallion',
                type: 'ellipse',
                cx: 195,
                cy: 472,
                rx: 132,
                ry: 132,
                fill: '#FFFFFF',
                stroke: { color: '#D6F2E4', width: 2 },
              },
              {
                id: 'obCheer',
                type: 'instance',
                of: 'mascot',
                x: 195,
                y: 492,
                scaleX: 0.94,
                scaleY: 0.94,
                inputs: { mood: 3, followPointer: true },
              },
            ],
          },
        ],
      },

      // Persistent pagination dots
      {
        id: 'dots',
        type: 'group',
        children: [
          rect('dot0', 165, 718, 10, 10, { radius: 5, fill: '#FF724C' }),
          rect('dot1', 190, 718, 10, 10, { radius: 5, fill: '#DFD2C6' }),
          rect('dot2', 215, 718, 10, 10, { radius: 5, fill: '#DFD2C6' }),
        ],
      },

      // Persistent primary CTA button
      {
        id: 'ctaBtn',
        type: 'group',
        origin: [195, 774],
        children: [
          rect('ctaBg', 32, 746, 326, 56, { radius: 28, fill: '#FF724C' }),
          {
            id: 'ctaContinue',
            type: 'text',
            text: 'Continue',
            font: 'ui',
            size: 17,
            at: [195, 780],
            align: 'center',
            fill: '#FFFFFF',
          },
          {
            id: 'ctaStart',
            type: 'text',
            text: 'Get started',
            font: 'ui',
            size: 17,
            at: [195, 780],
            align: 'center',
            fill: '#FFFFFF',
            opacity: 0,
          },
        ],
      },
    ],

    poses: {
      dots0: {
        'dot0.width': 24,
        'dot0.fill': '#FF724C',
        'dot1.width': 10,
        'dot1.fill': '#DFD2C6',
        'dot2.width': 10,
        'dot2.fill': '#DFD2C6',
        'ctaContinue.opacity': 1,
        'ctaStart.opacity': 0,
        'ctaBg.fill': '#FF724C',
      },
      dots1: {
        'dot0.width': 10,
        'dot0.fill': '#DFD2C6',
        'dot1.width': 24,
        'dot1.fill': '#FF724C',
        'dot2.width': 10,
        'dot2.fill': '#DFD2C6',
        'ctaContinue.opacity': 1,
        'ctaStart.opacity': 0,
        'ctaBg.fill': '#FF724C',
      },
      dots2: {
        'dot0.width': 10,
        'dot0.fill': '#DFD2C6',
        'dot1.width': 10,
        'dot1.fill': '#DFD2C6',
        'dot2.width': 24,
        'dot2.fill': '#229D6C',
        'ctaContinue.opacity': 0,
        'ctaStart.opacity': 1,
        'ctaBg.fill': '#229D6C',
      },
      ctaPressed: {
        'ctaBtn.scaleX': 0.96,
        'ctaBtn.scaleY': 0.94,
      },
    },

    machine: {
      inputs: {
        page: { type: 'number', default: 0, min: 0, max: 2, note: 'Active onboarding screen (0, 1, or 2)' },
        pressing: { type: 'bool', default: false, note: 'Internal press state for CTA button feedback' },
      },
      layers: [
        {
          name: 'chrome',
          mode: 'override',
          initial: 'p0',
          states: {
            p0: { pose: 'dots0' },
            p1: { pose: 'dots1' },
            p2: { pose: 'dots2' },
          },
          transitions: [
            { from: '*', to: 'p0', when: 'round(page) == 0', duration: 0.24, ease: 'inOutSine' },
            { from: '*', to: 'p1', when: 'round(page) == 1', duration: 0.24, ease: 'inOutSine' },
            { from: '*', to: 'p2', when: 'round(page) == 2', duration: 0.24, ease: 'inOutSine' },
          ],
        },
        {
          name: 'press',
          mode: 'override',
          initial: 'up',
          states: {
            up: {},
            down: { pose: 'ctaPressed' },
          },
          transitions: [
            { from: 'up', to: 'down', when: 'pressing', duration: 0.08, ease: 'outQuad' },
            { from: 'down', to: 'up', when: '!pressing', duration: 0.14, ease: 'outBack' },
          ],
        },
      ],
      listeners: [
        { on: 'pointerdown', target: 'ctaBtn', do: [{ set: { pressing: true } }] },
        { on: 'pointerup', target: 'ctaBtn', do: [{ set: { pressing: false } }] },
        { on: 'pointerleave', target: 'ctaBtn', do: [{ set: { pressing: false } }] },
        { on: 'pointerup', do: [{ set: { pressing: false } }] },
        { on: 'click', target: 'ctaBtn', when: 'round(page) == 2', do: [{ emit: 'started' }], pass: true },
        { on: 'click', target: 'ctaBtn', do: [{ set: { page: 'min(round(page) + 1, 2)' } }, { emit: 'advance' }] },
        { on: 'click', target: 'dot0', do: [{ set: { page: 0 } }] },
        { on: 'click', target: 'dot1', do: [{ set: { page: 1 } }] },
        { on: 'click', target: 'dot2', do: [{ set: { page: 2 } }] },
      ],
    },

    bindings: [
      { target: 'bgStrip.x', expr: '-214 * page', mode: 'set', spring: { smooth: 0.44 } },
      { target: 'screenStrip.x', expr: `-${W} * page`, mode: 'set', spring: { smooth: 0.34 } },
    ],
  };
}

const heroPath = path.join(__dirname, 'mascot.wisp.json');
fs.writeFileSync(heroPath, `${JSON.stringify(buildHeroDoc(), null, 2)}\n`);
console.log(`wrote ${heroPath} (${fs.statSync(heroPath).size} bytes)`);

const everywherePath = path.join(__dirname, 'mascot-everywhere.wisp.json');
fs.writeFileSync(everywherePath, `${JSON.stringify(buildEverywhereDoc(), null, 2)}\n`);
embedFont(everywherePath);
console.log(`wrote ${everywherePath} (${fs.statSync(everywherePath).size} bytes)`);

const onboardingPath = path.join(__dirname, 'mascot-onboarding.wisp.json');
fs.writeFileSync(onboardingPath, `${JSON.stringify(buildOnboardingDoc(), null, 2)}\n`);
embedFont(onboardingPath);
console.log(`wrote ${onboardingPath} (${fs.statSync(onboardingPath).size} bytes)`);
