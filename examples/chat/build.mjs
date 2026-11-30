import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(__dirname, '../..');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  bg: '#0F1218',
  frame: '#151B27',
  bar: '#1B2233',
  border: '#283248',
  inBubble: '#222B3F',
  outBubble: '#5B6CFF',
  outBubbleDeep: '#4554E6',
  ink: '#F4F7FC',
  inkMuted: '#8F9DB8',
  emerald: '#22C58B',
  cyan: '#38BDF8',
  amber: '#F5B841',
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

writeJson('chat.wisp.json', {
  wisp: '0.1',
  name: 'chat-thread',
  description:
    'Interactive chat thread widget (420×340, Wisp 0.2-preview text). Shows an animated 3-dot typing indicator, outgoing message bubbles popping in with spring overshoot on `send`, and double-check delivered ticks that draw on via `stroke.trimEnd`. Host contract — inputs: `typing` (bool, default true, shows/hides the incoming typing pill); triggers: `send` (pops in the next outgoing message + delivered tick; also fired on clicking the Send button), `reset` (clears back to the initial thread); events: `sent`, `delivered`.',
  artboard: { width: 420, height: 340, background: '$bg' },
  palette: PALETTE,
  nodes: [
    // Outer phone/chat card
    { id: 'card', type: 'rect', cx: 210, cy: 170, width: 392, height: 312, radius: 22, fill: '$frame', stroke: { color: '$border', width: 1.5 } },
    // Top header strip
    { id: 'headerBg', type: 'rect', cx: 210, cy: 40, width: 390, height: 50, radius: 18, fill: '$bar' },
    { id: 'avatarBg', type: 'ellipse', cx: 46, cy: 40, rx: 14, ry: 14, fill: '$cyan' },
    { id: 'avatarDot', type: 'ellipse', cx: 56, cy: 50, rx: 4.5, ry: 4.5, fill: '$emerald', stroke: { color: '$bar', width: 2 } },
    { id: 'headerTitle', type: 'text', text: 'Wisp Studio', font: 'ui', size: 13, at: [70, 38], align: 'left', fill: '$ink' },
    { id: 'headerSub', type: 'text', text: 'online', font: 'ui', size: 10, at: [70, 52], align: 'left', fill: '$emerald' },

    // Incoming opening message (always visible)
    {
      id: 'inMsg1',
      type: 'group',
      origin: [34, 108],
      children: [
        { id: 'inBubble1', type: 'rect', cx: 148, cy: 104, width: 224, height: 42, radius: 16, fill: '$inBubble' },
        { id: 'inText1', type: 'text', text: 'Ready to ship the launch?', font: 'ui', size: 12.5, at: [52, 108], align: 'left', fill: '$ink' },
      ],
    },

    // Outgoing message 1 (pops in on first `send`)
    {
      id: 'outMsg1',
      type: 'group',
      origin: [382, 174],
      opacity: 0,
      scaleX: 0.72,
      scaleY: 0.72,
      y: 14,
      children: [
        { id: 'outBubble1', type: 'rect', cx: 280, cy: 160, width: 204, height: 42, radius: 16, fill: '$outBubble' },
        { id: 'outText1', type: 'text', text: 'All sims pass cleanly!', font: 'ui', size: 12.5, at: [194, 164], align: 'left', fill: '#FFFFFF' },
        // Delivered double-check ticks (draw on via trimEnd)
        {
          id: 'tick1a',
          type: 'path',
          d: 'M356 170 L360 174 L368 165',
          fill: null,
          stroke: { color: '#DCE1FF', width: 2, cap: 'round', join: 'round', trimEnd: 0 },
        },
        {
          id: 'tick1b',
          type: 'path',
          d: 'M363 170 L367 174 L375 165',
          fill: null,
          stroke: { color: '$emerald', width: 2, cap: 'round', join: 'round', trimEnd: 0 },
        },
      ],
    },

    // Outgoing message 2 (pops in on second `send`)
    {
      id: 'outMsg2',
      type: 'group',
      origin: [382, 226],
      opacity: 0,
      scaleX: 0.72,
      scaleY: 0.72,
      y: 14,
      children: [
        { id: 'outBubble2', type: 'rect', cx: 294, cy: 214, width: 176, height: 42, radius: 16, fill: '$outBubble' },
        { id: 'outText2', type: 'text', text: 'Deploying now!', font: 'ui', size: 12.5, at: [222, 218], align: 'left', fill: '#FFFFFF' },
        {
          id: 'tick2a',
          type: 'path',
          d: 'M356 224 L360 228 L368 219',
          fill: null,
          stroke: { color: '#DCE1FF', width: 2, cap: 'round', join: 'round', trimEnd: 0 },
        },
        {
          id: 'tick2b',
          type: 'path',
          d: 'M363 224 L367 228 L375 219',
          fill: null,
          stroke: { color: '$emerald', width: 2, cap: 'round', join: 'round', trimEnd: 0 },
        },
      ],
    },

    // Typing indicator pill (bottom-left above composer)
    {
      id: 'typingPill',
      type: 'group',
      origin: [66, 252],
      children: [
        { id: 'typingBg', type: 'rect', cx: 70, cy: 252, width: 68, height: 30, radius: 15, fill: '$inBubble' },
        { id: 'dot0', type: 'ellipse', origin: [54, 252], cx: 54, cy: 252, rx: 4, ry: 4, fill: '$inkMuted' },
        { id: 'dot1', type: 'ellipse', origin: [70, 252], cx: 70, cy: 252, rx: 4, ry: 4, fill: '$inkMuted' },
        { id: 'dot2', type: 'ellipse', origin: [86, 252], cx: 86, cy: 252, rx: 4, ry: 4, fill: '$inkMuted' },
      ],
    },

    // Bottom composer bar + interactive Send button
    { id: 'composerBg', type: 'rect', cx: 186, cy: 296, width: 300, height: 34, radius: 17, fill: '$bar', stroke: { color: '$border', width: 1 } },
    { id: 'composerHint', type: 'text', text: 'Message...', font: 'ui', size: 11.5, at: [52, 300], align: 'left', fill: '$inkMuted' },

    {
      id: 'sendBtn',
      type: 'group',
      origin: [364, 296],
      children: [
        { id: 'sendCircle', type: 'ellipse', cx: 364, cy: 296, rx: 17, ry: 17, fill: '$outBubble' },
        { id: 'sendArrow', type: 'path', d: 'M358 296 L370 296 M365 291 L370 296 L365 301', fill: null, stroke: { color: '#FFFFFF', width: 2.4, cap: 'round', join: 'round' } },
      ],
    },
  ],
  poses: {
    typingHidden: {
      'typingPill.opacity': 0,
      'typingPill.y': 8,
      'typingPill.scaleX': 0.85,
      'typingPill.scaleY': 0.85,
    },
    msg1Visible: {
      'outMsg1.opacity': 1,
      'outMsg1.scaleX': 1,
      'outMsg1.scaleY': 1,
      'outMsg1.y': 0,
      'tick1a.stroke.trimEnd': 1,
      'tick1b.stroke.trimEnd': 1,
    },
    msg1And2Visible: {
      'outMsg1.opacity': 1,
      'outMsg1.scaleX': 1,
      'outMsg1.scaleY': 1,
      'outMsg1.y': 0,
      'tick1a.stroke.trimEnd': 1,
      'tick1b.stroke.trimEnd': 1,
      'outMsg2.opacity': 1,
      'outMsg2.scaleX': 1,
      'outMsg2.scaleY': 1,
      'outMsg2.y': 0,
      'tick2a.stroke.trimEnd': 1,
      'tick2b.stroke.trimEnd': 1,
    },
  },
  clips: {
    typingBounce: {
      duration: 1.2,
      loop: 'loop',
      tracks: {
        'dot0.y': [
          { t: 0, v: 0 },
          { t: 0.2, v: -6, ease: 'outSine' },
          { t: 0.45, v: 0, ease: 'inOutSine' },
          { t: 1.2, v: 0 },
        ],
        'dot0.opacity': [
          { t: 0, v: 0.45 },
          { t: 0.2, v: 1, ease: 'outSine' },
          { t: 0.5, v: 0.45, ease: 'inOutSine' },
          { t: 1.2, v: 0.45 },
        ],
        'dot1.y': [
          { t: 0, v: 0 },
          { t: 0.16, v: 0 },
          { t: 0.36, v: -6, ease: 'outSine' },
          { t: 0.61, v: 0, ease: 'inOutSine' },
          { t: 1.2, v: 0 },
        ],
        'dot1.opacity': [
          { t: 0, v: 0.45 },
          { t: 0.16, v: 0.45 },
          { t: 0.36, v: 1, ease: 'outSine' },
          { t: 0.66, v: 0.45, ease: 'inOutSine' },
          { t: 1.2, v: 0.45 },
        ],
        'dot2.y': [
          { t: 0, v: 0 },
          { t: 0.32, v: 0 },
          { t: 0.52, v: -6, ease: 'outSine' },
          { t: 0.77, v: 0, ease: 'inOutSine' },
          { t: 1.2, v: 0 },
        ],
        'dot2.opacity': [
          { t: 0, v: 0.45 },
          { t: 0.32, v: 0.45 },
          { t: 0.52, v: 1, ease: 'outSine' },
          { t: 0.82, v: 0.45, ease: 'inOutSine' },
          { t: 1.2, v: 0.45 },
        ],
      },
    },
    popMsg1: {
      duration: 0.9,
      loop: 'once',
      events: [{ t: 0.68, name: 'delivered', data: 1 }],
      tracks: {
        'sendBtn.scaleX': [
          { t: 0, v: 1 },
          { t: 0.1, v: 0.86, ease: 'inQuad' },
          { t: 0.28, v: 1.08, ease: 'outBack' },
          { t: 0.5, v: 1, ease: 'outSine' },
        ],
        'sendBtn.scaleY': [
          { t: 0, v: 1 },
          { t: 0.1, v: 0.86, ease: 'inQuad' },
          { t: 0.28, v: 1.08, ease: 'outBack' },
          { t: 0.5, v: 1, ease: 'outSine' },
        ],
        'outMsg1.opacity': [
          { t: 0, v: 0 },
          { t: 0.22, v: 1, ease: 'outSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg1.scaleX': [
          { t: 0, v: 0.72 },
          { t: 0.34, v: 1.04, ease: 'outCubic' },
          { t: 0.54, v: 1, ease: 'inOutSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg1.scaleY': [
          { t: 0, v: 0.72 },
          { t: 0.34, v: 1.04, ease: 'outCubic' },
          { t: 0.54, v: 1, ease: 'inOutSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg1.y': [
          { t: 0, v: 14 },
          { t: 0.34, v: -2, ease: 'outCubic' },
          { t: 0.54, v: 0, ease: 'inOutSine' },
          { t: 0.9, v: 0 },
        ],
        'tick1a.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.38, v: 0, ease: 'hold' },
          { t: 0.62, v: 1, ease: 'outCubic' },
          { t: 0.9, v: 1 },
        ],
        'tick1b.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.52, v: 0, ease: 'hold' },
          { t: 0.78, v: 1, ease: 'outCubic' },
          { t: 0.9, v: 1 },
        ],
      },
    },
    popMsg2: {
      duration: 0.9,
      loop: 'once',
      events: [{ t: 0.68, name: 'delivered', data: 2 }],
      tracks: {
        'outMsg1.opacity': 1,
        'outMsg1.scaleX': 1,
        'outMsg1.scaleY': 1,
        'outMsg1.y': 0,
        'tick1a.stroke.trimEnd': 1,
        'tick1b.stroke.trimEnd': 1,
        'sendBtn.scaleX': [
          { t: 0, v: 1 },
          { t: 0.1, v: 0.86, ease: 'inQuad' },
          { t: 0.28, v: 1.08, ease: 'outBack' },
          { t: 0.5, v: 1, ease: 'outSine' },
        ],
        'sendBtn.scaleY': [
          { t: 0, v: 1 },
          { t: 0.1, v: 0.86, ease: 'inQuad' },
          { t: 0.28, v: 1.08, ease: 'outBack' },
          { t: 0.5, v: 1, ease: 'outSine' },
        ],
        'outMsg2.opacity': [
          { t: 0, v: 0 },
          { t: 0.22, v: 1, ease: 'outSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg2.scaleX': [
          { t: 0, v: 0.72 },
          { t: 0.34, v: 1.04, ease: 'outCubic' },
          { t: 0.54, v: 1, ease: 'inOutSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg2.scaleY': [
          { t: 0, v: 0.72 },
          { t: 0.34, v: 1.04, ease: 'outCubic' },
          { t: 0.54, v: 1, ease: 'inOutSine' },
          { t: 0.9, v: 1 },
        ],
        'outMsg2.y': [
          { t: 0, v: 14 },
          { t: 0.34, v: -2, ease: 'outCubic' },
          { t: 0.54, v: 0, ease: 'inOutSine' },
          { t: 0.9, v: 0 },
        ],
        'tick2a.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.38, v: 0, ease: 'hold' },
          { t: 0.62, v: 1, ease: 'outCubic' },
          { t: 0.9, v: 1 },
        ],
        'tick2b.stroke.trimEnd': [
          { t: 0, v: 0 },
          { t: 0.52, v: 0, ease: 'hold' },
          { t: 0.78, v: 1, ease: 'outCubic' },
          { t: 0.9, v: 1 },
        ],
      },
    },
  },
  machine: {
    inputs: {
      typing: { type: 'bool', default: true, note: 'Shows the bouncing incoming typing indicator pill' },
      send: { type: 'trigger', note: 'Pops in the next outgoing message bubble and draws on its delivered ticks' },
      reset: { type: 'trigger', note: 'Clears sent messages back to the opening thread' },
    },
    layers: [
      {
        name: 'typing',
        initial: 'active',
        states: {
          active: { clip: 'typingBounce' },
          hidden: { pose: 'typingHidden' },
        },
        transitions: [
          { from: 'active', to: 'hidden', when: '!typing', duration: 0.22 },
          { from: 'hidden', to: 'active', when: 'typing', duration: 0.22 },
        ],
      },
      {
        name: 'thread',
        initial: 'start',
        states: {
          start: {},
          sending1: { clip: 'popMsg1', onEnter: [{ emit: 'sent', data: 1 }] },
          one: { pose: 'msg1Visible' },
          sending2: { clip: 'popMsg2', onEnter: [{ emit: 'sent', data: 2 }] },
          two: { pose: 'msg1And2Visible' },
        },
        transitions: [
          { from: 'start', to: 'sending1', when: 'send', duration: 0.08 },
          { from: 'sending1', to: 'one', onDone: true, duration: 0.1 },
          { from: 'one', to: 'sending2', when: 'send', duration: 0.08 },
          { from: 'sending2', to: 'two', onDone: true, duration: 0.1 },
          { from: 'two', to: 'start', when: 'send', duration: 0.28 },
          { from: '*', to: 'start', when: 'reset', duration: 0.25 },
        ],
      },
    ],
    listeners: [
      { on: 'click', target: 'sendBtn', do: [{ fire: 'send' }] },
      { on: 'click', target: 'typingPill', do: [{ toggle: 'typing' }] },
    ],
  },
});

embedFont('chat.wisp.json');

writeJson('chat.sim.json', {
  seed: 1,
  fps: 60,
  until: 4.0,
  steps: [
    { at: 0.25, expect: { states: { typing: 'active', thread: 'start' }, values: { 'dot0.y': { lt: -2 } } } },
    { at: 0.5, click: [364, 296] },
    { at: 0.85, expect: { states: { thread: 'sending1' }, events: ['sent'], values: { 'outMsg1.opacity': { gt: 0.9 } } } },
    { at: 1.5, expect: { states: { thread: 'one' }, events: ['delivered'], values: { 'tick1b.stroke.trimEnd': { near: 1, tol: 0.02 } } } },
    { at: 1.8, fire: 'send' },
    { at: 2.85, expect: { states: { thread: 'two' }, events: ['delivered'], values: { 'tick2b.stroke.trimEnd': { near: 1, tol: 0.02 } } } },
    { at: 3.1, set: { typing: false } },
    { at: 3.45, expect: { states: { typing: 'hidden' }, values: { 'typingPill.opacity': { lt: 0.05 } } } },
    { at: 3.55, fire: 'reset', set: { typing: true } },
    { at: 3.9, expect: { states: { thread: 'start', typing: 'active' } } },
  ],
});

console.log('Generated examples/chat/*');
