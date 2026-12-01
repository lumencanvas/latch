import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { holdEngineAwake } from '@/services/engineAwake'
import { ClockFollower, ClockSender, PPQN } from '@/services/midi/clock'
import { listenMidi, midiSender, midiSupported, type MidiListener, type MidiSender } from '@/services/midi/midi'

interface ClockState {
  mode: string
  device: string | null
  out: MidiSender | null
  listener: MidiListener | null
  sender: ClockSender
  follower: ClockFollower
  /** Engine hold while sending (a hidden window must not stop the clock), and one being taken. */
  release: (() => void) | null
  holding: boolean
  autoStarted: boolean
  startHigh: boolean
  stopHigh: boolean
  beats: number
  seenBeat: number
  seenStarts: number
  seenStops: number
}

function letGo(st: ClockState): void {
  st.release?.()
  st.release = null
  st.holding = false
}

/** Stop the clock, dropping queued ticks where the port can (Stop waits for a delayed Start). */
function stopSending(st: ClockState): void {
  if (!st.sender.running) return
  if (st.out?.clear()) st.sender.cleared()
  for (const m of st.sender.stop(performance.now())) st.out?.send(m.bytes, m.at)
}

const state = defineNodeState<ClockState>({
  label: 'midi-clock',
  dispose: (st) => {
    // Tell the devices following us that the clock stopped.
    stopSending(st)
    st.out?.close()
    st.listener?.close()
    letGo(st)
  },
})

const SEND = { mode: 'send' }

const definition: NodeDefinition = {
  id: 'midi-clock',
  name: 'MIDI Clock',
  version: '1.0.0',
  category: 'timing',
  alsoIn: ['connectivity'],
  description: 'Follows the tempo and transport of a DAW or drum machine over MIDI, or sends them.',
  icon: 'metronome',
  platforms: ['web', 'electron'],
  requires: ['midi'],
  inputs: [
    { id: 'bpm', type: 'number', label: 'BPM', description: 'Overrides the BPM control', when: SEND },
    { id: 'start', type: 'trigger', label: 'Start', description: 'Starts the clock from the top', when: SEND },
    { id: 'stop', type: 'trigger', label: 'Stop', when: SEND },
  ],
  outputs: [
    { id: 'bpm', type: 'number', label: 'BPM', description: 'Following: measured from the clock; sending: what it sends' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'beat', type: 'trigger', label: 'Beat', description: 'Every quarter note' },
    { id: 'beatNum', type: 'number', label: 'Beat #', description: 'Quarter notes since Start' },
    { id: 'phase', type: 'number', label: 'Phase', description: 'How far through the beat, 0–1 (following)' },
    { id: 'started', type: 'trigger', label: 'Started', description: 'Fires on Start or Continue' },
    { id: 'stopped', type: 'trigger', label: 'Stopped' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Clock', default: 'follow', description: 'Follow another device, or be the clock',
      props: { options: [{ value: 'follow', label: 'Follow incoming clock' }, { value: 'send', label: 'Send clock' }] },
    },
    { id: 'inDevice', type: 'select', label: 'From', default: '', description: 'Which device sends the clock', when: { mode: 'follow' }, props: { deviceType: 'midi-input' } },
    { id: 'outDevice', type: 'select', label: 'To', default: '', description: 'Which device receives the clock', when: SEND, props: { deviceType: 'midi-output' } },
    { id: 'bpm', type: 'number', label: 'BPM', default: 120, when: SEND, props: { min: 20, max: 300, step: 0.1 } },
    { id: 'autoStart', type: 'toggle', label: 'Start on Play', default: true, description: 'Send Start as soon as the flow plays', when: SEND },
  ],
  tags: ['midi', 'clock', 'sync', 'tempo', 'bpm', 'transport', 'start', 'stop', 'beat clock', 'midi sync', 'ableton', 'daw', 'drum machine', 'sequencer'],
  info: {
    overview: 'Keeps LATCH in time with other music gear and software. Follow incoming clock gives the tempo (BPM), whether it is playing, and a Beat trigger on every quarter note, from a DAW, drum machine or DJ software sending MIDI clock. Send clock makes LATCH the clock: it sends 24 ticks per beat at its BPM, plus Start and Stop, scheduled ahead so the timing stays steady.',
    tips: [
      'Following: BPM, Started and Stopped into a Metronome\'s BPM, Start and Stop keep every LATCH pattern in time with the DAW.',
      'Beat and Phase drive visuals on the beat; Beat # counts bars with a Modulo of 4.',
      'Sending keeps running with the window hidden, so an installation can clock hardware.',
      'In most DAWs, turn on "Send MIDI clock" (or Sync) for the port LATCH listens to.',
    ],
    pairsWith: ['metronome', 'midi-input', 'midi-output', 'step-sequencer', 'modulo'],
  },
}

const isHigh = (v: unknown) => v === true || (typeof v === 'number' && v > 0)

const executor = (ctx: ExecutionContext) => {
  const st = state.getOrCreate(ctx.nodeId, () => ({
    mode: '', device: null, out: null, listener: null, sender: new ClockSender(), follower: new ClockFollower(),
    release: null, holding: false, autoStarted: false, startHigh: false, stopHigh: false, beats: 0, seenBeat: 0, seenStarts: 0, seenStops: 0,
  }))
  const now = performance.now()
  const mode = ctx.str('mode', 'follow') === 'send' ? 'send' : 'follow'
  const device = ctx.str(mode === 'send' ? 'outDevice' : 'inDevice', '')
  if (mode !== st.mode || device !== st.device) {
    stopSending(st)
    st.out?.close()
    st.listener?.close()
    st.out = null
    st.listener = null
    letGo(st)
    st.follower = new ClockFollower()
    st.autoStarted = false
    st.beats = 0
    st.seenBeat = 0
    st.seenStarts = 0
    st.seenStops = 0
    if (midiSupported()) {
      if (mode === 'send') st.out = midiSender(device)
      else {
        const follower = st.follower
        st.listener = listenMidi(device, (m, at) => follower.receive(m, at))
      }
    }
    st.mode = mode
    st.device = device
  }

  let beat = false
  let started = false
  let stopped = false
  let bpm: number
  let playing: boolean
  let beatNum: number
  let phase = 0

  if (mode === 'send') {
    const s = st.sender
    s.bpm = Math.max(20, Math.min(300, ctx.num('bpm', 120)))
    const startIn = isHigh(ctx.inputs.get('start'))
    const stopIn = isHigh(ctx.inputs.get('stop'))
    const send = (msgs: Array<{ bytes: number[]; at?: number }>) => { for (const m of msgs) st.out?.send(m.bytes, m.at) }
    // Start on Play waits for the port: MIDI access arrives a moment later, and a Start sent into
    // nothing would leave the device receiving ticks without ever having been started.
    const autoStart = !st.autoStarted && ctx.bool('autoStart', true) && !!st.out?.name
    if ((startIn && !st.startHigh) || autoStart) {
      // Ticks already queued for the old run must not reach the device after the new Start.
      send(s.start(now, st.out?.clear() ?? false))
      st.autoStarted = true
      st.beats = 0
      started = true
    }
    if (stopIn && !st.stopHigh && s.running) {
      stopSending(st)
      stopped = true
    }
    if (st.out?.name || !ctx.bool('autoStart', true)) st.autoStarted = true // starts by itself only once
    st.startHigh = startIn
    st.stopHigh = stopIn
    send(s.schedule(now))
    const reached = s.beatsReached(now)
    if (reached > 0) { beat = true; st.beats += reached }
    // A running clock holds the engine awake, so a hidden window keeps sending.
    if (s.running && !st.release && !st.holding) {
      st.holding = true
      void holdEngineAwake('MIDI clock').then((release) => {
        if (st.holding && st.sender.running) st.release = release
        else release()
      }, () => { st.holding = false })
    } else if (!s.running && (st.release || st.holding)) letGo(st)
    bpm = s.bpm
    playing = s.running
    beatNum = Math.max(0, st.beats - 1)
  } else {
    const f = st.follower
    if (f.starts > st.seenStarts) { started = true; st.seenStarts = f.starts }
    if (f.stops > st.seenStops) { stopped = true; st.seenStops = f.stops }
    const whole = Math.floor(f.ticks / PPQN)
    if (f.playing && (whole !== st.seenBeat || started)) beat = true // Start is the first downbeat
    st.seenBeat = whole
    bpm = f.bpm
    playing = f.playing
    beatNum = whole
    phase = (f.ticks % PPQN) / PPQN
  }

  const out = new Map<string, unknown>([
    ['bpm', bpm],
    ['playing', playing],
    ['beat', beat ? TRIGGER : 0],
    ['beatNum', beatNum],
    ['phase', phase],
    ['started', started ? TRIGGER : 0],
    ['stopped', stopped ? TRIGGER : 0],
  ])
  const error = !midiSupported() ? 'Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app' : (st.out?.error || st.listener?.error)
  if (error) out.set('_error', error)
  return out
}

export default defineNode({ definition, executor })
