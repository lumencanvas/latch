import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { assetStorageManager } from '@/services/assets'
import { fileNameFor, saveFile } from '@/services/capture/recorder'
import { listenMidi, midiSupported, type MidiListener } from '@/services/midi/midi'
import { SongRecorder } from '@/services/midi/midiFile'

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

const DEFAULT_NAME = 'latch-midi-{date}-{time}'

const freshState = (): RecorderState => ({
  device: null, listener: null, take: null, last: null, lastName: '', doneNext: false, status: 'ready',
  gateNote: null, recordHigh: false, stopHigh: false, controls: null,
})

function settings(s: RecorderState, given?: Readonly<Record<string, unknown>>) {
  const get = (k: string) => (given && k in given ? given[k] : s.controls?.get(k))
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

const definition: NodeDefinition = {
  id: 'midi-file-recorder',
  name: 'MIDI File Recorder',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['outputs'],
  description: 'Records what you play on a MIDI controller, or notes from the flow, to a MIDI file (.mid).',
  icon: 'disc',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'A note from the flow, recorded while Gate is on (0–127)' },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1 (or 1–127); 0.8 when not wired' },
    { id: 'gate', type: 'boolean', label: 'Gate', description: 'Holds Note: on starts it, off ends it' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds' },
    { id: 'events', type: 'number', label: 'Events', description: 'Notes and controller moves recorded so far' },
    { id: 'file', type: 'string', label: 'File', description: 'The last file\'s name' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been written' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'source', type: 'select', label: 'Record', default: 'midi', description: 'A MIDI controller, or only the notes wired in',
      props: { options: [{ value: 'midi', label: 'MIDI input and wired notes' }, { value: 'wired', label: 'Wired notes only' }] },
    },
    { id: 'inDevice', type: 'select', label: 'From', default: '', description: 'Which MIDI device to record', when: { source: 'midi' }, props: { deviceType: 'midi-input' } },
    { id: 'bpm', type: 'number', label: 'BPM', default: 120, description: 'The tempo written in the file, so beats line up in a DAW', props: { min: 20, max: 300, step: 0.1 } },
    { id: 'filename', type: 'text', label: 'File Name', default: DEFAULT_NAME, description: '{date} and {time} are filled in; .mid is added' },
    { id: 'autoDownload', type: 'toggle', label: 'Auto-download', default: true, description: 'Save each take when it ends; off keeps it until you press Save' },
    { id: 'toAssets', type: 'toggle', label: 'Add to Assets', default: false, description: 'Also keep each take in the asset library (a MIDI File Player can then play it)' },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'button', bind: 'record', label: 'Record' },
          { type: 'button', bind: 'stop', label: 'Stop' },
          { type: 'button', bind: 'save', label: 'Save' },
        ],
      },
      { widgets: [{ type: 'select', bind: 'source', label: 'Record' }] },
      { when: { source: 'midi' }, widgets: [{ type: 'select', bind: 'inDevice', label: 'From' }] },
      { widgets: [{ type: 'number', bind: 'bpm', label: 'BPM' }] },
      { widgets: [{ type: 'toggle', bind: 'toAssets', label: 'Add to Assets' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['midi', 'midi file', '.mid', 'smf', 'record', 'recording', 'capture', 'export', 'sequencer', 'midi recorder', 'daw', 'performance'],
  info: {
    overview: 'Records a performance to a Standard MIDI File (.mid): what you play on a MIDI controller (notes, knobs, pitch bend, aftertouch), and notes from the flow through Note and Gate (a generative melody, a sequencer). Record and Stop with the buttons or triggers; the take is written when it ends (also on Stop of the flow, or deleting the node) and downloaded, kept for Save, or added to your assets. Open it in any DAW, or play it back with MIDI File Player.',
    tips: [
      'Wire a Melody Walk or Arpeggiator\'s Note and Gate in to keep a generative take you liked.',
      'Set BPM to the tempo you played at so the notes land on the DAW\'s grid.',
      'Add to assets, then pick the file in a MIDI File Player to loop what you just played.',
    ],
    pairsWith: ['midi-input', 'midi-file-player', 'melody-walk', 'arpeggiator', 'step-sequencer'],
  },
}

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
  if (recordIn && !s.recordHigh) startTake(s)
  if (stopIn && !s.stopHigh && s.take) {
    if (s.gateNote !== null) s.take.add({ type: 'noteoff', channel: 0, note: s.gateNote, velocity: 0 }, now)
    s.gateNote = null
    void stopTake(s, settings(s))
  }
  s.recordHigh = recordIn
  s.stopHigh = stopIn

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

export default defineNode({
  definition,
  executor,
  actions: {
    record: (nodeId) => {
      const s = midiRecorderState.getOrCreate(nodeId, freshState)
      if (s.take) return 'Already recording'
      startTake(s)
      return 'Recording: play, then Stop'
    },
    stop: async (nodeId, controls) => {
      const s = midiRecorderState.get(nodeId)
      if (!s?.take) return 'Not recording'
      if (s.gateNote !== null) s.take.add({ type: 'noteoff', channel: 0, note: s.gateNote, velocity: 0 }, performance.now())
      s.gateNote = null
      await stopTake(s, settings(s, controls))
      return s.status
    },
    save: (nodeId) => {
      const s = midiRecorderState.get(nodeId)
      if (!s?.last) return 'Nothing recorded yet'
      saveFile(s.last.blob, s.last.name)
      return `Saved ${s.last.name}`
    },
  },
})
