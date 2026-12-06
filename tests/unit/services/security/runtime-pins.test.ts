/**
 * Decision 30: runtime code LATCH downloads is pinned by SHA-256. Where the package is installed,
 * its pins are recomputed from node_modules (jsDelivr serves the npm files byte for byte), so a
 * package bump without new pins fails here instead of failing every user's download.
 */
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  KOKORO_TRANSFORMERS,
  MEDIAPIPE_AUDIO,
  MEDIAPIPE_AUDIO_VERSION,
  MEDIAPIPE_VISION,
  MEDIAPIPE_VISION_VERSION,
  ORT_WEB,
  ORT_WEB_VERSION,
  pinOf,
  pinOfUrl,
  type RuntimeFiles,
} from '@/services/security/runtimePins'

const root = resolve(__dirname, '../../../..')
const nm = (p: string) => resolve(root, 'node_modules', p)
const version = (pkgDir: string) => JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version as string
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('base64')

function expectPinsMatch(rt: RuntimeFiles, dir: string) {
  for (const [name, pin] of Object.entries(rt.files)) {
    const file = join(dir, name)
    expect({ name, size: statSync(file).size, sha256: sha(file) }).toEqual({ name, ...pin })
  }
}

/** The onnxruntime-web transformers.js resolves (nested or hoisted). */
function ortWebDir(): string {
  const nested = nm('@huggingface/transformers/node_modules/onnxruntime-web')
  try { statSync(nested); return nested } catch { return nm('onnxruntime-web') }
}

describe('runtime pins', () => {
  it('MediaPipe: the installed release, and its files as installed', () => {
    expect(MEDIAPIPE_VISION_VERSION).toBe(version(nm('@mediapipe/tasks-vision')))
    expect(MEDIAPIPE_AUDIO_VERSION).toBe(version(nm('@mediapipe/tasks-audio')))
    expectPinsMatch(MEDIAPIPE_VISION, nm('@mediapipe/tasks-vision/wasm'))
    expectPinsMatch(MEDIAPIPE_AUDIO, nm('@mediapipe/tasks-audio/wasm'))
    // The SIMD build is the one loaded (1.3 ships no other), so only it is pinned.
    expect(Object.keys(MEDIAPIPE_VISION.files).sort()).toEqual(['vision_wasm_internal.js', 'vision_wasm_internal.wasm'])
    expect(Object.keys(MEDIAPIPE_AUDIO.files).sort()).toEqual(['audio_wasm_internal.js', 'audio_wasm_internal.wasm'])
  })

  it('ONNX Runtime: the build transformers.js runs on, every backend it can pick', () => {
    expect(ORT_WEB_VERSION).toBe(version(ortWebDir()))
    expectPinsMatch(ORT_WEB, join(ortWebDir(), 'dist'))
    // Every loader/binary pair the installed build ships is pinned (a new backend would be unpinned).
    const shipped = readdirSync(join(ortWebDir(), 'dist')).filter((f) => /^ort-wasm.*\.(mjs|wasm)$/.test(f) && !/jspi/.test(f))
    expect(Object.keys(ORT_WEB.files).sort()).toEqual(shipped.sort())
  })

  it("Kokoro: transformers.js 3.5.1's ONNX Runtime, the release kokoro-js 1.2.1 bundles", async () => {
    const { KOKORO_JS } = await import('@/services/ai/kokoro')
    expect(KOKORO_JS.url).toContain('kokoro-js@1.2.1/')
    expect(KOKORO_TRANSFORMERS.base).toBe('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/')
    expect(Object.keys(KOKORO_TRANSFORMERS.files).sort()).toEqual(['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'])
  })

  it('refuses a file or a place that is not pinned', () => {
    expect(pinOf(ORT_WEB, 'ort-wasm-simd-threaded.jsep.wasm')).toMatchObject({ type: 'application/wasm', url: `${ORT_WEB.base}ort-wasm-simd-threaded.jsep.wasm` })
    expect(pinOf(MEDIAPIPE_VISION, 'vision_wasm_internal.js').type).toBe('text/javascript')
    expect(() => pinOf(ORT_WEB, 'ort-wasm-simd-threaded.jspi.wasm')).toThrow(/not a pinned file/)
    expect(() => pinOfUrl(ORT_WEB, 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/ort-wasm-simd-threaded.wasm')).toThrow(/not where/)
    expect(pinOfUrl(ORT_WEB, `${ORT_WEB.base}ort-wasm-simd-threaded.asyncify.mjs`).size).toBe(53057)
  })

  /** LATCH's renderer sources (not tests), relative to src/renderer, with their text. */
  const sources = (): Array<[string, string]> => {
    const out: Array<[string, string]> = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|vue)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push([p.slice(resolve(root, 'src/renderer').length + 1), readFileSync(p, 'utf8')])
      }
    }
    walk(resolve(root, 'src/renderer'))
    return out
  }

  it('no other source file names a jsDelivr runtime path (they go through the pins)', () => {
    const allowed = new Set(['services/security/runtimePins.ts', 'services/media/ffmpeg.ts', 'services/ai/kokoro.ts'])
    const hits = sources().filter(([rel, text]) => text.includes('cdn.jsdelivr.net/npm/') && !allowed.has(rel)).map(([rel]) => rel)
    expect(hits).toEqual([])
  })

  it("reaches none of the @hackbuild packages' own CDN loaders", () => {
    // Their defaults import unpinned code from jsDelivr or esm.sh: @hackbuild/memory/ingest (pdf.js,
    // mammoth, jszip; the package's main entry doesn't load any), @hackbuild/devices' runtime loaders,
    // @hackbuild/chat's wllama driver and ai-env's importEsm. Using one means pinning what it loads
    // first (decision 30).
    const loaders = /@hackbuild\/memory\/ingest|@hackbuild\/chat\/wllama|\b(wllamaDriver|importEsm|loadTransformers|loadOrt|runtimeLoader)\b/
    expect(sources().filter(([, text]) => loaders.test(text)).map(([rel]) => rel)).toEqual([])
  })
})
