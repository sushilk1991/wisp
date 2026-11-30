import {chromium} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {stats} from './fixtures.mjs'
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined})
try {
  const page = await browser.newPage({viewport:{width:960,height:700}, deviceScaleFactor:1})
  const doc = JSON.parse(readFileSync('examples/ui-kit/toggle.wisp.json','utf8'))
  await page.setContent('<style>body{margin:0}main{display:grid;grid-template-columns:repeat(10,80px)}canvas{width:80px;height:48px}</style><main></main>')
  await page.addScriptTag({path:'dist/wisp.player.iife.min.js'})
  const cdp = await page.context().newCDPSession(page)
  await page.exposeFunction('benchHeap', async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    return (await cdp.send('Runtime.getHeapUsage')).usedSize
  })
  const results = await page.evaluate(async doc => {
    const main = document.querySelector('main')
    const nativeRaf = requestAnimationFrame.bind(window)
    const next = () => new Promise(nativeRaf)
    const frames = new Map()
    window.requestAnimationFrame = callback => nativeRaf(ts => {
      const begin = performance.now()
      callback(ts)
      const row = frames.get(ts) ?? [0,0]
      row[0]++; row[1] += performance.now() - begin
      frames.set(ts,row)
    })
    const baseHeap = await window.benchHeap()
    const players = []
    const rows = []
    for (const [count, mode] of [[1,'visible'],[100,'visible'],[100,'offscreen'],[100,'paused']]) {
      const start = performance.now()
      while (players.length < count) {
        const canvas = document.createElement('canvas')
        main.append(canvas)
        players.push(await Wisp.load(doc,canvas,{autoplay:true}))
      }
      const mountMs = performance.now() - start
      main.style.transform = mode === 'offscreen' ? 'translateY(200vh)' : ''
      if (mode === 'paused') players.forEach(p=>p.pause())
      for (let i=0; i<30; i++) await next()
      const visible = [...main.children].filter(c=>c.getBoundingClientRect().bottom>0 &&
        c.getBoundingClientRect().top<innerHeight).length
      const heapDelta = (await window.benchHeap()) - baseHeap
      frames.clear()
      const timestamps=[]
      for (let i=0; i<121; i++) timestamps.push(await next())
      const durations=[], callbacks=[], intervals=[]
      for (let i=0; i<120; i++) {
        const [calls,ms]=frames.get(timestamps[i]) ?? [0,0]
        callbacks.push(calls); durations.push(ms); intervals.push(timestamps[i+1]-timestamps[i])
      }
      if (mode==='paused' && callbacks.some(n=>n!==0)) throw Error('paused players still scheduled')
      if (visible!==(mode==='offscreen'?0:count)) throw Error('unexpected viewport coverage')
      rows.push({count,mode,mountMs,visible,heapDelta,durations,callbacks,intervals})
    }
    players.forEach(p=>p.destroy())
    return rows
  },doc)
  console.log(JSON.stringify({chromium:browser.version(), samples:results.map(row=>({
    count:row.count,mode:row.mode,visible:row.visible,mountMs:row.mountMs,heapDeltaBytes:row.heapDelta,
    callbackMs:stats(row.durations),callbacks:stats(row.callbacks),rafIntervalMs:stats(row.intervals)
  }))}))
} finally { await browser.close() }
