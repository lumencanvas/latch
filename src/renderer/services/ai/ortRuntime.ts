/**
 * ONNX Runtime's WASM backend for the AI worker, pinned (decision 30). The worker holds two copies
 * of ONNX Runtime: transformers.js imports its WebGPU build (asyncify backend), LATCH's own sessions
 * (YOLO, stems, Basic Pitch, Silero) use `onnxruntime-web` (JSEP backend). Each loads a loader script
 * and a binary at run time. The builds leave those out of the bundle (RESOLVE_CONDITIONS in
 * scripts/pinnedFiles.ts), so `pinnedFetch` gets them, from jsDelivr at the installed build or from
 * the desktop app's own copies, checks them by SHA-256, and ORT is handed blob: URLs before its first
 * session. Left unset, ORT would look beside the worker, find the app's HTML and fail: nothing
 * unpinned is ever loaded. No DOM or store imports (the worker is built as an IIFE).
 */
import { pinnedBlobUrl } from '../security/pinnedFetch'
import { ORT_WEB, pinOf, pinOfUrl } from '../security/runtimePins'

/** The part of an ORT `env.wasm` this sets. */
export interface OrtWasmEnv {
  wasmPaths?: unknown
}

/**
 * Point an ORT at pinned files: `files` names them, or else the loader and binary its owner already
 * chose (`wasmPaths` as `{ mjs, wasm }` jsDelivr URLs, as transformers.js sets them at import) are
 * pinned as chosen. Throws, leaving `wasmPaths` as it was, for anything that isn't a pinned file.
 */
export async function pinOrtWasm(
  wasmEnv: OrtWasmEnv,
  files?: { mjs: string; wasm: string },
  progress?: (fraction: number) => void,
): Promise<void> {
  let mjsPin, wasmPin
  if (files) {
    mjsPin = pinOf(ORT_WEB, files.mjs)
    wasmPin = pinOf(ORT_WEB, files.wasm)
  } else {
    const chosen = wasmEnv.wasmPaths as { mjs?: unknown; wasm?: unknown } | undefined
    if (typeof chosen?.mjs !== 'string' || typeof chosen?.wasm !== 'string') throw new Error(`${ORT_WEB.what}: no runtime files were chosen to pin`)
    mjsPin = pinOfUrl(ORT_WEB, chosen.mjs)
    wasmPin = pinOfUrl(ORT_WEB, chosen.wasm)
  }
  const opts = { cache: ORT_WEB.cache, what: ORT_WEB.what }
  const [mjs, wasm] = await Promise.all([pinnedBlobUrl(mjsPin, opts), pinnedBlobUrl(wasmPin, { ...opts, progress })])
  wasmEnv.wasmPaths = { mjs, wasm }
}

/** The JSEP backend, for LATCH's own ORT (`onnxruntime-web`). */
export const JSEP_FILES = { mjs: 'ort-wasm-simd-threaded.jsep.mjs', wasm: 'ort-wasm-simd-threaded.jsep.wasm' } as const
