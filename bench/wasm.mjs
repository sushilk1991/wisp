import {readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
import {initWispWasm, createInstance, parse} from '../src/core-wasm/index.ts'
import {Runtime} from '../dist/core-wasm/wisp_wasm.js'
import {fixtures, dt, drive, stats} from './fixtures.mjs'

const binary = readFileSync('dist/core-wasm/wisp_wasm_bg.wasm')
const start = performance.now()
await initWispWasm(binary)
console.log(JSON.stringify({wasmBytes: binary.length, initMs: performance.now()-start}))
for (const [name, path] of fixtures) {
  const source = readFileSync('examples/' + path + '.wisp.json', 'utf8')
  const beforeParse = performance.now()
  const doc = parse(source).doc
  const beforeCreate = performance.now()
  const instance = createInstance(doc)
  const afterCreate = performance.now()
  const raw = new Runtime(source, 1)
  const samples = {advance:[], wire:[], decode:[], events:[], adapter:[], scalarCall:[]}
  let size = 0
  try {
    for (let n = 0; n < 360; n++) {
      drive(name,n,(k,v)=> typeof v === 'boolean' ? raw.boolean(k,v) : raw.number(k,v))
      drive(name,n,(k,v)=> instance.setInput(k,v))
      const a = performance.now()
      raw.advance(dt)
      const b = performance.now()
      const wire = raw.display_list()
      const c = performance.now()
      const list = JSON.parse(wire)
      const d = performance.now()
      JSON.parse(raw.drain_events())
      const e = performance.now()
      instance.advance(dt)
      const host = instance.displayList()
      const f = performance.now()
      if (list.ops.length !== host.ops.length) throw Error('adapter op count mismatch')
      if (n >= 60) {
        samples.advance.push(b-a); samples.wire.push(c-b); samples.decode.push(d-c)
        samples.events.push(e-d); samples.adapter.push(f-e)
        let clock = 0
        const t = performance.now()
        for (let j=0; j<1000; j++) clock += raw.time()
        samples.scalarCall.push((performance.now()-t)/1000)
        if (!(clock > 0)) throw Error('clock did not advance')
      }
      size = Buffer.byteLength(wire)
    }
    console.log(JSON.stringify({case:name, parseMs:beforeCreate-beforeParse,
      createMs:afterCreate-beforeCreate, wireBytesLast:size,
      ...Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,stats(v)]))}))
  } finally { raw.free(); instance.dispose() }
}
