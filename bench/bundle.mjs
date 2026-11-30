// Secondary build for per-module attribution. Official package sizes are
// measured separately on the actual Vite output with the release compressor.
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {brotliCompressSync, gzipSync} from 'node:zlib'
const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild')
const sizes = buf => ({raw:buf.length,gzip9:gzipSync(buf,{level:9}).length,br11:brotliCompressSync(buf).length})
async function bundle(omitText) {
  const result = await esbuild.build({entryPoints:['build/runtime-entry.ts'], bundle:true, minify:true,
    format:'esm', target:'es2022', write:false, metafile:true,
    plugins:[{name:'runtime-paths',setup(build) {
      build.onResolve({filter:/^\.\.\/core\/index\.ts$/}, () => ({path:require.resolve('../build/runtime-core.ts')}))
      if (omitText) build.onLoad({filter:/\/core\/font\.ts$/},()=>({
        contents:'export const parseTrueTypeBase64=parseTextTemplate; export function parseTextTemplate(){throw Error()} export const evalTextTemplate=parseTextTemplate, layoutTextToSegs=parseTextTemplate;'
      }))
    }}]})
  const out = Object.values(result.metafile.outputs)[0]
  return {sizes:sizes(result.outputFiles[0].contents), contributions:Object.fromEntries(Object.entries(out.inputs)
    .map(([k,v])=>[k,v.bytesInOutput]).sort((a,b)=>b[1]-a[1]))}
}
console.log(JSON.stringify({official:sizes(readFileSync('dist/wisp.player.min.js')),
  attribution:await bundle(false), fontStubSizes:(await bundle(true)).sizes}))
