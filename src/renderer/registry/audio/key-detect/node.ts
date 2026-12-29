import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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
    { id: 'window', type: 'number', label: 'Listen Over (s)', default: 10, description: 'How much recent sound the estimate weighs: longer is steadier, shorter follows key changes', props: { min: 1, max: 120, step: 1 } },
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

export default defineNode({ definition })
