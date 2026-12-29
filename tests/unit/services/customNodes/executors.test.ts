import { describe, it, expect } from 'vitest'
import { compileExecutor, CompilationError } from '@/services/customNodes/compiler'
import { compileWasmExecutor, plainValue, wasmContext } from '@/services/customNodes/wasmExecutor'
import { collectedLifecycles } from '@/engine/nodeState'
import { makeContext } from '../../_helpers/executionContext'

/**
 * Custom node executors: executor.js (and executor.ts, which the main process strips to it) and
 * executor.wasm. The native host (native/crates/latch-custom, latch-code's custom.rs) compiles and
 * runs them by the same rules; its tests are these cases in Rust.
 */

const run = async (code: string, inputs: Record<string, unknown> = {}) =>
  Object.fromEntries(await compileExecutor(code, 'my-node')(makeContext(inputs)))

describe('compileExecutor', () => {
  it('takes helpers before or after the export, and async executors', async () => {
    const code = ";\nconst twice = (n) => n * 2\n\nexport default function scale(ctx) {\n  return { out: twice(ctx.num('in', 0)) + bias }\n}\nconst bias = 1\n"
    expect(await run(code, { in: 4 })).toEqual({ out: 9 })
    expect(await run('export default async (ctx) => { await null; return { v: await Promise.resolve(7) } }')).toEqual({ v: 7 })
    expect(await run('(ctx) => ({ out: 1 })')).toEqual({ out: 1 })
    expect(await run('function f(ctx) { return { out: 2 } }\nexport default f')).toEqual({ out: 2 })
    expect(await run("export default (ctx) => new Map([['out', 3]])")).toEqual({ out: 3 })
  })

  it('answers at once unless it is async, so the frame waits for nothing', () => {
    expect(compileExecutor('() => ({ out: 1 })', 'x')(makeContext({}))).toEqual(new Map([['out', 1]]))
  })

  it("gives each node its own variables, from Play until Stop, as the native host does", () => {
    const code = 'let n = 0\nexport default () => ({ n: ++n })'
    const count = (nodeId: string, executor = counter) => (executor(makeContext({}, {}, { nodeId })) as Map<string, unknown>).get('n')
    const counter = compileExecutor(code, 'counter')
    expect([count('a'), count('a'), count('b')]).toEqual([1, 2, 1])
    expect(count('a', compileExecutor(code, 'counter'))).toBe(1) // its file was saved again
    for (const l of collectedLifecycles()) l.disposeAll() // Stop
    expect(count('b')).toBe(1)
  })

  it("leaves an error to the node, nothing returned is no outputs, and refuses what is not an executor", async () => {
    await expect(run("export default () => { throw new Error('no') }")).rejects.toThrow('no')
    await expect(run("export default () => Promise.reject(new Error('later'))")).rejects.toThrow('later')
    await expect(run('export default () => 5')).rejects.toThrow('it returned a number: return an object of outputs')
    await expect(run('export default async () => [1]')).rejects.toThrow('it returned an array')
    expect(await run('export default () => {}')).toEqual({})
    expect(() => compileExecutor('const a = 1', 'x')).toThrow('Invalid executor format for node "x"')
    expect(() => compileExecutor('export default 5', 'x')).toThrow('must export a function')
    expect(() => compileExecutor('export default function (ctx) {', 'x')).toThrow(CompilationError)
  })
})

// Assembled from WAT by the `wat` crate; the same modules as wasm.rs's tests.
const ECHO = 'AGFzbQEAAAABDAJgAX8Bf2ACf38BfgMDAgABBQMBAAEHJAMGbWVtb3J5AgALbGF0Y2hfYWxsb2MAAAlsYXRjaF9ydW4AAQoUAgUAQYAICwwAIACtQiCGIAGthAsAEARuYW1lAgkBAQIAAXABAW4='
const COUNTER = 'AGFzbQEAAAABDAJgAX8Bf2ACf38BfgMDAgABBQMBAAEGBgF/AUEACwckAwZtZW1vcnkCAAtsYXRjaF9hbGxvYwAACWxhdGNoX3J1bgABCikCBQBBgAgLIQAjAEEBaiQAIwBBA0YEQAALQQVBBS0AAEEBajoAAEIHCwsNAQBBAAsHeyJuIjowfQAPBG5hbWUHCAEABWNhbGxz'
const IMPORTS = 'AGFzbQEAAAABBQFgAX8AAgsBA2VudgNsb2cAAAUDAQABBwoBBm1lbW9yeQIA'
const FUTURE = 'AGFzbQEAAAABEANgAX8Bf2ACf38BfmAAAX8DBAMAAQIFAwEAAQcwBAZtZW1vcnkCAAtsYXRjaF9hbGxvYwAACWxhdGNoX3J1bgABCWxhdGNoX2FiaQACChEDBQBBgAgLBABCAAsEAEECCw=='
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

describe('compileWasmExecutor', () => {
  it('hands the context over as JSON and takes the outputs back', async () => {
    const echo = await compileWasmExecutor(bytes(ECHO), 'echo')
    const out = await echo(
      makeContext({ n: 1.5, bytes: new Uint8Array([1, 2]), tex: new (class Texture {})(), nan: NaN }, {}, {
        connectedOutputs: new Set(['out']),
      }),
    )
    expect(out.get('inputs')).toEqual({ n: 1.5, bytes: [1, 2], tex: null, nan: null })
    expect(out.get('connectedOutputs')).toEqual(['out'])
    expect([...out.keys()]).toEqual(['nodeId', 'inputs', 'controls', 'connectedOutputs', 'deltaTime', 'totalTime', 'frameCount'])
  })

  it('gives each node its own instance, and a fresh one after a trap', async () => {
    const counter = await compileWasmExecutor(bytes(COUNTER), 'counter')
    const a = makeContext({}, {}, { nodeId: 'a' })
    const b = makeContext({}, {}, { nodeId: 'b' })
    const n = async (ctx: ReturnType<typeof makeContext>) => (await counter(ctx)).get('n')
    expect(await n(a)).toBe(1)
    expect(await n(a)).toBe(2)
    expect(await n(b)).toBe(1)
    expect(() => counter(a)).toThrow(/unreachable/)
    expect(await n(a)).toBe(1)
  })

  it('refuses a module that imports, or speaks another ABI', async () => {
    await expect(compileWasmExecutor(bytes(IMPORTS), 'x')).rejects.toThrow('it imports env.log')
    await expect(compileWasmExecutor(bytes(FUTURE), 'x')).rejects.toThrow('ABI 2')
  })

  it('writes values as JSON carries them', () => {
    expect(plainValue({ a: [new Float32Array([0.5]), () => 1, 2n], m: new Map() })).toEqual({ a: [[0.5], null, null], m: null })
    const ctx = JSON.parse(wasmContext(makeContext({ u: undefined }))) as Record<string, unknown>
    expect(ctx.inputs).toEqual({})
    expect('overrides' in ctx).toBe(false)
  })
})
