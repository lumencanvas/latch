import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { audible, levelToDb, type ChannelSettings } from './mixer/logic'
import { setParam } from '@/services/audio/params'
import declaration, { CHANNELS } from '@/registry/audio/mixer/node'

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
  setParam(s.out.gain, master)

  return new Map<string, unknown>([['audio', s.out], ['levels', levels]])
}

export default defineNode({ ...declaration, executor })
