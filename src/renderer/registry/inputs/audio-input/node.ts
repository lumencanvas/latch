import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'audio-input',
  name: 'Audio Input',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['audio'],
  description: 'Capture audio from microphone',
  icon: 'mic',
  platforms: ['web', 'electron'],
  // Self-captures the mic via getUserMedia (same capability as webcam), so it
  // warns when media capture is unavailable instead of failing silently.
  requires: ['camera'],
  inputs: [],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'level', type: 'number', label: 'Level' },
    { id: 'beat', type: 'trigger', label: 'Beat' },
  ],
  controls: [
    {
      id: 'source',
      type: 'select',
      label: 'Source',
      default: 'default',
      props: { deviceType: 'audio-input' },
    },
  ],
  tags: ['audio input', 'microphone', 'mic', 'line in', 'capture', 'source'],
  info: {
    overview: 'Listens to a microphone or another of the system\'s audio inputs. Audio is the sound itself, Level how loud it is in dB, and Beat fires on each beat of the bass. Source picks which input to hear; two of these nodes with different Sources hear two at once. The input is let go of when the flow stops.',
    tips: [
      'Wire Beat to a Counter or Toggle for patches that follow the rhythm. For the tempo, or to set how easily a beat is found, use Beat Detect on Audio.',
      'Level is in dB: 0 is as loud as it gets, and quiet is far below it. Map Range turns it into a range another node wants.',
      'The names of the inputs show in Source once the browser has let LATCH listen.',
    ],
    pairsWith: ['audio-analyzer', 'beat-detect', 'gain', 'filter'],
  },
}

export default defineNode({ definition })
