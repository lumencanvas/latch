import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { aiInference } from '@/services/ai/AIInference'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import declaration, { STEMS } from '@/registry/audio/stem-split/node'

const RATE = 44100
/** The longest song it takes: memory grows with length (four stereo stems). */
const MAX_SECONDS = 10 * 60

interface StemsState {
  outs: Tone.Gain[] | null
  players: Tone.Player[]
  job: number
  busy: boolean
  progress: number
  status: string
  error: string
  ready: boolean
  done: boolean
  seconds: number
  /** How many times faster than real time the last separation ran. */
  speed: number
  /** Stops the separation in the worker (Stop, delete). */
  abort: AbortController | null
}

export const stemsStates = defineNodeState<StemsState>({
  label: 'stem-split',
  dispose: (st) => {
    st.job++
    st.abort?.abort()
    st.abort = null
    for (const p of st.players) p.dispose()
    st.players = []
    for (const g of st.outs ?? []) g.dispose()
    st.outs = null
  },
})

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

/** The file as 44.1 kHz stereo (an OfflineAudioContext at that rate resamples while decoding). */
async function decode(url: string): Promise<{ left: Float32Array; right: Float32Array }> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  const audio = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await res.arrayBuffer())
  if (audio.duration > MAX_SECONDS) throw new Error(`songs up to ${MAX_SECONDS / 60} minutes (this one is ${Math.round(audio.duration / 60)})`)
  const left = audio.getChannelData(0).slice()
  const right = (audio.numberOfChannels > 1 ? audio.getChannelData(1) : audio.getChannelData(0)).slice()
  return { left, right }
}

/** A stem as a Tone buffer at 44.1 kHz, whatever rate the audio context runs at. */
function toBuffer([left, right]: Float32Array[]): Tone.ToneAudioBuffer {
  const raw = Tone.getContext().rawContext as unknown as BaseAudioContext
  const buf = raw.createBuffer(2, left.length, RATE)
  buf.copyToChannel(left as Float32Array<ArrayBuffer>, 0)
  buf.copyToChannel(right as Float32Array<ArrayBuffer>, 1)
  return new Tone.ToneAudioBuffer(buf)
}

/** Also cancels a start still scheduled (Play pressed a moment ago); Tone ignores it otherwise. */
function stop(st: StemsState): void {
  for (const p of st.players) p.stop()
}

function play(st: StemsState, loop: boolean): void {
  if (!st.players.length) return
  stop(st)
  const t = Tone.now() + 0.05 // together, sample for sample
  for (const p of st.players) {
    p.loop = loop
    p.start(t)
  }
}

async function separate(st: StemsState, source: string, quality: 'fast' | 'best', autoPlay: () => boolean, loop: () => boolean): Promise<void> {
  const job = ++st.job
  const t0 = performance.now()
  st.abort?.abort()
  const abort = (st.abort = new AbortController())
  st.busy = true
  st.error = ''
  st.progress = 0
  st.status = 'Reading the song'
  try {
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    const { left, right } = await decode(url)
    if (job !== st.job) return
    st.status = 'Separating'
    const stems = await aiInference.separateStems(left, right, quality, (p) => {
      if (job !== st.job) return
      st.progress = p / 100
      st.status = p < 50 ? `Downloading htdemucs (${Math.round(p * 2)}%)` : 'Separating'
    }, abort.signal)
    if (job !== st.job) return
    for (const p of st.players) p.dispose()
    st.players = stems.map((s, i) => new Tone.Player(toBuffer(s)).connect(st.outs![i]))
    st.seconds = left.length / RATE
    st.ready = true
    st.done = true
    st.progress = 1
    st.speed = st.seconds / Math.max(0.001, (performance.now() - t0) / 1000)
    st.status = `${Math.round(st.seconds)} s in four stems, ${st.speed.toFixed(1)}× real time`
    if (autoPlay()) play(st, loop())
  } catch (e) {
    if (job === st.job) {
      st.error = `Couldn't separate it: ${e instanceof Error ? e.message : String(e)}`
      st.status = ''
    }
  } finally {
    if (job === st.job) {
      st.busy = false
      st.abort = null
    }
  }
}

const executor = (ctx: ExecutionContext) => {
  const st = stemsStates.getOrCreate(ctx.nodeId, () => ({ outs: null, players: [], job: 0, busy: false, progress: 0, status: '', error: '', ready: false, done: false, seconds: 0, speed: 0, abort: null }))
  if (!st.outs) st.outs = STEMS.map(() => new Tone.Gain(1))
  const loop = () => ctx.bool('loop', true)

  if (ctx.trig('separate') && !st.busy) {
    const picked = ctx.controls.get('file')
    // An empty wired URL used to hide the typed one (the file picked underneath still showed).
    const source = wiredOrTyped(ctx, 'url') || (typeof picked === 'string' ? picked : '')
    if (!source) st.error = 'Choose a song or give a URL'
    else void separate(st, source, ctx.str('quality', 'fast') === 'best' ? 'best' : 'fast', () => ctx.bool('autoPlay', true), loop)
  }
  if (ctx.trig('play')) play(st, loop())
  if (ctx.trig('stop')) stop(st)
  for (const p of st.players) p.loop = loop()

  const done = st.done
  st.done = false
  const outputs = new Map<string, unknown>()
  STEMS.forEach((s, i) => outputs.set(s, st.outs![i]))
  outputs.set('progress', st.progress)
  outputs.set('speed', st.speed)
  outputs.set('ready', st.ready)
  outputs.set('done', done)
  outputs.set('status', st.error || st.status)
  outputs.set('_error', st.error || null)
  return outputs
}

export default defineNode({ ...declaration, executor })
