/**
 * The app's OpenCV worker (services/visual/opencv.worker.ts) on the opencv.js 4.9.0 build it
 * serves (public/vendor/opencv/4.9.0: no SIMD, no threads), run in a context of its own: the
 * worker's source transpiled as the build does (it has no imports), its `self` the context's,
 * `importScripts` running opencv.js there. So nothing of the worker's or of opencv.js's (its
 * `Module`, the worker's `onmessage`) touches the page the recorders run in.
 *
 * `send` gives the worker one message as the facade would (load, process, dispose) and returns
 * what it posted back in answer, at once: its ops are synchronous. Loading takes a few seconds
 * (the wasm compiles), once per process.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

export type CvMessage = Record<string, unknown>

export interface CvWorker {
  send(message: CvMessage): CvMessage[]
}

const OPENCV = path.resolve('public/vendor/opencv/4.9.0/opencv.js')
const WORKER = path.resolve('src/renderer/services/visual/opencv.worker.ts')

/** A worker's `ImageData`: the pixels and the size. */
class WorkerImageData {
  constructor(
    public data: Uint8ClampedArray,
    public width: number,
    public height: number,
  ) {}
}

let loading: Promise<CvWorker> | null = null

export function openCvWorker(): Promise<CvWorker> {
  loading ??= (async () => {
    const replies: CvMessage[] = []
    const sandbox: Record<string, unknown> = { console, setTimeout, clearTimeout, atob, performance, TextDecoder, TextEncoder, crypto, ImageData: WorkerImageData, location: { href: `file://${OPENCV}` } }
    const context = vm.createContext(sandbox)
    sandbox.self = sandbox
    // A worker's messages are structured clones: objects of this realm, not the context's.
    sandbox.postMessage = (m: CvMessage) => replies.push(structuredClone(m))
    sandbox.importScripts = () => {
      const mod = { exports: {} }
      const run = vm.runInContext(`(function (module, exports, require, __dirname, __filename) {${fs.readFileSync(OPENCV, 'utf8')}\n})`, context) as (...a: unknown[]) => void
      run(mod, mod.exports, () => ({}), path.dirname(OPENCV), OPENCV)
    }
    const js = ts.transpileModule(fs.readFileSync(WORKER, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
    vm.runInContext(js, context, { filename: WORKER })
    const send = (m: CvMessage): CvMessage[] => {
      replies.length = 0
      ;(sandbox.onmessage as (e: { data: CvMessage }) => void)({ data: m })
      return [...replies]
    }
    send({ type: 'load', id: 0 })
    for (let i = 0; i < 600 && !replies.some((r) => r.type === 'ready'); i++) await new Promise((r) => setTimeout(r, 50))
    const ready = replies.find((r) => r.type === 'ready')
    if (!ready?.ok) throw new Error(`opencv.js didn't load in the worker: ${String(ready?.error ?? 'no answer')}`)
    return { send }
  })()
  return loading
}
