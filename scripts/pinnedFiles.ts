/**
 * Puts the runtimes and models LATCH pins (services/security/runtimePins.ts) into the desktop app,
 * beside its page, so its nodes work offline from the start. The web build leaves them out: a
 * browser fetches each one the first time a node needs it. `pinnedFetch` reads both.
 *
 * Each file is named by its hash and checked before it's written. It's taken from the installed
 * package where there is one, then from what an earlier build kept, then from its pinned address.
 * With LATCH_OFFLINE=1 the build downloads nothing and says what it left out; the app then fetches
 * those as a browser does.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { defaultClientConditions, type Plugin } from 'vite'
import { EMULATORJS } from '../src/renderer/services/security/emulatorjsPins'
import { besideThePage, type Pin } from '../src/renderer/services/security/pinnedFetch'
import {
  FFMPEG_CORE, MEDIAPIPE_AUDIO, MEDIAPIPE_MODEL_FILES, MEDIAPIPE_VISION, ORT_WEB, pinOf, type RuntimeFiles,
} from '../src/renderer/services/security/runtimePins'

/**
 * `resolve.conditions` for both builds. ONNX Runtime's default build names its binaries in a way the
 * bundler copies out (55 MB); LATCH always hands it pinned ones (services/ai/ortRuntime.ts), so take
 * the build that names none.
 */
export const RESOLVE_CONDITIONS = ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions]

interface Shipped {
  runtime: RuntimeFiles
  /** Where its installed package keeps the files, from node_modules. */
  installed?: string
  /** Files the desktop app can't use. */
  without?: RegExp
}

/** What the desktop app comes with. Not Kokoro's: people opt in to downloading that (it has GPL code). */
export const SHIPPED: readonly Shipped[] = [
  // The plain backend is Safari's.
  { runtime: ORT_WEB, installed: 'onnxruntime-web/dist', without: /^ort-wasm-simd-threaded\.(mjs|wasm)$/ },
  { runtime: MEDIAPIPE_VISION, installed: '@mediapipe/tasks-vision/wasm' },
  { runtime: MEDIAPIPE_AUDIO, installed: '@mediapipe/tasks-audio/wasm' },
  { runtime: MEDIAPIPE_MODEL_FILES },
  { runtime: FFMPEG_CORE },
  // The legacy cores are for browsers without WebGL 2.
  { runtime: EMULATORJS, without: /-legacy-/ },
]

const isPinned = (bytes: Buffer, pin: Pin) =>
  bytes.length === pin.size && createHash('sha256').update(bytes).digest('base64') === pin.sha256

async function goodCopy(file: string, pin: Pin): Promise<Buffer | null> {
  const bytes = await readFile(file).catch(() => null)
  return bytes && isPinned(bytes, pin) ? bytes : null
}

async function download(pin: Pin): Promise<Buffer> {
  const res = await fetch(pin.url)
  if (!res.ok) throw new Error(`${pin.url}: ${res.status}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (!isPinned(bytes, pin)) throw new Error(`${pin.url} is not the pinned file`)
  return bytes
}

/** Every file in SHIPPED, with where its package would have it. */
export function shippedPins(): { pin: Pin; installed: string | null }[] {
  return SHIPPED.flatMap(({ runtime, installed, without }) =>
    Object.keys(runtime.files)
      .filter((name) => !without?.test(name))
      .map((name) => ({ pin: pinOf(runtime, name), installed: installed ? join(installed, name) : null })))
}

/** Writes the files under `outDir`; answers with the addresses of those it had to leave out. */
export async function writePinnedFiles(root: string, outDir: string, offline: boolean): Promise<string[]> {
  const modules = resolve(root, 'node_modules')
  const kept = join(modules, '.cache/latch')
  const missing: string[] = []
  const write = async (file: string, bytes: Buffer) => {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, bytes)
  }
  const queue = shippedPins()
  const worker = async () => {
    for (let next = queue.pop(); next; next = queue.pop()) {
      const { pin, installed } = next
      const name = besideThePage(pin)
      let bytes = (installed && (await goodCopy(join(modules, installed), pin))) || (await goodCopy(join(kept, name), pin))
      if (!bytes && !offline) {
        bytes = await download(pin)
        await write(join(kept, name), bytes)
      }
      if (bytes) await write(join(outDir, name), bytes)
      else missing.push(pin.url)
    }
  }
  const stop = (e: unknown) => {
    queue.length = 0 // one failure fails the build: the others start nothing more
    throw e
  }
  await Promise.all(Array.from({ length: 6 }, () => worker().catch(stop)))
  return missing
}

/** The desktop build's plugin (electron.vite.config.ts, renderer). */
export function pinnedFiles(root: string): Plugin {
  let outDir = ''
  return {
    name: 'latch:pinned-files',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    async writeBundle() {
      const missing = await writePinnedFiles(root, outDir, process.env.LATCH_OFFLINE === '1')
      if (missing.length) this.warn(`LATCH_OFFLINE: ${missing.length} files left for the app to download:\n${missing.join('\n')}`)
    },
  }
}
