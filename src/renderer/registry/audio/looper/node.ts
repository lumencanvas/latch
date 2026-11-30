import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { createLooper, type Looper } from '@/services/audio/looper'
import { barSecondsFrom, nextAction, type LooperTrigger } from './logic'

interface LooperState {
  looper: Looper | null
  starting: boolean
  error: string | null
  lastBarAt: number
  barSeconds: number
  maxSeconds: number
}

/** Per node; the worklet and its buffer are freed on Stop and delete. */
export const looperState = defineNodeState<LooperState>({
  label: 'looper',
  dispose: (s) => {
    s.looper?.dispose()
    s.looper = null
  },
})

const definition: NodeDefinition = {
  id: 'looper',
  name: 'Looper',
  version: '1.0.0',
  category: 'audio',
  description: 'Records a loop from a sound, then plays it and layers more on top.',
  icon: 'repeat-2',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'record', type: 'trigger', label: 'Record', description: 'Start the first take, end it, then switch overdub on and off' },
    { id: 'overdub', type: 'trigger', label: 'Overdub', description: 'Layer what comes in on top of the loop (again to stop layering)' },
    { id: 'play', type: 'trigger', label: 'Play/Stop' },
    { id: 'clear', type: 'trigger', label: 'Clear' },
    { id: 'bar', type: 'trigger', label: 'Bar', description: 'A Metronome\'s Bar: the first take is snapped to whole bars' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'state', type: 'string', label: 'State', description: 'empty, recording, playing, overdubbing or stopped' },
    { id: 'length', type: 'number', label: 'Length', description: 'Loop length in seconds' },
    { id: 'position', type: 'number', label: 'Position', description: 'Where the loop is, 0–1' },
  ],
  controls: [
    { id: 'maxSeconds', type: 'number', label: 'Longest loop (s)', default: 60, description: 'Memory set aside for the loop (applies to a new looper: Stop and Play)', props: { min: 1, max: 300, step: 1 } },
  ],
  tags: ['looper', 'loop', 'overdub', 'record', 'layer', 'loop station', 'groove~', 'karma~', 'live looping'],
  info: {
    overview:
      'A live looper. Fire Record to start the first take and again to end it: that sets the loop\'s length, and it starts playing. Overdub layers whatever comes in on top as it plays; Play/Stop pauses it; Clear empties it. Wire a Metronome\'s Bar into Bar and the first take snaps to whole bars, so loops stay in time. Record also toggles overdub once a loop exists, for a one-button pedal.',
    tips: [
      'A Keyboard key or a MIDI pedal into Record makes a one-button loop pedal.',
      'Wire a Metronome\'s Bar so loops line up with the beat.',
      'Several loopers on a Mixer give separate layers you can mute.',
    ],
    pairsWith: ['metronome', 'mixer', 'audio-input', 'bellows-instrument'],
  },
}

const TRIGGERS: LooperTrigger[] = ['clear', 'record', 'overdub', 'play']

const executor = (ctx: ExecutionContext) => {
  const s = looperState.getOrCreate(ctx.nodeId, () => ({ looper: null, starting: false, error: null, lastBarAt: 0, barSeconds: 0, maxSeconds: 60 }))
  if (!s.looper && !s.starting) {
    s.starting = true
    s.maxSeconds = Math.max(1, Math.min(300, ctx.num('maxSeconds', 60)))
    createLooper(s.maxSeconds).then(
      (l) => {
        s.starting = false
        if (looperState.get(ctx.nodeId) !== s) l.dispose() // stopped while it started
        else s.looper = l
      },
      () => {
        s.starting = false
        s.error = "audio hasn't started: play something first"
      },
    )
  }

  if (ctx.trig('bar')) {
    const now = performance.now()
    if (s.lastBarAt) s.barSeconds = barSecondsFrom(now - s.lastBarAt) || s.barSeconds
    s.lastBarAt = now
  }
  // A bar length older than a few bars means the metronome went away.
  const barSeconds = s.barSeconds && performance.now() - s.lastBarAt < s.barSeconds * 4000 ? s.barSeconds : 0

  const l = s.looper
  if (l) {
    l.setInput((ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null)
    for (const t of TRIGGERS) {
      if (!ctx.trig(t)) continue
      const action = nextAction(l.status().mode, t)
      if (action === 'close') l.close(barSeconds)
      else if (action) l[action]()
    }
  }
  const st = l?.status()
  return new Map<string, unknown>([
    ['audio', l?.output ?? null],
    ['state', st?.mode ?? (s.error ? 'unavailable' : 'starting')],
    ['length', st?.length ?? 0],
    ['position', st?.position ?? 0],
    ['_error', s.error],
  ])
}

export default defineNode({ definition, executor })
