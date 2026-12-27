import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'audio-player',
  name: 'Audio Player / Sampler',
  version: '1.0.0',
  category: 'audio',
  alsoIn: ['inputs'],
  description: 'Plays a sound file, or records from an input, with loop points, reverse, scrubbing and pitch.',
  icon: 'play-circle',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL' },
    { id: 'play', type: 'trigger', label: 'Play' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'position', type: 'number', label: 'Position', description: 'Jump to this point, 0 = start, 1 = end (when it changes)' },
    { id: 'audio', type: 'audio', label: 'Record from', description: 'Sound to record into the player' },
    { id: 'record', type: 'trigger', label: 'Record', description: 'Starts recording from Record from; fire again (or Stop) to finish' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'duration', type: 'number', label: 'Duration' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'position', type: 'number', label: 'Position', description: 'Where playback is, 0–1' },
    { id: 'recording', type: 'boolean', label: 'Recording' },
  ],
  controls: [
    { id: 'url', type: 'text', label: 'URL', default: '' },
    { id: 'loop', type: 'toggle', label: 'Loop', default: false },
    { id: 'autoplay', type: 'toggle', label: 'Autoplay', default: false },
    { id: 'volume', type: 'slider', label: 'Volume (dB)', default: 0, props: { min: -40, max: 6, step: 1 } },
    { id: 'playbackRate', type: 'slider', label: 'Speed', default: 1, props: { min: 0.5, max: 2, step: 0.1 } },
    { id: 'pitch', type: 'slider', label: 'Pitch (semitones)', default: 0, description: 'Changes pitch without changing speed (worked out once per setting; clips up to a minute)', props: { min: -12, max: 12, step: 1 } },
    { id: 'reverse', type: 'toggle', label: 'Reverse', default: false },
    { id: 'loopStart', type: 'number', label: 'Loop Start (s)', default: 0, when: { loop: true }, props: { min: 0, step: 0.01 } },
    { id: 'loopEnd', type: 'number', label: 'Loop End (s)', default: 0, description: '0 = the end of the clip', when: { loop: true }, props: { min: 0, step: 0.01 } },
  ],
  info: {
    overview: 'Plays a sound file from a URL, or a sound recorded into it from the Record from input. Loop a section between Loop start and Loop end, play it backwards, jump with Position, change Speed, and change Pitch without changing speed. Position outputs where playback is, for visuals that follow the sound.',
    tips: [
      'Enable loop for continuous background music or ambient sound beds.',
      'Wire a microphone into Record from and fire Record twice to sample a phrase, then loop and pitch it.',
      'An LFO into Position scratches through the clip.',
      'Use the playing and duration outputs to synchronize other nodes with the audio timeline.',
      'Check the error output to detect broken URLs or unsupported formats.',
    ],
    pairsWith: ['audio-output', 'gain', 'audio-analyzer', 'reverb', 'beat-detect'],
  },
}

export default defineNode({ definition })
