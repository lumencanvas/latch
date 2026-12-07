import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { press } from '@/engine/nodePresses'
import { aiInference, type TranscribedNote } from '@/services/ai/AIInference'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { fileNameFor, saveFile } from '@/services/capture/recorder'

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

const definition: NodeDefinition = {
  id: 'audio-to-midi',
  name: 'Audio to MIDI',
  version: '1.0.0',
  category: 'audio',
  alsoIn: ['ai'],
  description: 'Hears the notes (and drum hits) in a recording and writes them as MIDI, on your machine',
  icon: 'file-music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'An audio file on the web; overrides the file' },
    { id: 'convert', type: 'trigger', label: 'Convert' },
    { id: 'save', type: 'trigger', label: 'Save', description: 'Download the last .mid' },
  ],
  outputs: [
    { id: 'notes', type: 'array', label: 'Notes', description: 'Each note: time and duration in seconds, note (60 = middle C), velocity 0–1' },
    { id: 'drums', type: 'array', label: 'Drums', description: 'Each hit, as Notes, with drum: kick, snare, hat or tom' },
    { id: 'file', type: 'string', label: 'File', description: 'The .mid in your files (into MIDI File Player\'s File)' },
    { id: 'bpm', type: 'number', label: 'BPM', description: 'The tempo found (or the one you set)' },
    { id: 'progress', type: 'number', label: 'Progress' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'Recording', default: null, props: { assetType: 'audio', samples: 'audio' } },
    { id: 'url', type: 'text', label: 'or URL', default: '' },
    {
      id: 'listen', type: 'select', label: 'Listen for', default: 'notes',
      props: { options: [{ value: 'notes', label: 'Notes' }, { value: 'drums', label: 'Drums' }, { value: 'both', label: 'Both' }] },
    },
    {
      id: 'detail', type: 'select', label: 'Detail', default: 'normal',
      description: 'Tight keeps only clear notes; Loose catches quiet and quick ones (and more mistakes)',
      props: { options: [{ value: 'tight', label: 'Tight' }, { value: 'normal', label: 'Normal' }, { value: 'loose', label: 'Loose' }] },
    },
    { id: 'tempo', type: 'number', label: 'Tempo', default: 0, description: 'BPM for the file\'s grid; 0 finds it', props: { min: 0, max: 300, step: 1 } },
    { id: 'toAssets', type: 'toggle', label: 'Add to My Files', default: true },
    { id: 'autoDownload', type: 'toggle', label: 'Download', default: false },
    { id: 'name', type: 'text', label: 'File Name', default: '' },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'convert', label: 'Convert' }, { type: 'button', bind: 'save', label: 'Save' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'Recording' }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'select', bind: 'listen', label: 'Listen for' }] },
      { widgets: [{ type: 'select', bind: 'detail', label: 'Detail' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'tempo', label: 'Tempo' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'toggle', bind: 'toAssets', label: 'Add to My Files' }, { type: 'toggle', bind: 'autoDownload', label: 'Download' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'name', label: 'File Name' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['audio to midi', 'transcribe', 'transcription', 'basic pitch', 'pitch', 'notes', 'melody', 'drums', 'midi', 'convert', 'ai', 'music'],
  info: {
    overview:
      "Listens to a recording and writes down what it hears as MIDI: the notes (Spotify's Basic Pitch, running on your machine; a 230 KB model fetched once), the drum hits (kick, snare, hat), or both, with the tempo. Pick a recording (or a URL) and press Convert. The notes come out as an array and as a .mid file, added to your files (File goes straight into MIDI File Player) or downloaded. Works best on one instrument at a time: run a song through Split Stems first and save a stem, or record a part with Audio Player.",
    tips: [
      'Wire File into MIDI File Player and press its Play: hear the notes on a synth, or send them to a MIDI device.',
      'Listen for Drums on a drum part (Split Stems\' Drums, saved): on other sounds it hears hits in every attack.',
      'Hummed or sung melodies work: set Detail to Tight to skip breaths and slides.',
      'Set Tempo when you know it: the .mid lines up with your DAW\'s grid.',
    ],
    pairsWith: ['midi-file-player', 'stem-split', 'audio-player', 'synth', 'midi-output'],
  },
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

export default defineNode({
  definition,
  executor,
  actions: {
    convert: (nodeId) => press(nodeId, 'convert'),
    save: (nodeId) => press(nodeId, 'save'),
  },
})
