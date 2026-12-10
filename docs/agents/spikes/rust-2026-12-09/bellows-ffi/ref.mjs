// Reference: every bellows unit through the built bellows.wasm, default params, a fixed score.
// node ref.mjs <bellows-wasm dir> <out dir>
import fs from 'node:fs'
const [dir, out] = process.argv.slice(2)
const manifest = JSON.parse(fs.readFileSync(`${dir}/src/manifest.gen.json`, 'utf8'))
const none = () => { throw new Error('kernel callback') }
const ex = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(`${dir}/build/bellows.wasm`)), { env: { host_ch_on: none, host_ch_off: none, host_ch_alloff: none, host_ch_param: none, host_ch_process: none, host_fx_process: none } }).exports
ex.bw_init()
const N = ex.bw_io_frames(), SR = 48000, BLOCKS = 300, OFF = 200
const vals = ex.bw_alloc(4 * 256), label = ex.bw_alloc(64)
const io = () => new Float32Array(ex.memory.buffer, ex.bw_io(), 2 * N)
new Uint8Array(ex.memory.buffer, label, 64).set([...Buffer.from('spike::v0'), 0])
// The effects' input: a 110 Hz saw, a little LCG noise and a click every 4800 frames, same in Rust.
let seed = 12345
const input = (f) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return ((f * 110 / SR) % 1) * 0.5 - 0.25 + ((seed >>> 8) / 16777216 - 0.5) * 0.1 + (f % 4800 === 0 ? 0.8 : 0) }
manifest.forEach((u, unit) => {
  if (u.bankOnly) return
  new Float32Array(ex.memory.buffer, vals, u.params.length).set(u.params.map((p) => p.default))
  const res = new Float32Array(2 * N * BLOCKS)
  if (u.kind === 'engine') {
    const v = ex.bw_voice_new(unit, SR, label, vals, 0); if (!v) return console.log('no voice', u.id)
    ex.bw_voice_on(v, 220, 0.8)
    for (let b = 0; b < BLOCKS; b++) { if (b === OFF) ex.bw_voice_off(v); ex.bw_voice_run(v, N); res.set(io(), b * 2 * N) }
    ex.bw_voice_free(v)
  } else {
    const fx = ex.bw_fx_new(unit, SR, vals, 0); if (!fx) return console.log('no fx', u.id)
    seed = 12345
    for (let b = 0; b < BLOCKS; b++) { const s = io(); for (let i = 0; i < N; i++) { const x = input(b * N + i); s[i] = x; s[N + i] = x * 0.9 } ex.bw_fx_run(fx, N); res.set(io(), b * 2 * N) }
    ex.bw_fx_free(fx)
  }
  fs.writeFileSync(`${out}/${unit}-${u.id}.f32`, Buffer.from(res.buffer))
})
console.log('N', N)
