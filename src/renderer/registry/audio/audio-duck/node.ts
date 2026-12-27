import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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

export default defineNode({ definition })
