import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { disposeTapSlot, ensureTapped, newTapSlot, type TapSlot } from '@/services/audio/tap'
import type { KeyDetector } from '@/services/audio/analysis'

/** Per node: its tap and key detector, freed on Stop and delete. */
export const keyState = defineNodeState<TapSlot<KeyDetector>>({ label: 'key-detect', dispose: disposeTapSlot })

const definition: NodeDefinition = {
  id: 'key-detect',
  name: 'Key Detect',
  version: '1.0.0',
  category: 'audio',
  description: 'Hears what key a sound or song is in. Unlike Chord Detect it listens to audio, not note numbers.',
  icon: 'key-round',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Forget what it has heard and start over' },
  ],
  outputs: [
    { id: 'key', type: 'string', label: 'Key', description: 'The tonic: C, C#, D … B (empty until it has heard enough)' },
    { id: 'scale', type: 'string', label: 'Scale', description: 'major or minor' },
    { id: 'confidence', type: 'number', label: 'Confidence', description: 'How clearly it matches, 0–1' },
    { id: 'keyNumber', type: 'number', label: 'Key #', description: 'The tonic as 0 (C) to 11 (B), −1 when unknown; add 60 for a MIDI note' },
  ],
  controls: [
    { id: 'window', type: 'number', label: 'Listen over (s)', default: 10, description: 'How much recent sound the estimate weighs: longer is steadier, shorter follows key changes', props: { min: 1, max: 120, step: 1 } },
  ],
  tags: ['key', 'key detection', 'tonality', 'scale', 'chroma', 'krumhansl', 'harmony', 'music analysis'],
  info: {
    overview:
      'Listens to audio and estimates its musical key: the tonic (C to B) and whether it is major or minor, with a confidence. It collects which pitch classes sound over the last few seconds (chroma) and matches them against major and minor key profiles. Chord Detect, by contrast, names the chord from note numbers you give it.',
    tips: [
      'Key # + 60 into a synth or Scale Quantize keeps generated notes in the song\'s key.',
      'Shorten "Listen over" for music that modulates; lengthen it for a steady read.',
      'Related keys share notes, so a single held chord can read as a neighbour (a G chord alone may say B minor or E minor): it is surest on a melody or a whole passage.',
    ],
    pairsWith: ['audio-input', 'audio-player', 'scale-quantize', 'chord-detect'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const slot = keyState.getOrCreate(ctx.nodeId, newTapSlot)
  const ready = ensureTapped(slot, async (rate) => new (await import('@/services/audio/analysis')).KeyDetector(rate))
  if (ready) {
    ready.tap.setSource((ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null)
    if (ctx.trig('reset')) ready.analyzer.reset()
    const frames = ready.tap.drain((l, r) => ready.analyzer.push(l, r))
    ready.analyzer.update(frames / ready.tap.sampleRate, Math.max(1, Math.min(120, ctx.num('window', 10))))
  }
  const v = ready?.analyzer.values() ?? { key: '', scale: '', confidence: 0, keyNumber: -1 }
  return new Map<string, unknown>([
    ['key', v.key],
    ['scale', v.scale],
    ['confidence', v.confidence],
    ['keyNumber', v.keyNumber],
    ['_error', slot.error],
  ])
}

export default defineNode({ definition, executor })
