import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { setProp } from '@/services/audio/params'
import { duckAmount, duckGain } from './audio-duck/logic'
import declaration from '@/registry/audio/audio-duck/node'

/**
 * Duck (sidechain, June Phase 5): the music drops while the key sound plays, and comes back when it
 * stops. A voice over music, a kick that makes the pads pump. Runs at audio rate: the key's envelope
 * (a Follower) shapes the music's gain through a curve, so it follows every syllable.
 */
interface DuckRig {
  gain: Tone.Gain
  follower: Tone.Follower
  shaper: Tone.WaveShaper
  meter: Tone.Meter
  /** Upstream nodes wired in, to rewire when they change. */
  audio: Tone.ToneAudioNode | null
  key: Tone.ToneAudioNode | null
  /** Depth and threshold the curve was drawn for. */
  curve: string
}

function unwire(from: Tone.ToneAudioNode | null, to: Tone.ToneAudioNode): void {
  if (!from) return
  try {
    from.disconnect(to)
  } catch {
    /* already disconnected */
  }
}

/** Per node; its Tone nodes go, and upstream nodes are unwired from it, on Stop and delete. */
export const duckState = defineNodeState<DuckRig>({
  label: 'audio-duck',
  dispose: (r) => {
    unwire(r.audio, r.gain)
    unwire(r.key, r.follower)
    r.shaper.dispose()
    r.follower.dispose()
    r.meter.dispose()
    r.gain.dispose()
  },
})

const executor = (ctx: ExecutionContext) => {
  const audio = (ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null
  const key = (ctx.inputs.get('key') as Tone.ToneAudioNode | null | undefined) ?? null
  const depth = Math.min(1, Math.max(0, ctx.num('depth', 0.75)))
  const threshold = Math.min(0, Math.max(-60, ctx.num('threshold', -30)))
  const release = Math.min(2, Math.max(0.01, ctx.num('release', 0.2)))

  let r = duckState.get(ctx.nodeId)
  if (!r) {
    const gain = new Tone.Gain(0) // its gain is the curve's output alone
    const follower = new Tone.Follower(release)
    const shaper = new Tone.WaveShaper((x) => duckGain(x, depth, threshold), 4096)
    const meter = new Tone.Meter({ normalRange: true, smoothing: 0.5 })
    follower.connect(shaper)
    follower.connect(meter)
    shaper.connect(gain.gain)
    r = { gain, follower, shaper, meter, audio: null, key: null, curve: `${depth}|${threshold}` }
    duckState.set(ctx.nodeId, r)
  }

  const curve = `${depth}|${threshold}`
  if (r.curve !== curve) {
    r.shaper.setMap((x) => duckGain(x, depth, threshold), 4096)
    r.curve = curve
  }
  setProp(r.follower, 'smoothing', release)

  if (r.audio !== audio) {
    unwire(r.audio, r.gain)
    audio?.connect(r.gain)
    r.audio = audio
  }
  if (r.key !== key) {
    unwire(r.key, r.follower)
    key?.connect(r.follower)
    r.key = key
  }

  const env = key ? Number(r.meter.getValue()) || 0 : 0
  return new Map<string, unknown>([
    ['audio', audio ? r.gain : null],
    ['amount', duckAmount(env, depth, threshold)],
  ])
}

export default defineNode({ ...declaration, executor })
