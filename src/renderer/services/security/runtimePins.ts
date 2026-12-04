/**
 * The runtime code LATCH downloads from jsDelivr, pinned by SHA-256 (base64) and size (decision 30).
 * Each set is the exact npm release: jsDelivr serves npm files byte for byte, and the hashes below
 * match jsDelivr's published ones. Where the package is installed, a unit test recomputes them from
 * node_modules (`runtime-pins.test.ts`), so bumping a package without new pins fails the tests.
 * Fetched and checked through `pinnedFetch`; nothing here is run unless it matches.
 */
import type { Pin } from './pinnedFetch'

export interface RuntimeFiles {
  /** For messages: "MediaPipe's vision runtime". */
  what: string
  /** The directory the files are served from (ends with `/`). */
  base: string
  /** Cache Storage bucket for these files. */
  cache: string
  files: Readonly<Record<string, { sha256: string; size: number }>>
}

const JSD = 'https://cdn.jsdelivr.net/npm'
const TYPES: Record<string, string> = { wasm: 'application/wasm', css: 'text/css', json: 'application/json', data: 'application/octet-stream' }
const typeOf = (name: string) => TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'text/javascript'

/** The pin for one file of a runtime; throws for a file that isn't pinned (it is never fetched). */
export function pinOf(rt: RuntimeFiles, name: string): Pin {
  const f = rt.files[name]
  if (!f) throw new Error(`${rt.what}: ${name} is not a pinned file, so it was not loaded`)
  return { url: `${rt.base}${name}`, type: typeOf(name), ...f }
}

/** The pin for a full URL inside a runtime's directory (a library chose the file). */
export function pinOfUrl(rt: RuntimeFiles, url: string): Pin {
  if (!url.startsWith(rt.base)) throw new Error(`${rt.what}: ${url} is not where its pinned files come from, so it was not loaded`)
  return pinOf(rt, url.slice(rt.base.length))
}

/**
 * MediaPipe Tasks WASM, the same release as the bundled `@mediapipe/tasks-*` JS (they must match).
 * The SIMD pair and the pair for browsers without SIMD; the ES-module builds aren't used.
 */
export const MEDIAPIPE_VISION_VERSION = '0.10.35'
export const MEDIAPIPE_AUDIO_VERSION = '0.10.35'

export const MEDIAPIPE_VISION: RuntimeFiles = {
  what: "MediaPipe's vision runtime",
  base: `${JSD}/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/`,
  cache: `latch-mediapipe-vision-${MEDIAPIPE_VISION_VERSION}`,
  files: {
    'vision_wasm_internal.js': { size: 322044, sha256: '5/2YWOjo8iHZuW7dwR+OB38mPgt7vXnTy+iCsTQnT4w=' },
    'vision_wasm_internal.wasm': { size: 11153617, sha256: 'alxkWEwqthx2O24gSvvbx84cr39SFhhzIryo35T2Rrw=' },
    'vision_wasm_nosimd_internal.js': { size: 321847, sha256: 'Q40f6P9/TZRgJbwhHCkVQ8A32KN4XtTu5g8fUhsjYpY=' },
    'vision_wasm_nosimd_internal.wasm': { size: 10481398, sha256: 'ijCS00x50/V+a6hZIQXoqQ9rB8J4kf/s0UzKQov9PjE=' },
  },
}

export const MEDIAPIPE_AUDIO: RuntimeFiles = {
  what: "MediaPipe's audio runtime",
  base: `${JSD}/@mediapipe/tasks-audio@${MEDIAPIPE_AUDIO_VERSION}/wasm/`,
  cache: `latch-mediapipe-audio-${MEDIAPIPE_AUDIO_VERSION}`,
  files: {
    'audio_wasm_internal.js': { size: 251982, sha256: 'p2kukbPq5LCbXFkZahR9op/F6gHOxK5S/MKAKPU9Ssw=' },
    'audio_wasm_internal.wasm': { size: 6347372, sha256: 'ynWXxwbPI2prrxyRxmm4N46IlMPcxpwGvkuplSiacTo=' },
    'audio_wasm_nosimd_internal.js': { size: 251785, sha256: 'fM0HRih6+EvPNwu8Q2p7mu82CCSMLvD/4tuVcHYP5rA=' },
    'audio_wasm_nosimd_internal.wasm': { size: 6200812, sha256: 'tt3K8MKGI5uBCYLJ2ZL+vKs41SkwS3+rUk3dxqOOPJI=' },
  },
}

/**
 * onnxruntime-web's WASM backends, the build transformers.js depends on (a transitive dependency:
 * `npm ls onnxruntime-web`). The AI worker has two copies of ONNX Runtime: the one LATCH imports
 * (YOLO, stems, Basic Pitch, Silero) loads the JSEP (WebGPU) backend; transformers.js's own picks
 * the asyncify one, or the plain one on Safari before 26 without WebGPU.
 */
export const ORT_WEB_VERSION = '1.31.0-dev.20260914-8d85527a0'
export const ORT_WEB: RuntimeFiles = {
  what: 'ONNX Runtime',
  base: `${JSD}/onnxruntime-web@${ORT_WEB_VERSION}/dist/`,
  cache: `latch-ort-web-${ORT_WEB_VERSION}`,
  files: {
    'ort-wasm-simd-threaded.jsep.mjs': { size: 46851, sha256: 'wvgOkV6d9jKJeIqZ1DTYxOAOZOnB8DD0uAsCJFjdLJk=' },
    'ort-wasm-simd-threaded.jsep.wasm': { size: 28352885, sha256: 'Yv+GsvL6Onnrh6fkcg6OqQUZQr+XXzFBgb99zvL+rAY=' },
    'ort-wasm-simd-threaded.asyncify.mjs': { size: 53057, sha256: 'CWa2EFzZNnREmKpg33oiy9R68zdNvGSpq1YcCKceNhE=' },
    'ort-wasm-simd-threaded.asyncify.wasm': { size: 26861777, sha256: 'SYcfWkQJUZeX4SdECGim0ZIzOdkYWQfzAaWyodkK8II=' },
    'ort-wasm-simd-threaded.mjs': { size: 24381, sha256: 'xXylYyiHc1OldeUbvKbxhFACfWyb8jB6LLLEE2O03p8=' },
    'ort-wasm-simd-threaded.wasm': { size: 14264838, sha256: 'BroFd1PaOEfkwk8C2RqxM0VbCBfGmkSZOppTohRt+eM=' },
  },
}

/**
 * Kokoro's runtime: kokoro-js 1.2.1's web build bundles transformers.js 3.5.1, whose ONNX Runtime
 * (1.22.0-dev) loads its JSEP backend from transformers' own `dist/`. Not installed (LATCH has
 * transformers 4): hashed from the npm tarball (registry integrity checked) on 2026-12-03 and
 * matching jsDelivr's published hashes.
 */
export const KOKORO_TRANSFORMERS: RuntimeFiles = {
  what: "Kokoro's ONNX Runtime",
  base: `${JSD}/@huggingface/transformers@3.5.1/dist/`,
  cache: 'latch-kokoro-transformers-3.5.1',
  files: {
    'ort-wasm-simd-threaded.jsep.mjs': { size: 44484, sha256: 'CPuG7EM8eL+wMsXYSmi46OWo2BJo+jniQxQXmldnpbk=' },
    'ort-wasm-simd-threaded.jsep.wasm': { size: 21596019, sha256: 'xGZV6KlK/EUzjUyyuEBHX4jlAS1SRQmRblBQecAL+jk=' },
  },
}
