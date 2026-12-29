import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const SEND = { mode: 'send' }

const definition: NodeDefinition = {
  id: 'midi-clock',
  name: 'MIDI Clock',
  version: '1.0.0',
  category: 'timing',
  alsoIn: ['connectivity'],
  description: 'Follows the tempo and transport of a DAW or drum machine over MIDI, or sends them.',
  icon: 'metronome',
  platforms: ['web', 'electron'],
  requires: ['midi'],
  inputs: [
    { id: 'bpm', type: 'number', label: 'BPM', description: 'Overrides the BPM control', when: SEND },
    { id: 'start', type: 'trigger', label: 'Start', description: 'Starts the clock from the top', when: SEND },
    { id: 'stop', type: 'trigger', label: 'Stop', when: SEND },
  ],
  outputs: [
    { id: 'bpm', type: 'number', label: 'BPM', description: 'Following: measured from the clock; sending: what it sends' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'beat', type: 'trigger', label: 'Beat', description: 'Every quarter note' },
    { id: 'beatNum', type: 'number', label: 'Beat #', description: 'Quarter notes since Start' },
    { id: 'phase', type: 'number', label: 'Phase', description: 'How far through the beat, 0–1 (following)' },
    { id: 'started', type: 'trigger', label: 'Started', description: 'Fires on Start or Continue' },
    { id: 'stopped', type: 'trigger', label: 'Stopped' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Clock', default: 'follow', description: 'Follow another device, or be the clock',
      props: { options: [{ value: 'follow', label: 'Follow incoming clock' }, { value: 'send', label: 'Send clock' }] },
    },
    { id: 'inDevice', type: 'select', label: 'From', default: '', description: 'Which device sends the clock', when: { mode: 'follow' }, props: { deviceType: 'midi-input' } },
    { id: 'outDevice', type: 'select', label: 'To', default: '', description: 'Which device receives the clock', when: SEND, props: { deviceType: 'midi-output' } },
    { id: 'bpm', type: 'number', label: 'BPM', default: 120, when: SEND, props: { min: 20, max: 300, step: 0.1 } },
    { id: 'autoStart', type: 'toggle', label: 'Start on Play', default: true, description: 'Send Start as soon as the flow plays', when: SEND },
  ],
  tags: ['midi', 'clock', 'sync', 'tempo', 'bpm', 'transport', 'start', 'stop', 'beat clock', 'midi sync', 'ableton', 'daw', 'drum machine', 'sequencer'],
  info: {
    overview: 'Keeps LATCH in time with other music gear and software. Follow incoming clock gives the tempo (BPM), whether it is playing, and a Beat trigger on every quarter note, from a DAW, drum machine or DJ software sending MIDI clock. Send clock makes LATCH the clock: it sends 24 ticks per beat at its BPM, plus Start and Stop, scheduled ahead so the timing stays steady.',
    tips: [
      'Following: BPM, Started and Stopped into a Metronome\'s BPM, Start and Stop keep every LATCH pattern in time with the DAW.',
      'Beat and Phase drive visuals on the beat; Beat # counts bars with a Modulo of 4.',
      'Sending keeps running with the window hidden, so an installation can clock hardware.',
      'In most DAWs, turn on "Send MIDI clock" (or Sync) for the port LATCH listens to.',
    ],
    pairsWith: ['metronome', 'midi-input', 'midi-output', 'step-sequencer', 'modulo'],
  },
}

export default defineNode({ definition })
