/**
 * The AI worker's two ONNX Runtimes load pinned WASM backends (decision 30): blob: URLs of the
 * exact files, and nothing at all for a file or a place that isn't pinned.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { JSEP_FILES, pinOrtWasm } from '@/services/ai/ortRuntime'
import { ORT_WEB } from '@/services/security/runtimePins'

const asked: string[] = []
vi.mock('@/services/security/pinnedFetch', () => ({
  pinnedBlobUrl: async (pin: { url: string }) => {
    asked.push(pin.url)
    return `blob:${pin.url.split('/').pop()}`
  },
}))
beforeEach(() => { asked.length = 0 })

describe('ONNX Runtime WASM, pinned', () => {
  it("LATCH's own ORT gets the JSEP loader and binary", async () => {
    const wasm: { wasmPaths?: unknown } = {}
    await pinOrtWasm(wasm, JSEP_FILES)
    expect(wasm.wasmPaths).toEqual({ mjs: 'blob:ort-wasm-simd-threaded.jsep.mjs', wasm: 'blob:ort-wasm-simd-threaded.jsep.wasm' })
    expect(asked).toEqual([`${ORT_WEB.base}ort-wasm-simd-threaded.jsep.mjs`, `${ORT_WEB.base}ort-wasm-simd-threaded.jsep.wasm`])
  })

  it("transformers.js's ORT keeps the files it chose, pinned (asyncify, or plain on old Safari)", async () => {
    for (const suffix of ['.asyncify', '']) {
      const wasm = { wasmPaths: { mjs: `${ORT_WEB.base}ort-wasm-simd-threaded${suffix}.mjs`, wasm: `${ORT_WEB.base}ort-wasm-simd-threaded${suffix}.wasm` } }
      await pinOrtWasm(wasm)
      expect(wasm.wasmPaths).toEqual({ mjs: `blob:ort-wasm-simd-threaded${suffix}.mjs`, wasm: `blob:ort-wasm-simd-threaded${suffix}.wasm` })
    }
  })

  it('loads nothing it has no pin for, and leaves the setting alone', async () => {
    const other = { mjs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/ort-wasm-simd-threaded.mjs', wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/ort-wasm-simd-threaded.wasm' }
    for (const wasmPaths of [other, ORT_WEB.base, undefined]) {
      const wasm = { wasmPaths }
      await expect(pinOrtWasm(wasm)).rejects.toThrow(/ONNX Runtime/)
      expect(wasm.wasmPaths).toBe(wasmPaths)
    }
    expect(asked).toEqual([])
  })

  it('transformers.js still names its backend files the way the pins expect', () => {
    // At import it sets wasmPaths to `onnxruntime-web@<its ORT>/dist/ort-wasm-simd-threaded<suffix>.{mjs,wasm}`
    // with suffix ".asyncify" or "": a new scheme (another backend) must get pins first.
    const src = readFileSync(resolve(__dirname, '../../../../node_modules/@huggingface/transformers/dist/transformers.web.js'), 'utf8')
    expect(src).toContain('const wasmPathPrefix = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ONNX_ENV.versions.web}/dist/`;')
    expect(src).toContain('mjs: `${wasmPathPrefix}ort-wasm-simd-threaded${wasmPathSuffix}.mjs`')
    expect([...src.matchAll(/wasmPathSuffix = "([^"]*)"/g)].map((m) => m[1]).sort()).toEqual(['', '.asyncify'])
  })
})
