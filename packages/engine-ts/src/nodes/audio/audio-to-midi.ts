import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { aiInference, type TranscribedNote } from '@/services/ai/AIInference'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { fileNameFor, saveFile } from '@/services/capture/recorder'
import declaration from '@/registry/audio/audio-to-midi/node'

/**
 * Audio to MIDI (parity 7.3): the notes in a recording, by Spotify's Basic Pitch (Apache-2.0; its
 * own ONNX export, pinned and checksummed, 230 KB) in the AI worker, plus drum hits and the tempo
 * from @hackbuild/notes. Gives the notes as an array and a .mid file: added to your files (its id
 * on File, which MIDI File Player takes) and/or downloaded.
 */
const RATE = 22050
const MAX_SECONDS = 15 * 60

type Detail = 'tight' | 'normal' | 'loose'
type Listen = 'notes' | 'drums' | 'both'

interface A2MState {
  job: number
  busy: boolean
  progress: number
  status: string
  error: string
  notes: Array<Record<string, number | string>>
  drums: Array<Record<string, number | string>>
  bpm: number
  file: string
  last: { blob: Blob; name: string } | null
  done: boolean
}

export const audioToMidiStates = defineNodeState<A2MState>({
  label: 'audio-to-midi',
  dispose: (st) => {
    st.job++
    st.last = null
  },
})

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

/** The file as mono at 22.05 kHz (an OfflineAudioContext at that rate resamples while decoding). */
async function decodeMono(url: string): Promise<Float32Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await res.arrayBuffer())
  if (audio.duration > MAX_SECONDS) throw new Error(`recordings up to ${MAX_SECONDS / 60} minutes`)
  const out = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c)
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / audio.numberOfChannels
  }
  return out
}

const asItem = (n: TranscribedNote) => ({
  time: +n.t.toFixed(3),
  duration: +n.dur.toFixed(3),
  note: n.m,
  velocity: +n.v.toFixed(2),
  ...(n.drum ? { drum: n.drum } : {}),
})

interface Settings { detail: Detail; listen: Listen; tempo: number; toAssets: boolean; autoDownload: boolean; name: string }

async function convert(st: A2MState, source: string, c: Settings): Promise<void> {
  const job = ++st.job
  st.busy = true
  st.error = ''
  st.progress = 0
  st.status = 'Reading the recording'
  try {
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    const mono = await decodeMono(url)
    if (job !== st.job) return
    st.status = 'Listening'
    const res = await aiInference.audioToMidi(
      mono,
      { detail: c.detail, melody: c.listen !== 'drums', drums: c.listen !== 'notes', tempo: c.tempo },
      (p) => { if (job === st.job) st.progress = p / 100 },
    )
    if (job !== st.job) return
    st.notes = res.notes.map(asItem)
    st.drums = res.drums.map(asItem)
    st.bpm = Math.round(res.bpm * 10) / 10
    const name = fileNameFor(c.name || 'audio-to-midi', 'mid')
    const blob = new Blob([res.midi as Uint8Array<ArrayBuffer>], { type: 'audio/midi' })
    st.last = { blob, name }
    const did: string[] = []
    st.file = ''
    if (c.toAssets) {
      const asset = await assetStorageManager.uploadAsset(new File([blob], name, { type: 'audio/midi' }))
      if (job !== st.job) return // stopped or deleted meanwhile: no download, nothing more
      st.file = asset.id
      did.push('added to your files')
    }
    if (c.autoDownload) { saveFile(blob, name); did.push('saved') }
    const found = [st.notes.length ? `${st.notes.length} notes` : '', st.drums.length ? `${st.drums.length} drum hits` : ''].filter(Boolean).join(' and ') || 'no notes'
    st.status = `${found} at ${st.bpm} BPM${did.length ? `: ${name} ${did.join(', ')}` : ': press Save for the .mid'}`
    st.progress = 1
    st.done = true
  } catch (e) {
    if (job === st.job) {
      st.error = `Couldn't convert it: ${e instanceof Error ? e.message : String(e)}`
      st.status = ''
    }
  } finally {
    if (job === st.job) st.busy = false
  }
}

const executor = (ctx: ExecutionContext) => {
  const st = audioToMidiStates.getOrCreate(ctx.nodeId, () => ({
    job: 0, busy: false, progress: 0, status: '', error: '', notes: [], drums: [], bpm: 0, file: '', last: null, done: false,
  }))

  if (ctx.trig('convert') && !st.busy) {
    const picked = ctx.controls.get('file')
    // An empty wired URL used to hide the typed one (the file picked underneath still showed).
    const source = wiredOrTyped(ctx, 'url') || (typeof picked === 'string' ? picked : '')
    if (!source) st.error = 'Choose a recording or give a URL'
    else {
      const listen = ctx.str('listen', 'notes')
      const detail = ctx.str('detail', 'normal')
      void convert(st, source, {
        listen: listen === 'drums' || listen === 'both' ? listen : 'notes',
        detail: detail === 'tight' || detail === 'loose' ? detail : 'normal',
        tempo: Math.max(0, Math.min(300, ctx.num('tempo', 0))),
        toAssets: ctx.bool('toAssets', true),
        autoDownload: ctx.bool('autoDownload', false),
        name: ctx.str('name', '').trim(),
      })
    }
  }
  if (ctx.trig('save')) {
    if (st.last) saveFile(st.last.blob, st.last.name)
    else st.error = 'Convert something first'
  }

  const done = st.done
  st.done = false
  return new Map<string, unknown>([
    ['notes', st.notes],
    ['drums', st.drums],
    ['file', st.file],
    ['bpm', st.bpm],
    ['progress', st.progress],
    ['done', done],
    ['status', st.error || st.status],
    ['_error', st.error || null],
  ])
}

export default defineNode({ ...declaration, executor })
