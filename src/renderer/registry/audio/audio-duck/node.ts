import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { setProp } from '../shared'
import { duckAmount, duckGain } from './logic'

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

const definition: NodeDefinition = {
  id: 'audio-duck',
  name: 'Duck',
  version: '1.0.0',
  category: 'audio',
  description: 'Sidechain ducking: the music drops while another sound (a voice, a kick) plays.',
  icon: 'chevrons-down',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio', description: 'The music to duck' },
    { id: 'key', type: 'audio', label: 'Key', description: 'The sound that pushes the music down (sidechain)' },
    { id: 'depth', type: 'number', label: 'Depth', description: 'Overrides the Depth control, 0–1' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How far it is ducked now, 0–1' },
  ],
  controls: [
    { id: 'depth', type: 'slider', label: 'Depth', default: 0.75, description: 'How far the music drops: 0.5 halves it, 1 silences it', props: { min: 0, max: 1, step: 0.01 } },
    { id: 'threshold', type: 'slider', label: 'Threshold (dB)', default: -30, description: 'How loud the key must be to start ducking; the full depth is 12 dB above', props: { min: -60, max: 0, step: 1 } },
    { id: 'release', type: 'slider', label: 'Release (s)', default: 0.2, description: 'How smoothly it follows the key: longer comes back slower', props: { min: 0.01, max: 2, step: 0.01 } },
  ],
  tags: ['duck', 'ducking', 'sidechain', 'side-chain', 'pump', 'compressor', 'voice over', 'podcast', 'dynamics', 'audio', 'effect'],
  info: {
    overview:
      'Turns the music down while another sound plays, and back up when it stops: a voice over a backing track, a DJ talking over a mix, or a kick drum that makes pads pump. Wire the music into Audio and the sound that should win into Key. Depth is how far the music drops, Threshold how loud the key must be, Release how quickly the music comes back.',
    tips: [
      'For a voice over music, Depth 0.6–0.8 and Release 0.3 keep it natural.',
      'For the pumping dance sound, key it with a kick, Depth 0.9 and Release 0.15.',
      'Amount tells you how far it is ducked: wire it into a visual to make it pulse with the key.',
      'The key is only listened to: send it to an Audio Output too if you want to hear it.',
    ],
    pairsWith: ['audio-input', 'audio-output', 'audio-compressor', 'mixer', 'bellows-speak'],
  },
}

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

export default defineNode({ definition, executor })
