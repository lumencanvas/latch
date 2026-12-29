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
const TYPES: Record<string, string> = { wasm: 'application/wasm', css: 'text/css', json: 'application/json', data: 'application/octet-stream', task: 'application/octet-stream', tflite: 'application/octet-stream' }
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
 * The SIMD build only: every browser LATCH runs in has WebAssembly SIMD, and 1.3 ships no other
 * (the ES-module builds aren't used). Audio stays on 1.1: 1.2 brought speech recognition and
 * synthesis into the one audio runtime, 6.7 MB to 22 MB (2 MB to 7 MB compressed), and the Audio
 * Classifier uses none of it.
 */
export const MEDIAPIPE_VISION_VERSION = '1.3.0'
export const MEDIAPIPE_AUDIO_VERSION = '1.1.1'

export const MEDIAPIPE_VISION: RuntimeFiles = {
  what: "MediaPipe's vision runtime",
  base: `${JSD}/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/`,
  cache: `latch-mediapipe-vision-${MEDIAPIPE_VISION_VERSION}`,
  files: {
    'vision_wasm_internal.js': { size: 336957, sha256: 'Y8zaYmeOE9UHDWOOBnQGcXwpmm5yk2l518bvxK6cJy0=' },
    'vision_wasm_internal.wasm': { size: 14936533, sha256: 'wXw4W/wAAIUtrPNQ+SwZoOS8NTwuF9lqhmJZvJ9o/o4=' },
  },
}

export const MEDIAPIPE_AUDIO: RuntimeFiles = {
  what: "MediaPipe's audio runtime",
  base: `${JSD}/@mediapipe/tasks-audio@${MEDIAPIPE_AUDIO_VERSION}/wasm/`,
  cache: `latch-mediapipe-audio-${MEDIAPIPE_AUDIO_VERSION}`,
  files: {
    'audio_wasm_internal.js': { size: 256897, sha256: 'JqAyEL5hPTCuG97Ng6tEPvPoq9Howuh1Vq+YP1ogURY=' },
    'audio_wasm_internal.wasm': { size: 6707047, sha256: 'b5KHNIMgyqnXNtNEkUI1EDyeoM/jp0IJTOdqRcT9+HA=' },
  },
}

/**
 * MediaPipe's models, from Google's model bucket. Each is fetched at its numbered version, not
 * `latest` (which can change under a saved flow), and checked like the runtime: a changed, cut-off
 * or substituted file is never loaded. Hashed on 2026-12-20 from the bucket's files (their stored
 * MD5s matched), which were also what `latest` served then.
 */
export const MEDIAPIPE_MODEL_FILES: RuntimeFiles = {
  what: "MediaPipe's models",
  base: 'https://storage.googleapis.com/mediapipe-models/',
  cache: 'latch-mediapipe-models',
  files: {
    'hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task': { size: 7819105, sha256: '+8KjAIDDxVcJO13fwzRpgTLrNBBEzO4yLM+LzzYHzeE=' },
    'face_landmarker/face_landmarker/float16/1/face_landmarker.task': { size: 3758596, sha256: 'ZBhOIpsmMQe8K4BMZiXbE0H/K7cxh0sLzC/mVE4Lyf8=' },
    'pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task': { size: 5777746, sha256: 'WZKeHR7pUodzXd2DOxnPSsRtKbx6/du/Z1PEWWkNV0o=' },
    'object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite': { size: 4602795, sha256: 'ByC/JHvXbmWU6ij6nG98UkK+d0gYmX277/xNpGDHI7s=' },
    'image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite': { size: 249537, sha256: 'GRrJUprlBu4L7vprLJRaFy2rnQfR6AKikKTkA4ImZYs=' },
    'gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task': { size: 8373440, sha256: 'l5UjSM9qakkVwuoUlrSzfrq8UMu/gFcUNWQ8RV8rBII=' },
    'audio_classifier/yamnet/float32/1/yamnet.tflite': { size: 4126810, sha256: 'TYtKUygtyD7wTj59vE+8mAguNORO15jhbDoM3UxYT68=' },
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
 * ffmpeg.wasm's core (the standard GPL build with x264, a maintainer decision), from the npm tarball
 * of @ffmpeg/core. It runs in a worker on LATCH's origin.
 */
export const FFMPEG_CORE_VERSION = '0.12.10'
export const FFMPEG_CORE = {
  what: 'FFmpeg',
  base: `${JSD}/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm/`,
  cache: `latch-ffmpeg-core-${FFMPEG_CORE_VERSION}`,
  files: {
    'ffmpeg-core.js': { size: 111804, sha256: 'Z6SPEWRfhUOfP95PIRkELBazdLkQIGt6eiTzQuKNyuM=' },
    'ffmpeg-core.wasm': { size: 32232419, sha256: 'n1eUelvVMNjwDFs/LLKjSS+qfl2CMxU0LWqGVtCmt7c=' },
  },
} as const satisfies RuntimeFiles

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
