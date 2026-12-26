/**
 * SFZ instruments (node parity plan, 3.3) on LATCH's shared bellows kernel, the way
 * bellows-soundfont plays .sf2 files: an .sfz text is parsed with bellows `parseSfz`, its samples
 * are fetched and decoded, `samplerBankFromSfz` builds a sampler bank, and the node plays it as a
 * bellows sampler channel. A source is a URL (samples resolve next to the .sfz) or a folder picked
 * with the node's button (kept in memory for this session: a saved flow keeps only URLs).
 *
 * Lifecycle: channels and their ports are freed on node delete (gc) and Stop (disposeAll); parsed
 * instruments stay cached by source across Play/Stop, capped to the last few.
 */
import type { Bellows, Instrument } from 'bellowsjs'
import * as Tone from 'tone'
import { defineLifecycle } from '@/engine/nodeState'
import {
  acquireBellows,
  currentBellows,
  isStaleKernelError,
  kernelGeneration,
  registerKernelClient,
  releaseDirectPorts,
  releaseKernelIfIdle,
  routeChannel,
} from '@/registry/audio/bellows-instrument/bellowsManager'

/** The folder each node picked (this session only): its source id and the .sfz files in it. */
const picked = new Map<string, { source: string; sfz: string[] }>()

export function setPickedFolder(nodeId: string, folder: { source: string; sfz: string[] }): void {
  picked.set(nodeId, folder)
}

export function pickedFolder(nodeId: string): { source: string; sfz: string[] } | undefined {
  return picked.get(nodeId)
}

/** A picked folder: its files by relative path (forward slashes, no leading folder name). */
const folders = new Map<string, Map<string, File>>()
let folderSeq = 0

interface Loaded {
  zones: unknown
  regions: number
  key: string
}
type LoadState = { status: 'loading' } | { status: 'ready'; inst: Loaded } | { status: 'error'; error: string }

const MAX_CACHED = 4
const cache = new Map<string, LoadState>()
let seq = 0

interface Rec {
  instrument: Instrument | null
  gen: number
  playing: string
  held: number[]
  error: string | null
  booting: boolean
  mix: { gain: number; pan: number } | null
}
const recs = new Map<string, Rec>()
let registered = new Set<string>()
let registeredGen = -1

registerKernelClient('sfz-instrument', () => recs.size)

const errText = (e: unknown) => String((e as { message?: string })?.message ?? e)

/** Keep a picked folder's files for this session; returns its source id (`folder:N`). */
export function addFolder(files: Iterable<File & { webkitRelativePath?: string }>): { source: string; sfz: string[] } {
  const map = new Map<string, File>()
  for (const f of files) {
    const rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/')
    // Drop the picked folder's own name, so paths match what the .sfz refers to.
    map.set(rel.includes('/') ? rel.slice(rel.indexOf('/') + 1) : rel, f)
  }
  const source = `folder:${++folderSeq}`
  folders.set(source, map)
  return { source, sfz: [...map.keys()].filter((p) => p.toLowerCase().endsWith('.sfz')).sort() }
}

/** Resolve `path` against `base` ("a/b.sfz" + "../s/x.wav" → "s/x.wav"). */
export function joinPath(base: string, path: string): string {
  const parts = base.split('/').slice(0, -1)
  for (const seg of path.replace(/\\/g, '/').split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

async function decode(buf: ArrayBuffer): Promise<{ data: Float32Array; sampleRate: number }> {
  const ctx = Tone.getContext().rawContext as unknown as BaseAudioContext
  const audio = await ctx.decodeAudioData(buf)
  // The sampler takes one channel: average stereo samples.
  const data = new Float32Array(audio.length)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const ch = audio.getChannelData(c)
    for (let i = 0; i < ch.length; i++) data[i] += ch[i] / audio.numberOfChannels
  }
  return { data, sampleRate: audio.sampleRate }
}

async function load(source: string, file: string): Promise<Loaded> {
  const { parseSfz, samplerBankFromSfz } = await import('bellowsjs')
  let text: string
  let readSample: (path: string) => Promise<ArrayBuffer>
  if (source.startsWith('folder:')) {
    const files = folders.get(source)
    const entry = files?.get(file)
    if (!files || !entry) throw new Error('That folder is gone: pick it again')
    text = await entry.text()
    readSample = async (p) => {
      const f = files.get(joinPath(file, p))
      if (!f) throw new Error(`missing sample ${p}`)
      return f.arrayBuffer()
    }
  } else {
    const res = await fetch(source)
    if (!res.ok) throw new Error(`Could not fetch the .sfz (${res.status})`)
    text = await res.text()
    readSample = async (p) => {
      const r = await fetch(new URL(p.replace(/\\/g, '/'), new URL(source, location.href)).toString())
      if (!r.ok) throw new Error(`missing sample ${p} (${r.status})`)
      return r.arrayBuffer()
    }
  }
  const parsed = await parseSfz(text)
  if (!parsed.regions.length) throw new Error('This .sfz has no regions')
  const bank = await samplerBankFromSfz(parsed.regions, async (p) => decode(await readSample(p)))
  return { zones: (bank as unknown as { zones: unknown }).zones, regions: parsed.regions.length, key: `z${seq++}` }
}

function instrument(source: string, file: string): Loaded | null {
  const id = `${source}|${file}`
  const st = cache.get(id)
  if (st?.status === 'ready') return st.inst
  if (st) return null
  cache.set(id, { status: 'loading' })
  load(source, file).then(
    (inst) => cache.set(id, { status: 'ready', inst }),
    (e) => cache.set(id, { status: 'error', error: errText(e) }),
  )
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string)
  return null
}

export function sfzLoadState(source: string, file: string): { loading: boolean; error: string | null; regions: number } {
  const st = cache.get(`${source}|${file}`)
  return {
    loading: st?.status === 'loading',
    error: st?.status === 'error' ? st.error : null,
    regions: st?.status === 'ready' ? st.inst.regions : 0,
  }
}

function retire(rec: Rec): void {
  const inst = rec.instrument
  if (inst) {
    for (const id of rec.held) {
      try { inst.off(id) } catch { /* ignore */ }
    }
    try { inst.dispose({ releaseSeconds: 1 }) } catch { /* ignore */ }
  }
  rec.instrument = null
  rec.held = []
  rec.playing = ''
  rec.mix = null
}

/** Per frame: load, build the channel when the instrument changes, push level and pan. */
export function configureSfz(nodeId: string, source: string, file: string, gain: number, pan: number): void {
  let rec = recs.get(nodeId)
  if (!rec) recs.set(nodeId, (rec = { instrument: null, gen: -1, playing: '', held: [], error: null, booting: false, mix: null }))
  if (!source) {
    retire(rec)
    rec.error = null
    return
  }
  const inst = instrument(source, file)
  if (!inst) {
    rec.error = sfzLoadState(source, file).error
    return
  }
  const b = currentBellows()
  if (!b) {
    if (!rec.booting) {
      rec.booting = true
      const r = rec
      acquireBellows()
        .then(() => { r.booting = false })
        .catch((e) => {
          r.booting = false
          if (!isStaleKernelError(e)) r.error = errText(e)
        })
    }
    return
  }
  const gen = kernelGeneration()
  if (rec.instrument && rec.gen !== gen) {
    rec.instrument = null
    rec.playing = ''
  }
  if (registeredGen !== gen) {
    registered = new Set()
    registeredGen = gen
  }
  if (rec.playing !== inst.key) {
    retire(rec)
    rec.playing = inst.key
    const bankId = `sfz-${inst.key}`
    const build: Promise<Instrument> = registered.has(bankId)
      ? Promise.resolve(b.voice('sampler:' + bankId))
      : Promise.resolve(b.samplerInstrument(inst.zones as Parameters<Bellows['samplerInstrument']>[0], bankId)).then((i) => {
        registered.add(bankId)
        return i
      })
    const r = rec
    build.then(
      (i) => {
        if (recs.get(nodeId) !== r || r.playing !== inst.key || kernelGeneration() !== gen) {
          try { i.dispose() } catch { /* ignore */ }
          return
        }
        r.instrument = i
        r.gen = gen
        r.mix = null
        r.error = null
      },
      (e) => { r.error = errText(e) },
    )
    return
  }
  const i = rec.instrument
  if (i && (!rec.mix || rec.mix.gain !== gain || rec.mix.pan !== pan)) {
    try {
      i.gain(gain)
      i.pan(pan)
    } catch { /* ignore */ }
    rec.mix = { gain, pan }
  }
}

export function sfzTrigger(nodeId: string, notes: number[], vel: number): void {
  const inst = recs.get(nodeId)?.instrument
  if (!inst) return
  for (const n of notes) {
    try { inst.note(n, { dur: '8n', vel }) } catch { /* ignore */ }
  }
}

export function sfzGate(nodeId: string, high: boolean, notes: number[], vel: number): void {
  const rec = recs.get(nodeId)
  const inst = rec?.instrument
  if (!rec || !inst) return
  if (high && rec.held.length === 0 && notes.length) rec.held = notes.map((n) => inst.on(n, vel))
  else if (!high && rec.held.length) {
    for (const id of rec.held) {
      try { inst.off(id) } catch { /* ignore */ }
    }
    rec.held = []
  }
}

export function sfzRoute(nodeId: string, wired: boolean) {
  return routeChannel(nodeId, recs.get(nodeId)?.instrument ?? null, wired)
}

export function sfzError(nodeId: string): string | null {
  return recs.get(nodeId)?.error ?? null
}

defineLifecycle({
  label: 'sfz-instrument',
  gc: (valid) => {
    let removed = false
    for (const id of [...picked.keys()]) if (!valid.has(id)) picked.delete(id)
    // Forget the files of folders no node uses any more.
    const inUse = new Set([...picked.values()].map((f) => f.source))
    for (const source of [...folders.keys()]) if (!inUse.has(source)) folders.delete(source)
    for (const [id, rec] of [...recs]) {
      if (valid.has(id)) continue
      retire(rec)
      releaseDirectPorts(id)
      recs.delete(id)
      removed = true
    }
    if (removed) releaseKernelIfIdle()
  },
  disposeAll: () => {
    for (const [id, rec] of recs) {
      retire(rec)
      releaseDirectPorts(id)
    }
    recs.clear()
    registered = new Set()
    registeredGen = -1
  },
})

/** Tests: a fresh page (nodes, instruments, picked folders, the banks sent). */
export function __resetSfzForTest(): void {
  recs.clear()
  cache.clear()
  picked.clear()
  folders.clear()
  seq = 0
  folderSeq = 0
  registered = new Set()
  registeredGen = -1
}
