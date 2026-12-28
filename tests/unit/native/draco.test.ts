// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The native player unpacks Draco with the decoder three gives the app (native/crates/latch-draco):
 * its copy is three's file, and the names it calls the decoder's functions by are the ones three's
 * wrapper has for them. After three changes its decoder, copy it over, then fix `src/abi.rs` by what
 * this prints.
 */
const ROOT = resolve(__dirname, '../../..')
const THREE = resolve(ROOT, 'node_modules/three/examples/jsm/libs/draco/gltf')
const CRATE = resolve(ROOT, 'native/crates/latch-draco')

describe("latch-draco's decoder", () => {
  const wrapper = readFileSync(resolve(THREE, 'draco_wasm_wrapper.js'), 'utf8').replace(/\n/g, '')
  const abi = readFileSync(resolve(CRATE, 'src/abi.rs'), 'utf8')
  const wasm = readFileSync(resolve(CRATE, 'decoder/draco_decoder.wasm'))

  it("is three's", () => {
    expect(wasm.equals(readFileSync(resolve(THREE, 'draco_decoder.wasm')))).toBe(true)
  })

  it('has its functions by the names the wrapper has', () => {
    const named = [...abi.matchAll(/pub const \w+: &str = "(\w+)"; \/\/ (\w+)/g)].map(([, short, long]) => [long, short])
    expect(named).toHaveLength(15)
    const inWrapper = named.map(([long]) => [long, new RegExp(`a\\.${long}=a\\.asm\\.([\\w$]+)`).exec(wrapper)?.[1]])
    expect(named).toEqual(inWrapper)
  })

  it('has its memory, its start and what it asks of its host by theirs', () => {
    const short = (name: string) => new RegExp(`pub const ${name}: &str = "(\\w+)"`).exec(abi)![1]
    expect(wrapper).toContain(`ja=a.asm.${short('MEMORY')};`)
    expect(wrapper).toContain(`oa.unshift(a.asm.${short('START')})`)
    const asked = /qd=(\{b:function.*?\});\(function/.exec(wrapper)![1]
    const body = (name: string) => asked.slice(asked.search(new RegExp(`[{,]${short(name)}:function`)))
    expect(body('THROW').slice(0, 80)).toContain('new A(e)')
    expect(body('ABORT').slice(0, 40)).toContain('y("")')
    expect(body('COPY').slice(0, 60)).toContain('copyWithin')
    expect(body('GROW').slice(0, 60)).toContain('ia.length')
    expect(WebAssembly.Module.imports(new WebAssembly.Module(wasm)).map((i) => `${i.module}.${i.name}`).sort()).toEqual(
      ['ABORT', 'COPY', 'GROW', 'THROW'].map((n) => `a.${short(n)}`).sort(),
    )
  })
})
