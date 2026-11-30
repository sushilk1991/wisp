import { readFileSync } from 'node:fs'
import { platform, arch, cpus, release } from 'node:os'
import { spawnSync } from 'node:child_process'
import { PerformanceObserver, performance } from 'node:perf_hooks'
import { Session } from 'node:inspector/promises'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'
import { parseRuntime } from '../src/core/runtime-parse.ts'
import { parse } from '../src/core/validate.ts'
import { createInstance } from '../src/core/instance.ts'
import { layoutTextToSegs, parseTrueTypeBase64 } from '../src/core/font.ts'
import { drawDisplayList, fitTransform } from '../src/canvas/draw.ts'
import { fixtures, dt, drive, stats } from './fixtures.mjs'

const requested = process.argv[2]
if (!requested) {
  console.log(JSON.stringify({cpu: cpus()[0].model, os: platform(), kernel: release(), arch: arch(), node: process.version}))
  for (const [name] of fixtures) {
    const run = spawnSync(process.execPath, [...process.execArgv, process.argv[1], name], {stdio: 'inherit'})
    if (run.status !== 0) process.exit(run.status ?? 1)
  }
  process.exit(0)
}
const [, path, w, h] = fixtures.find(([name]) => name === requested)
const source = readFileSync('examples/' + path + '.wisp.json', 'utf8')
const raw = JSON.parse(source)
const now = () => performance.now()
function measure(n, fn) {
  for (let i = 0; i < 5; i++) fn(i)
  const samples = []
  for (let i = 0; i < n; i++) {
    const start = now()
    fn(i)
    samples.push(now() - start)
  }
  return stats(samples)
}
const fonts = Object.values(raw.fonts ?? {})
function decodeFonts() {
  for (const f of fonts) if (!parseTrueTypeBase64(f.data).ok) throw Error('font parse failed')
}
const start = now()
decodeFonts()
const coldFontMs = fonts.length ? now() - start : 0
const startup = {
  json: measure(30, () => JSON.parse(source)),
  validateObject: measure(30, () => parseRuntime(raw)),
  runtimeParse: measure(30, () => parseRuntime(source)),
  authoringParse: measure(30, () => parse(source)),
  fontCold: coldFontMs, fontCacheHit: fonts.length ? measure(100, decodeFonts) : null,
}
const doc = parseRuntime(source).doc
if (!doc) throw Error('invalid document')
startup.createAndFirstList = measure(30, () => createInstance(doc, {seed: 1}))
const i = createInstance(doc, {seed: 1})
const step = frame => {
  drive(requested, frame, (name, value) => i.setInput(name, value))
  i.advance(dt)
}
for (let n = 0; n < 120; n++) step(n)
const advanceMs = measure(600, step)
const canvas = createCanvas(w, h)
const ctx = canvas.getContext('2d')
const view = fitTransform(doc.artboard.width, doc.artboard.height, w, h)
const drawTimes = [], flushTimes = []
for (let n = 0; n < 100; n++) {
  step(n)
  const a = now()
  ctx.clearRect(0, 0, w, h)
  drawDisplayList(ctx, i.displayList(), view)
  const b = now()
  ctx.getImageData(0, 0, 1, 1) // synchronous observation, tracked separately
  const c = now()
  if (n >= 40) { drawTimes.push(b - a); flushTimes.push(c - b) }
}
const wire = JSON.stringify(i.displayList())
let stable = true
for (let n = 0; n < 16; n++) {
  i.advance(dt)
  if (wire !== JSON.stringify(i.displayList())) stable = false
}
if (requested === 'toggle-rest' && !stable) throw Error('idle fixture changed')
const heap = () => { global.gc(); return process.memoryUsage().heapUsed }
const before = heap()
const retained = Array.from({length: 48}, () => createInstance(doc, {seed: 1}))
const perInstanceBytes = (heap() - before) / retained.length
retained.length = 0

// Time GC in an otherwise uninstrumented advance-only window. Forced boundary
// collections and asynchronously delivered entries outside the window are excluded.
const inspector = new Session()
inspector.connect()
async function memoryWindow(count, frame) {
  global.gc()
  const events = []
  const obs = new PerformanceObserver(list => events.push(...list.getEntries()))
  obs.observe({entryTypes: ['gc']})
  const begin = now()
  for (let n = 0; n < count; n++) frame(n)
  const end = now()
  await nextTurn(); await nextTurn()
  events.push(...obs.takeRecords())
  obs.disconnect()
  const pauses = events.filter(e => e.startTime >= begin && e.startTime + e.duration <= end).map(e => e.duration)
  const gc = {count: pauses.length, msPerFrame: pauses.reduce((a,b) => a+b,0) / count,
    p95PauseMs: pauses.length ? stats(pauses).p95 : null, maxPauseMs: pauses.length ? Math.max(...pauses) : 0}
  await inspector.post('HeapProfiler.startSampling', {samplingInterval: 32768,
    includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true})
  for (let n = 0; n < count; n++) frame(n)
  const {profile} = await inspector.post('HeapProfiler.stopSampling')
  const allocatedBytesPerFrame = profile.samples.reduce((sum, sample) => sum + sample.size, 0) / count
  return {frames:count, gc, allocatedBytesPerFrame}
}
const nSteps = requested.startsWith('toggle') ? 12000 : 2400
const {gc, allocatedBytesPerFrame} = await memoryWindow(nSteps, step)
const fullFrameMemory = await memoryWindow(requested.startsWith('toggle') ? 1200 : 180, n => {
  step(n)
  ctx.clearRect(0,0,w,h)
  drawDisplayList(ctx,i.displayList(),view)
  ctx.getImageData(0,0,1,1)
})

// Assign each sample once, to its closest named engine stage in the stack.
const groups = new Map([
  ['rebuildSceneAndDisplayList','world'], ['emitNode','emitDisplay'], ['advance','stepOther'],
  ['composeLayer','clipAndCompose'], ['sampleStateValues','clipAndCompose'],
  ['findMatchingTransition','state'], ['getStateMeta','state'],
  ['evalExpr','expression'], ['evalTextTemplate','textTemplate'], ['layoutTextToSegs','glyphLayout'],
  ['evaluateBindingsAndEmitters','bindings'], ['stepEmitters','emitters'],
  ['stepSingleSpring','springs'], ['stepSmoothState','springs'], ['processPointerQueue','pointer'],
])
await inspector.post('Profiler.enable')
await inspector.post('Profiler.setSamplingInterval', {interval: 150})
await inspector.post('Profiler.start')
for (let n = 0; n < nSteps * 3; n++) step(n)
const {profile} = await inspector.post('Profiler.stop')
inspector.disconnect()
const byId = new Map(profile.nodes.map(node => [node.id,node]))
const parent = new Map()
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child,node)
const cpu = {}, leaf = {}
for (const id of profile.samples) {
  let node = byId.get(id)
  const top = node.callFrame.functionName || '(anonymous)'
  leaf[top] = (leaf[top] ?? 0) + 1
  let group = 'unattributed'
  while (node) {
    const name = node.callFrame.functionName
    if (groups.has(name)) { group = groups.get(name); break }
    if (name === '(garbage collector)') { group = 'gc'; break }
    node = parent.get(node.id)
  }
  cpu[group] = (cpu[group] ?? 0) + 1
}
let changedLabelMs = null
if (fonts.length && path === 'proof/weather/weather') {
  const nodes = raw.nodes.flatMap(function walk(n) { return [n,...(n.children ?? []).flatMap(walk)] })
  const t = nodes.find(n=>n.id==='tempReadout')
  const font = parseTrueTypeBase64(raw.fonts[t.font].data).font
  changedLabelMs = measure(200, n => layoutTextToSegs(font, n%2 ? '-8°' : '36°', {
    size:t.size,atX:t.at[0],atY:t.at[1],align:t.align,letterSpacing:t.letterSpacing??0,lineHeight:t.lineHeight??1.2,
  }))
}
console.log(JSON.stringify({case: requested, size:[w,h], startup, advanceMs,
  canvasSubmitMs:stats(drawTimes), canvasReadbackMs:stats(flushTimes), perInstanceBytes,
  wireBytes: Buffer.byteLength(wire), stableOver16Steps:stable, nSteps, gc, allocatedBytesPerFrame, fullFrameMemory, changedLabelMs,
  profileSamples: profile.samples.length, cpu, top:Object.entries(leaf).sort((a,b)=>b[1]-a[1]).slice(0,10)}))
