/**
 * ZONOS3 Mini in the browser: Zyphra's own WebGPU engine (MIT), built from a pinned commit into
 * `public/vendor/zonos3/` by `scripts/build-zonos.mjs`, with its weights (Apache-2.0) from Hugging
 * Face at a pinned revision, fetched the first time something speaks or clones and kept in the
 * browser's cache. It speaks as a voice of 192 numbers: one of its presets, or one made from a
 * recording (`cloneVoice`). The native player speaks with the same model, so a voice works in both.
 *
 * The engine is two workers that answer the requests of Zyphra's server (`/v2/…`) over messages.
 */
import { isWebGPUAvailable } from './webgpu'
import { CLONE, VOICE_SIZE, ZONOS_DIRECTIONS, base64 } from './zonosVoices'

const ENGINE = '/vendor/zonos3/9d9dfaae/'
const WEIGHTS = 'https://huggingface.co/Zyphra/ZONOS3-Mini/resolve/8843977b1f3340c2bd8d7082692809ad5189e33c/web/'

/** What it makes, and what it hears a recording at. */
export const ZONOS_RATE = 44_100
/** The longest recording it listens to, in seconds. */
export const CLONE_SECONDS = 60

export interface ZonosVoice {
  /** A preset's file, or a cloned voice's numbers (`zonosVoices.ts`'s `zonosVoiceOf`). */
  voice: string
  language: string
  mood: string
  /** 1 is its own pace. */
  rate: number
}

// ---- what's asked of it, the same in the native player (latch-host-voice's `zonos.rs`) ----

/** One step of its pace dial makes a line about this much shorter (measured); its makers call ±2 safe. */
const PACE_STEP = 1.2
const PACE_MOST = 2

/** Its dials for a mood and a pace. */
export function zonosControls(mood: string, rate: number): Record<string, number> {
  const controls: Record<string, number> = {}
  const m = Object.hasOwn(ZONOS_DIRECTIONS, mood) ? ZONOS_DIRECTIONS[mood] : null
  if (m) controls[m[0]] = m[1]
  if (rate > 0 && rate !== 1) {
    const pace = Math.log(rate) / Math.log(PACE_STEP)
    controls['delivery.tempo'] = Math.round(Math.max(-PACE_MOST, Math.min(PACE_MOST, pace)) * 1000) / 1000
  }
  return controls
}

/** A voice's numbers as the `.npy` file the engine takes. */
function npy(numbers: Uint8Array): Uint8Array {
  const header = `{'descr': '<f4', 'fortran_order': False, 'shape': (${numbers.length / 4},), }`.padEnd(117) + '\n'
  const out = new Uint8Array(128 + numbers.length)
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, header.length, 0]) // \x93NUMPY, version 1.0
  out.set(new TextEncoder().encode(header), 10)
  out.set(numbers, 128)
  return out
}

const presets = new Map<string, Promise<string>>()

/** The voice's `.npy`, as base64. */
function voiceFile(voice: string): Promise<string> {
  if (voice.startsWith(CLONE)) {
    return Promise.resolve(base64(npy(Uint8Array.from(atob(voice.slice(CLONE.length)), (c) => c.charCodeAt(0)))))
  }
  let file = presets.get(voice)
  if (!file) {
    file = fetch(`${WEIGHTS}voices/${encodeURI(voice)}.embedding.npy`).then(async (res) => {
      if (!res.ok) throw new Error(`the voice didn't load (${res.status})`)
      return base64(new Uint8Array(await res.arrayBuffer()))
    })
    file.catch(() => presets.delete(voice)) // tried again next time
    presets.set(voice, file)
  }
  return file
}

// ---- the engine ----

/** What the engine's worker says (its `worker.ts`). */
type FromEngine =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'fatal'; message: string }
  | { type: 'res'; id: number; status: number }
  | { type: 'chunk'; id: number; data: ArrayBuffer }
  | { type: 'end'; id: number }

type Heard = { status: number } | { data: ArrayBuffer } | { end: true } | { error: Error }

interface Engine {
  ready: Promise<void>
  worker: Worker
  codec: Worker
  /** Who hears of each request. */
  asked: Map<number, (h: Heard) => void>
}

let engine: Engine | null = null
let lastId = 0
/** Who's told how a download goes: the voice's first, then a clone's listening part. */
const watching = new Set<(percent: number) => void>()

/** Made by a factory so tests can stand in for the workers. */
let makeWorker = (file: string) => new Worker(ENGINE + file, { type: 'module' })
export function setZonosWorkerFactory(f: (file: string) => Worker): void {
  makeWorker = f
}

function start(): Engine {
  const worker = makeWorker('worker.js')
  const codec = makeWorker('codec-worker.js')
  const asked: Engine['asked'] = new Map()
  const mine: Engine = { worker, codec, asked, ready: Promise.resolve() }
  mine.ready = new Promise<void>((resolve, reject) => {
    // It can't go on from an error of its own (a lost GPU, a failed download): the next ask starts another.
    const failed = (message: string) => {
      const error = new Error(message)
      reject(error)
      for (const hear of asked.values()) hear({ error })
      if (engine === mine) disposeZonos()
    }
    worker.onerror = (e) => failed(e.message || "its worker didn't start")
    codec.onerror = (e) => failed(e.message || "its worker didn't start")
    worker.onmessage = ({ data: m }: MessageEvent<FromEngine>) => {
      if (m.type === 'progress') {
        const percent = m.total > 0 ? (m.loaded / m.total) * 100 : 0
        for (const w of watching) w(percent)
      } else if (m.type === 'ready') resolve()
      else if (m.type === 'fatal') failed(m.message)
      else asked.get(m.id)?.(m.type === 'res' ? { status: m.status } : m.type === 'chunk' ? { data: m.data } : { end: true })
    }
  })
  const { port1, port2 } = new MessageChannel()
  codec.postMessage({ type: 'port' }, [port2])
  worker.postMessage({ type: 'init', base: WEIGHTS, cache: true, voicesPcm: {}, codecPort: port1 }, [port1])
  return mine
}

/** The engine, loaded: about 0.9 GB the first time in a browser. `onProgress` hears each percent. */
async function loaded(onProgress?: (percent: number) => void): Promise<Engine> {
  if (!engine && !(await isWebGPUAvailable())) throw new Error('it needs WebGPU, which this browser or its graphics card lacks')
  engine ??= start()
  if (onProgress) watching.add(onProgress)
  try {
    await engine.ready
    return engine
  } finally {
    if (onProgress) watching.delete(onProgress)
  }
}

export async function loadZonos(onProgress?: (percent: number) => void): Promise<void> {
  await loaded(onProgress)
}

/** Ends the engine, and its weights' place in memory. */
export function disposeZonos(): void {
  engine?.worker.terminate()
  engine?.codec.terminate()
  engine = null
}

/** One request's answer, as it comes. Throws what the engine says is wrong with it. */
async function* ask(e: Engine, method: string, path: string, body?: object, clip?: Float32Array, signal?: AbortSignal): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const id = ++lastId
  const heard: Heard[] = []
  let wake: (() => void) | null = null
  const hear = (h: Heard) => {
    heard.push(h)
    wake?.()
  }
  e.asked.set(id, hear)
  const stop = () => {
    e.worker.postMessage({ type: 'abort', id })
    hear({ end: true })
  }
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) hear({ end: true })
  else {
    const bytes = body ? (new TextEncoder().encode(JSON.stringify(body)).buffer) : null
    const transfer: Transferable[] = [...(bytes ? [bytes] : []), ...(clip ? [clip.buffer] : [])]
    // (A recording it's handed belongs to a session: LATCH's are all in one.)
    const headers = { 'content-type': 'application/json', 'x-tts-session-id': 'latch' }
    e.worker.postMessage({ type: 'req', id, method, path, headers, body: bytes, pcm: clip, pcmSeconds: clip && clip.length / ZONOS_RATE }, transfer)
  }
  try {
    let refused = 0
    let why = ''
    for (;;) {
      const h = heard.shift()
      if (!h) {
        await new Promise<void>((r) => (wake = r))
        wake = null
      } else if ('error' in h) throw h.error
      else if ('status' in h) refused = h.status >= 400 ? h.status : 0
      else if ('data' in h) {
        if (refused) why += new TextDecoder().decode(h.data)
        else yield new Uint8Array(h.data)
      } else {
        if (refused && !signal?.aborted) throw new Error(detail(why) || `it answered ${refused}`)
        return
      }
    }
  } finally {
    signal?.removeEventListener('abort', stop)
    e.asked.delete(id)
  }
}

/** What an error answer says (`{"detail": …}`: a sentence, or a list of what's wrong with the request). */
function detail(answer: string): string {
  try {
    const d = (JSON.parse(answer) as { detail?: unknown }).detail
    return typeof d === 'string' ? d : Array.isArray(d) ? d.map((x: { msg?: string }) => x?.msg ?? '').filter(Boolean).join('; ') : ''
  } catch {
    return ''
  }
}

async function answer<T>(...asking: Parameters<typeof ask>): Promise<T> {
  let text = ''
  const read = new TextDecoder()
  for await (const part of ask(...asking)) text += read.decode(part, { stream: true })
  return JSON.parse(text + read.decode()) as T
}

/** Says `text`: its samples at `ZONOS_RATE`, a piece at a time as they're made. */
export async function* zonosSpeak(text: string, as: ZonosVoice, signal?: AbortSignal): AsyncGenerator<Float32Array<ArrayBuffer>> {
  const e = await loaded()
  const controls = zonosControls(as.mood, as.rate)
  const body = {
    text,
    language: as.language || 'en_us',
    speaker_mode: 'embedding',
    speaker_embedding_base64: await voiceFile(as.voice),
    speaker_embedding_name: 'voice.npy',
    ...(Object.keys(controls).length ? { controls } : {}),
    stream: true,
    format: 'pcm',
  }
  for await (const bytes of ask(e, 'POST', '/v2/generate', body, undefined, signal)) {
    yield new Float32Array(bytes.buffer, 0, bytes.length >> 2)
  }
}

/** The voice in a recording (mono, at `ZONOS_RATE`, `CLONE_SECONDS` at most), as its 192 numbers. */
export async function cloneVoice(recording: Float32Array<ArrayBuffer>, onProgress?: (percent: number) => void): Promise<number[]> {
  const e = await loaded(onProgress)
  if (onProgress) watching.add(onProgress) // its listening part, 45 MB, the first time
  try {
    // (The upload is the samples beside the request; the engine only checks that a file was named.)
    const body = { label: 'clone', speaker_audio_base64: 'AAAA', speaker_audio_name: 'clip.wav' }
    const { id } = await answer<{ id: string }>(e, 'POST', '/v2/speakers', body, recording)
    // (It forgets the recording as it answers: scripts/build-zonos.mjs.)
    const { embedding } = await answer<{ embedding: number[] }>(e, 'GET', `/v2/speakers/${encodeURIComponent(id)}/embedding`)
    if (embedding.length !== VOICE_SIZE) throw new Error(`it gave ${embedding.length} numbers, not ${VOICE_SIZE}`)
    return embedding
  } finally {
    if (onProgress) watching.delete(onProgress)
  }
}
