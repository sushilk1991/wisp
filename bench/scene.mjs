import {readFileSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {createInstance} from '../src/core/instance.ts'
import {fixtures, dt, drive} from './fixtures.mjs'
for (const [name,path] of fixtures) {
  const doc = JSON.parse(readFileSync('examples/'+path+'.wisp.json','utf8'))
  const i = createInstance(doc, {seed:1})
  const first = new Map(), unchanged = new Map()
  let allFramesSame = 0, previous
  for (let n=0;n<180;n++) {
    drive(name,n,(k,v)=>i.setInput(k,v))
    i.advance(dt)
    if (n<59) continue
    const ops = structuredClone(i.displayList().ops)
    if (previous && isDeepStrictEqual(ops,previous)) allFramesSame++
    for (const op of ops) {
      if (op.op !== 'path') continue
      if (!first.has(op.id)) first.set(op.id, op)
      else if (isDeepStrictEqual(first.get(op.id),op)) unchanged.set(op.id, (unchanged.get(op.id) ?? 0)+1)
    }
    previous = ops
  }
  const firstOps = [...first.keys()].slice(0,12)
  console.log(JSON.stringify({case:name,allFramesSame,
    firstOps:firstOps.map(id=>[id,unchanged.get(id)??0]),
    stableOps:[...unchanged.values()].filter(n=>n===120).length, uniqueIds:first.size}))
}
