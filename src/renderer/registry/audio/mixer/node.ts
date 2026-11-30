import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ControlDefinition, NodeDefinition, UIWidget } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { audible, levelToDb, type ChannelSettings } from './logic'
import { setParam } from '../shared'

const CHANNELS = ['a', 'b', 'c', 'd'] as const

interface Strip {
  panVol: Tone.PanVol
  meter: Tone.Meter
  /** The upstream node wired into this strip, to rewire when it changes. */
  source: Tone.ToneAudioNode | null
}

interface MixerState {
  strips: Strip[]
  out: Tone.Gain
}

function disconnectSource(strip: Strip): void {
  if (!strip.source) return
  try {
    strip.source.disconnect(strip.panVol)
  } catch {
    /* already disconnected */
  }
  strip.source = null
}

/** Per node; its Tone nodes go, and upstream nodes are unwired from it, on Stop and delete. */
export const mixerState = defineNodeState<MixerState>({
  label: 'mixer',
  dispose: (s) => {
    for (const strip of s.strips) {
      disconnectSource(strip)
      strip.panVol.dispose()
      strip.meter.dispose()
    }
    s.out.dispose()
  },
})

const channelControls = (ch: string, n: number): ControlDefinition[] => [
  { id: `level_${ch}`, type: 'slider', label: `Level ${n}`, default: 0.8, props: { min: 0, max: 1.5, step: 0.01 } },
  { id: `pan_${ch}`, type: 'slider', label: `Pan ${n}`, default: 0, description: '−1 left, 0 centre, 1 right', props: { min: -1, max: 1, step: 0.01 } },
  { id: `mute_${ch}`, type: 'toggle', label: `Mute ${n}`, default: false },
  { id: `solo_${ch}`, type: 'toggle', label: `Solo ${n}`, default: false },
]

const stripRow = (ch: string, n: number): { label: string; inline: boolean; widgets: UIWidget[] } => ({
  label: `${n}`,
  inline: true,
  widgets: [
    { type: 'knob', bind: `level_${ch}`, label: 'Level', props: { min: 0, max: 1.5, step: 0.01 } },
    { type: 'knob', bind: `pan_${ch}`, label: 'Pan', props: { min: -1, max: 1, step: 0.01 } },
    { type: 'toggle', bind: `mute_${ch}`, label: 'M' },
    { type: 'toggle', bind: `solo_${ch}`, label: 'S' },
  ],
})

const definition: NodeDefinition = {
  id: 'mixer',
  name: 'Mixer',
  version: '1.0.0',
  category: 'audio',
  description: 'Mixes up to four sounds, each with its own level, pan, mute and solo.',
  icon: 'sliders-vertical',
  platforms: ['web', 'electron'],
  inputs: CHANNELS.map((ch, i) => ({ id: ch, type: 'audio' as const, label: `In ${i + 1}` })),
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'levels', type: 'array', label: 'Levels', description: 'Each channel\'s level after its fader, 0–1' },
  ],
  controls: [
    ...CHANNELS.flatMap((ch, i) => channelControls(ch, i + 1)),
    { id: 'master', type: 'slider', label: 'Master', default: 1, props: { min: 0, max: 1.5, step: 0.01 } },
  ],
  ui: {
    rows: [
      ...CHANNELS.map((ch, i) => stripRow(ch, i + 1)),
      { widgets: [{ type: 'slider', bind: 'master', label: 'Master' }] },
    ],
  },
  tags: ['mixer', 'mix', 'channel', 'pan', 'mute', 'solo', 'bus', 'sum', 'matrix~', 'mixer chop', 'console'],
  info: {
    overview:
      'Combines up to four sounds into one. Each channel has a level (1 = unchanged), a pan from left to right, mute, and solo: soloing a channel silences the ones that aren\'t soloed, in this mixer only. Levels outputs each channel\'s level after its fader, for meters or visuals.',
    tips: [
      'Mix drums, bass and a pad here, then send the result to Audio Output or a Reverb.',
      'Expose the levels to the Control Panel for a live mixing desk.',
      'Levels into a visual makes each instrument drive its own shape.',
    ],
    pairsWith: ['audio-output', 'reverb', 'bellows-instrument', 'audio-analyzer'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const s = mixerState.getOrCreate(ctx.nodeId, () => {
    const out = new Tone.Gain(1)
    const strips = CHANNELS.map(() => {
      const panVol = new Tone.PanVol(0, 0)
      const meter = new Tone.Meter({ normalRange: true, smoothing: 0.8 })
      panVol.connect(out)
      panVol.connect(meter)
      return { panVol, meter, source: null }
    })
    return { strips, out }
  })

  const settings: ChannelSettings[] = CHANNELS.map((ch) => ({
    level: ctx.num(`level_${ch}`, 0.8),
    pan: ctx.num(`pan_${ch}`, 0),
    mute: ctx.bool(`mute_${ch}`, false),
    solo: ctx.bool(`solo_${ch}`, false),
  }))
  const heard = audible(settings)

  const levels = CHANNELS.map((ch, i) => {
    const strip = s.strips[i]
    const source = (ctx.inputs.get(ch) as Tone.ToneAudioNode | null | undefined) ?? null
    if (source !== strip.source) {
      disconnectSource(strip)
      if (source) {
        source.connect(strip.panVol)
        strip.source = source
      }
    }
    const c = settings[i]
    const db = heard[i] ? levelToDb(c.level) : -Infinity
    // setParam remembers what it wrote: reading .value back goes through dB→gain→dB and rarely
    // matches exactly, which made every frame write (and cancel scheduled values) again.
    setParam(strip.panVol.volume, db)
    setParam(strip.panVol.pan, Math.max(-1, Math.min(1, c.pan)))
    const v = strip.meter.getValue()
    return typeof v === 'number' ? v : (v[0] ?? 0)
  })
  const master = Math.max(0, ctx.num('master', 1))
  if (s.out.gain.value !== master) s.out.gain.value = master

  return new Map<string, unknown>([['audio', s.out], ['levels', levels]])
}

export default defineNode({ definition, executor })
