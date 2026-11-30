import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wispRoot = path.resolve(__dirname, '../..');
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

const PALETTE = {
  bg: '#0F1218',
  card: '#161C28',
  grid: '#252E42',
  axis: '#394662',
  ink: '#F4F7FC',
  muted: '#8F9DB8',
  indigo: '#5B6CFF',
  indigoBright: '#8290FF',
  cyan: '#38BDF8',
  emerald: '#22C58B',
  amber: '#F5B841',
  rose: '#F43F6E',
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

// ============================================================================
// 1. BAR CHART (480×300)
// ============================================================================
{
  const barXs = [86, 158, 230, 302, 374];
  const barColors = ['$indigo', '$cyan', '$emerald', '$amber', '$rose'];
  const barLabels = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  const defaults = [46, 78, 62, 92, 58];
  const baseY = 238;
  const maxH = 148;

  const barNodes = [];
  const bindings = [];
  const enterTracks = {};

  for (let i = 0; i < 5; i++) {
    const cx = barXs[i];
    const t0 = +(i * 0.08).toFixed(2);
    const tPeak = +(t0 + 0.42).toFixed(2);
    const tEnd = +(t0 + 0.56).toFixed(2);

    barNodes.push({
      id: `barSlot${i}`,
      type: 'group',
      origin: [cx, baseY],
      children: [
        // Background track slot
        {
          id: `track${i}`,
          type: 'rect',
          cx,
          cy: baseY - maxH / 2,
          width: 42,
          height: maxH,
          radius: 10,
          fill: '#1D2436',
        },
        // Value-scaled bar inside entrance wrapper
        {
          id: `barEnter${i}`,
          type: 'group',
          origin: [cx, baseY],
          children: [
            {
              id: `barFill${i}`,
              type: 'rect',
              origin: [cx, baseY],
              cx,
              cy: baseY - maxH / 2,
              width: 42,
              height: maxH,
              radius: 10,
              fill: barColors[i],
            },
          ],
        },
        // Live numeric label floating cleanly above the bar
        {
          id: `barVal${i}`,
          type: 'text',
          text: `\${v${i}:0}`,
          font: 'ui',
          size: 13,
          at: [cx, baseY - 12],
          align: 'center',
          fill: '$ink',
        },
        // Static day label below axis
        {
          id: `barDay${i}`,
          type: 'text',
          text: barLabels[i],
          font: 'ui',
          size: 10,
          at: [cx, baseY + 22],
          align: 'center',
          fill: '$muted',
        },
      ],
    });

    bindings.push(
      {
        target: `barFill${i}.scaleY`,
        expr: `clamp(v${i} / 100, 0.04, 1)`,
        mode: 'set',
      },
      {
        target: `barVal${i}.y`,
        expr: `-clamp(v${i} / 100, 0.04, 1) * ${maxH}`,
        mode: 'set',
      },
    );

    enterTracks[`barEnter${i}.scaleY`] = [
      { t: 0, v: 0.04 },
      { t: t0, v: 0.04, ease: 'hold' },
      { t: tPeak, v: 1.05, ease: 'outCubic' },
      { t: tEnd, v: 1.0, ease: 'inOutSine' },
    ];
    enterTracks[`barVal${i}.opacity`] = [
      { t: 0, v: 0 },
      { t: +(t0 + 0.14).toFixed(2), v: 0, ease: 'hold' },
      { t: tEnd, v: 1, ease: 'outSine' },
    ];
  }

  writeJson('bar-chart.wisp.json', {
    wisp: '0.1',
    name: 'charts-bar',
    description:
      'Interactive 5-column bar chart (480×300, Wisp 0.2-preview text). Host contract — inputs: v0..v4 (number 0..100, smooth: 0.18) drive bar heights and live ${vN:0} value labels in lockstep; trigger: replay (also fired on clicking the chart) replays the staggered entrance and emits replayed.',
    artboard: { width: 480, height: 300, background: '$bg' },
    palette: PALETTE,
    nodes: [
      { id: 'card', type: 'rect', cx: 240, cy: 150, width: 452, height: 272, radius: 18, fill: '$card', stroke: { color: '$grid', width: 1.5 } },
      { id: 'titleText', type: 'text', text: 'WEEKLY ACTIVITY', font: 'ui', size: 11, at: [34, 42], align: 'left', letterSpacing: 1.2, fill: '$muted' },
      // Live total readout in top-right
      { id: 'totalBadge', type: 'rect', cx: 404, cy: 38, width: 88, height: 24, radius: 12, fill: '#222A3E' },
      { id: 'totalText', type: 'text', text: '${v0 + v1 + v2 + v3 + v4:0}', font: 'ui', size: 12, at: [404, 42], align: 'center', fill: '$indigoBright' },
      // Subtle horizontal gridlines
      { id: 'grid75', type: 'path', d: 'M46 127 L434 127', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'grid50', type: 'path', d: 'M46 164 L434 164', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'grid25', type: 'path', d: 'M46 201 L434 201', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'axisBase', type: 'path', d: 'M46 238 L434 238', stroke: { color: '$axis', width: 1.5, cap: 'round' } },
      ...barNodes,
    ],
    clips: {
      staggerIn: {
        duration: 0.96,
        loop: 'once',
        tracks: enterTracks,
      },
      ambientPulse: {
        duration: 3.2,
        loop: 'loop',
        tracks: {
          'totalBadge.opacity': [
            { t: 0, v: 0.88 },
            { t: 1.6, v: 1.0, ease: 'inOutSine' },
            { t: 3.2, v: 0.88, ease: 'inOutSine' },
          ],
        },
      },
    },
    machine: {
      inputs: {
        v0: { type: 'number', default: defaults[0], min: 0, max: 100, smooth: 0.18, note: 'Monday value (0..100)' },
        v1: { type: 'number', default: defaults[1], min: 0, max: 100, smooth: 0.18, note: 'Tuesday value (0..100)' },
        v2: { type: 'number', default: defaults[2], min: 0, max: 100, smooth: 0.18, note: 'Wednesday value (0..100)' },
        v3: { type: 'number', default: defaults[3], min: 0, max: 100, smooth: 0.18, note: 'Thursday value (0..100)' },
        v4: { type: 'number', default: defaults[4], min: 0, max: 100, smooth: 0.18, note: 'Friday value (0..100)' },
        replay: { type: 'trigger', note: 'Replays the staggered bar entrance' },
      },
      layers: [
        {
          name: 'ambient',
          initial: 'alive',
          states: { alive: { clip: 'ambientPulse' } },
        },
        {
          name: 'entrance',
          initial: 'entering',
          states: {
            entering: { clip: 'staggerIn', onEnter: [{ emit: 'replayed' }] },
            ready: {},
          },
          transitions: [
            { from: 'entering', to: 'ready', onDone: true, duration: 0.1 },
            { from: 'ready', to: 'entering', when: 'replay', duration: 0.08 },
          ],
        },
      ],
      listeners: [
        { on: 'click', do: [{ fire: 'replay' }] },
      ],
    },
    bindings,
  });

  embedFont('bar-chart.wisp.json');

  writeJson('bar-chart.sim.json', {
    seed: 1,
    fps: 60,
    until: 3.2,
    steps: [
      { at: 0.25, expect: { states: { entrance: 'entering' }, values: { 'barEnter0.scaleY': { gt: 0.4 } } } },
      { at: 1.15, expect: { states: { entrance: 'ready' }, drawn: ['barVal0', 'barVal3', 'totalText'], values: { 'barFill3.scaleY': { near: 0.92, tol: 0.03 } } } },
      { at: 1.35, set: { v0: 88, v1: 42, v2: 95, v3: 54, v4: 82 } },
      { at: 2.35, expect: { values: { 'barFill0.scaleY': { near: 0.88, tol: 0.05 }, 'barFill2.scaleY': { near: 0.95, tol: 0.05 } } } },
      { at: 2.55, click: [240, 150] },
      { at: 2.75, expect: { states: { entrance: 'entering' }, events: ['replayed'] } },
    ],
  });
}

// ============================================================================
// 2. LINE CHART (480×300)
// Exact geometry-driven polyline segments + dots + live ${pN:0} labels
// ============================================================================
{
  const xs = [72, 156, 240, 324, 408]; // dx = 84
  const dx = 84;
  const baseY = 236;
  const maxH = 142;
  const defaults = [32, 64, 48, 86, 74];
  const labels = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];

  const segNodes = [];
  const dotNodes = [];
  const bindings = [];
  const enterTracks = {};

  // 4 exact segments connecting (xs[i], y_i) -> (xs[i+1], y_{i+1})
  for (let i = 0; i < 4; i++) {
    const x0 = xs[i];
    const t0 = +(i * 0.15).toFixed(2);
    const t1 = +(t0 + 0.24).toFixed(2);

    segNodes.push({
      id: `segGroup${i}`,
      type: 'group',
      origin: [x0, baseY],
      children: [
        {
          id: `segLine${i}`,
          type: 'path',
          origin: [x0, baseY],
          d: `M${x0} ${baseY} L${x0 + dx} ${baseY}`,
          fill: null,
          stroke: { color: '$cyan', width: 3.5, cap: 'round' },
        },
      ],
    });

    const yA = `(clamp(p${i}, 0, 100) / 100 * ${maxH})`;
    const yB = `(clamp(p${i + 1}, 0, 100) / 100 * ${maxH})`;
    const dyExpr = `(${yA} - ${yB})`; // screen y is downward, so higher value -> smaller screen y

    bindings.push(
      { target: `segGroup${i}.y`, expr: `-${yA}`, mode: 'set' },
      { target: `segGroup${i}.rotation`, expr: `deg(atan2(${dyExpr}, ${dx}))`, mode: 'set' },
      { target: `segGroup${i}.scaleX`, expr: `sqrt(${dx * dx} + pow(${dyExpr}, 2)) / ${dx}`, mode: 'set' },
    );

    enterTracks[`segLine${i}.stroke.trimEnd`] = [
      { t: 0, v: 0 },
      { t: t0, v: 0, ease: 'hold' },
      { t: t1, v: 1, ease: 'outCubic' },
    ];
  }

  // 5 interactive nodes + live value pills
  for (let i = 0; i < 5; i++) {
    const cx = xs[i];
    const t0 = +(i * 0.14).toFixed(2);
    const tPeak = +(t0 + 0.22).toFixed(2);
    const tEnd = +(t0 + 0.34).toFixed(2);

    dotNodes.push({
      id: `ptGroup${i}`,
      type: 'group',
      origin: [cx, baseY],
      children: [
        { id: `ptHalo${i}`, type: 'ellipse', origin: [cx, baseY], cx, cy: baseY, rx: 11, ry: 11, fill: '$cyan', opacity: 0.2 },
        { id: `ptDot${i}`, type: 'ellipse', cx, cy: baseY, rx: 5.5, ry: 5.5, fill: '$bg', stroke: { color: '$cyan', width: 3 } },
        { id: `ptVal${i}`, type: 'text', text: `\${p${i}:0}`, font: 'ui', size: 12, at: [cx, baseY - 15], align: 'center', fill: '$ink' },
      ],
    });

    // Static x-axis labels
    dotNodes.push({
      id: `ptAxis${i}`,
      type: 'text',
      text: labels[i],
      font: 'ui',
      size: 10,
      at: [cx, baseY + 22],
      align: 'center',
      fill: '$muted',
    });

    bindings.push({
      target: `ptGroup${i}.y`,
      expr: `-(clamp(p${i}, 0, 100) / 100 * ${maxH})`,
      mode: 'set',
    });

    enterTracks[`ptGroup${i}.scaleX`] = [
      { t: 0, v: 0.08 },
      { t: t0, v: 0.08, ease: 'hold' },
      { t: tPeak, v: 1.15, ease: 'outCubic' },
      { t: tEnd, v: 1.0, ease: 'inOutSine' },
    ];
    enterTracks[`ptGroup${i}.scaleY`] = [
      { t: 0, v: 0.08 },
      { t: t0, v: 0.08, ease: 'hold' },
      { t: tPeak, v: 1.15, ease: 'outCubic' },
      { t: tEnd, v: 1.0, ease: 'inOutSine' },
    ];
    enterTracks[`ptGroup${i}.opacity`] = [
      { t: 0, v: 0 },
      { t: t0, v: 0, ease: 'hold' },
      { t: tPeak, v: 1, ease: 'outSine' },
    ];
  }

  writeJson('line-chart.wisp.json', {
    wisp: '0.1',
    name: 'charts-line',
    description:
      'Interactive 5-point line chart (480×300, Wisp 0.2-preview text). Host contract — inputs: p0..p4 (number 0..100, smooth: 0.20) drive data points, connecting line segments, and live ${pN:0} value labels in lockstep; trigger: replay (also fired on clicking the chart) replays the staggered draw-on entrance and emits replayed.',
    artboard: { width: 480, height: 300, background: '$bg' },
    palette: PALETTE,
    nodes: [
      { id: 'card', type: 'rect', cx: 240, cy: 150, width: 452, height: 272, radius: 18, fill: '$card', stroke: { color: '$grid', width: 1.5 } },
      { id: 'titleText', type: 'text', text: 'CONVERSION TREND', font: 'ui', size: 11, at: [34, 42], align: 'left', letterSpacing: 1.2, fill: '$muted' },
      { id: 'avgBadge', type: 'rect', cx: 398, cy: 38, width: 100, height: 24, radius: 12, fill: '#192938' },
      { id: 'avgText', type: 'text', text: '${(p0 + p1 + p2 + p3 + p4) / 5:0}%', font: 'ui', size: 12, at: [398, 42], align: 'center', fill: '$cyan' },
      { id: 'grid75', type: 'path', d: 'M46 129 L434 129', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'grid50', type: 'path', d: 'M46 165 L434 165', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'grid25', type: 'path', d: 'M46 200 L434 200', stroke: { color: '$grid', width: 1, dash: [4, 4] } },
      { id: 'axisBase', type: 'path', d: 'M46 236 L434 236', stroke: { color: '$axis', width: 1.5, cap: 'round' } },
      ...segNodes,
      ...dotNodes,
    ],
    clips: {
      drawLine: {
        duration: 1.0,
        loop: 'once',
        tracks: enterTracks,
      },
      haloPulse: {
        duration: 2.8,
        loop: 'loop',
        tracks: {
          'ptHalo4.scaleX': [
            { t: 0, v: 0.9 },
            { t: 1.4, v: 1.45, ease: 'inOutSine' },
            { t: 2.8, v: 0.9, ease: 'inOutSine' },
          ],
          'ptHalo4.scaleY': [
            { t: 0, v: 0.9 },
            { t: 1.4, v: 1.45, ease: 'inOutSine' },
            { t: 2.8, v: 0.9, ease: 'inOutSine' },
          ],
          'ptHalo4.opacity': [
            { t: 0, v: 0.35 },
            { t: 1.4, v: 0.12, ease: 'inOutSine' },
            { t: 2.8, v: 0.35, ease: 'inOutSine' },
          ],
        },
      },
    },
    machine: {
      inputs: {
        p0: { type: 'number', default: defaults[0], min: 0, max: 100, smooth: 0.2, note: 'Point 0 value (0..100)' },
        p1: { type: 'number', default: defaults[1], min: 0, max: 100, smooth: 0.2, note: 'Point 1 value (0..100)' },
        p2: { type: 'number', default: defaults[2], min: 0, max: 100, smooth: 0.2, note: 'Point 2 value (0..100)' },
        p3: { type: 'number', default: defaults[3], min: 0, max: 100, smooth: 0.2, note: 'Point 3 value (0..100)' },
        p4: { type: 'number', default: defaults[4], min: 0, max: 100, smooth: 0.2, note: 'Point 4 value (0..100)' },
        replay: { type: 'trigger', note: 'Replays the staggered line draw-on entrance' },
      },
      layers: [
        {
          name: 'ambient',
          initial: 'alive',
          states: { alive: { clip: 'haloPulse' } },
        },
        {
          name: 'entrance',
          initial: 'entering',
          states: {
            entering: { clip: 'drawLine', onEnter: [{ emit: 'replayed' }] },
            ready: {},
          },
          transitions: [
            { from: 'entering', to: 'ready', onDone: true, duration: 0.1 },
            { from: 'ready', to: 'entering', when: 'replay', duration: 0.08 },
          ],
        },
      ],
      listeners: [
        { on: 'click', do: [{ fire: 'replay' }] },
      ],
    },
    bindings,
  });

  embedFont('line-chart.wisp.json');

  writeJson('line-chart.sim.json', {
    seed: 1,
    fps: 60,
    until: 3.2,
    steps: [
      { at: 0.4, expect: { states: { entrance: 'entering' }, values: { 'segLine0.stroke.trimEnd': { gt: 0.9 } } } },
      { at: 1.2, expect: { states: { entrance: 'ready' }, drawn: ['ptVal0', 'ptVal3', 'avgText'], values: { 'ptGroup3.y': { near: -122.1, tol: 3 } } } },
      { at: 1.4, set: { p0: 68, p1: 42, p2: 88, p3: 52, p4: 94 } },
      { at: 2.5, expect: { values: { 'ptGroup2.y': { near: -125, tol: 6 }, 'ptGroup4.y': { near: -133.5, tol: 6 } } } },
      { at: 2.65, click: [240, 150] },
      { at: 2.85, expect: { states: { entrance: 'entering' }, events: ['replayed'] } },
    ],
  });
}

console.log('Generated examples/charts/* (2 docs + 2 sims)');
