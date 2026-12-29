import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { takePress } from '@/engine/nodePresses'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { assetStorageManager } from '@/services/assets'
import { fileNameFor, saveFile } from '@/services/capture/recorder'
import { listenMidi, midiSupported, type MidiListener } from '@/services/midi/midi'
import { SongRecorder } from '../../services/midi/midiFile'
import declaration, { DEFAULT_NAME } from '@/registry/connectivity/midi-file-recorder/node'

interface RecorderState {
  /** The device listened to ('' = every input; null = not listening). */
  device: string | null
  listener: MidiListener | null
  take: SongRecorder | null
  last: { blob: Blob; name: string } | null
  lastName: string
  doneNext: boolean
  status: string
  /** The wired note being held through Gate, if any. */
  gateNote: number | null
  recordHigh: boolean
  stopHigh: boolean
  controls: { get: (k: string) => unknown } | null
}

const freshState = (): RecorderState => ({
  device: null, listener: null, take: null, last: null, lastName: '', doneNext: false, status: 'ready',
  gateNote: null, recordHigh: false, stopHigh: false, controls: null,
})

function settings(s: RecorderState) {
  const get = (k: string) => s.controls?.get(k)
  const num = (k: string, d: number) => (typeof get(k) === 'number' && Number.isFinite(get(k)) ? (get(k) as number) : d)
  return {
    bpm: Math.max(20, Math.min(300, num('bpm', 120))),
    name: typeof get('filename') === 'string' ? (get('filename') as string) : DEFAULT_NAME,
    autoDownload: get('autoDownload') !== false,
    toAssets: get('toAssets') === true,
  }
}

function startTake(s: RecorderState): void {
  if (s.take) return
  s.take = new SongRecorder(performance.now())
  s.gateNote = null
  s.status = 'recording'
}

/** End the take: write the .mid, then download it and/or add it to the assets. */
async function finish(s: RecorderState, take: SongRecorder, c: ReturnType<typeof settings>): Promise<void> {
  const end = performance.now()
  try {
    if (!take.events.length) {
      s.status = 'nothing played: no file made'
      return
    }
    const name = fileNameFor(c.name, 'mid')
    const blob = await take.write(c.bpm, end, name.replace(/\.mid$/, ''))
    s.last = { blob, name }
    s.lastName = name
    const done: string[] = []
    if (c.autoDownload) { saveFile(blob, name); done.push('saved') }
    if (c.toAssets) {
      await assetStorageManager.uploadAsset(new File([blob], name, { type: 'audio/midi' }))
      done.push('added to assets')
    }
    s.status = done.length ? `${name}: ${done.join(', ')}` : `recorded ${name}: press Save`
  } catch (err) {
    s.status = `failed: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    s.doneNext = true
  }
}

function stopTake(s: RecorderState, c: ReturnType<typeof settings>): Promise<void> {
  const take = s.take
  s.take = null
  return take ? finish(s, take, c) : Promise.resolve()
}

/** A take in progress is finished and saved on Stop and when the node is deleted. */
export const midiRecorderState = defineNodeState<RecorderState>({
  label: 'midi-file-recorder',
  dispose: (s) => {
    s.listener?.close()
    s.listener = null
    if (s.take) void stopTake(s, settings(s))
  },
})

const isHigh = (v: unknown) => v === true || (typeof v === 'number' && v > 0)

const executor = (ctx: ExecutionContext) => {
  const s = midiRecorderState.getOrCreate(ctx.nodeId, freshState)
  s.controls = ctx.controls
  const now = performance.now()

  // Listen to the device (every input when none is chosen) while the source includes MIDI.
  const device = ctx.str('source', 'midi') === 'midi' && midiSupported() ? ctx.str('inDevice', '') : null
  if (device !== s.device) {
    s.listener?.close()
    s.listener = device === null ? null : listenMidi(device, (m, at) => {
      // The event's own time (when it arrived), never later than now; now when it has none.
      const t = performance.now()
      s.take?.add(m, at > 0 ? Math.min(at, t) : t)
    })
    s.device = device
  }

  const recordIn = isHigh(ctx.inputs.get('record'))
  const stopIn = isHigh(ctx.inputs.get('stop'))
  const record = takePress(ctx.nodeId, 'record')
  const stop = takePress(ctx.nodeId, 'stop')
  if (record || (recordIn && !s.recordHigh)) startTake(s)
  if ((stop || (stopIn && !s.stopHigh)) && s.take) {
    if (s.gateNote !== null) s.take.add({ type: 'noteoff', channel: 0, note: s.gateNote, velocity: 0 }, now)
    s.gateNote = null
    void stopTake(s, settings(s))
  }
  s.recordHigh = recordIn
  s.stopHigh = stopIn
  if (takePress(ctx.nodeId, 'save')) {
    if (s.last) saveFile(s.last.blob, s.last.name)
    s.status = s.last ? `${s.last.name}: saved` : 'nothing recorded yet'
  }

  // Wired notes: Gate on starts Note, off (or a new note while held) ends it.
  if (s.take) {
    const gate = isHigh(ctx.inputs.get('gate'))
    const note = Math.max(0, Math.min(127, Math.round(ctx.num('note', 60))))
    const vRaw = ctx.inputs.has('velocity') ? ctx.num('velocity', 0.8) : 0.8
    const velocity = Math.max(1, Math.min(127, Math.round(vRaw > 1 ? vRaw : vRaw * 127)))
    if (s.gateNote !== null && (!gate || note !== s.gateNote)) {
      s.take.add({ type: 'noteoff', channel: 0, note: s.gateNote, velocity: 0 }, now)
      s.gateNote = null
    }
    if (gate && s.gateNote === null) {
      s.take.add({ type: 'noteon', channel: 0, note, velocity }, now)
      s.gateNote = note
    }
  }

  const done = s.doneNext
  s.doneNext = false
  const out = new Map<string, unknown>([
    ['recording', !!s.take],
    ['seconds', s.take ? (now - s.take.startedAt) / 1000 : 0],
    ['events', s.take?.events.length ?? 0],
    ['file', s.lastName],
    ['done', done ? TRIGGER : 0],
    ['status', s.status],
  ])
  if (s.listener?.error) out.set('_error', s.listener.error)
  return out
}

export default defineNode({ ...declaration, executor })
