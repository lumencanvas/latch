import { markRaw } from 'vue'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { buildMacroControls, macrosForEngine, presetEngine } from '../bellows-instrument/engineParams'
import SynthNode from './SynthNode.vue'

/**
 * The simple, friendly synth: one Instrument menu and a few knobs, played by bellows underneath.
 * "Shaped" sounds are built on a bellows engine and follow the envelope and filter knobs; the rest
 * are bellows presets (real modelled instruments) where only Volume applies. For the full engine
 * surface use Bellows Instrument.
 */
export interface SynthSound { value: string; label: string; preset?: string; knobs: string[] }

const ADSR = ['volume', 'attack', 'decay', 'sustain', 'release']

export const SYNTH_SOUNDS: SynthSound[] = [
  { value: 'sine', label: 'Sine', knobs: ADSR },
  { value: 'moog', label: 'Moog Bass', knobs: [...ADSR, 'cutoff', 'resonance', 'filterEnv'] },
  { value: 'pad', label: 'Warm Pad', knobs: [...ADSR, 'cutoff', 'detune'] },
  { value: 'pluck', label: 'Pluck', knobs: ['volume', 'brightness', 'damping'] },
  { value: 'piano', label: 'Electric Piano', preset: 'dx-epiano', knobs: ['volume'] },
  { value: 'organ', label: 'Organ', preset: 'drawbar-organ', knobs: ['volume'] },
  { value: 'guitar', label: 'Nylon Guitar', preset: 'nylon-guitar', knobs: ['volume'] },
  { value: 'harp', label: 'Harp', preset: 'harp', knobs: ['volume'] },
  { value: 'strings', label: 'Cello', preset: 'cello', knobs: ['volume'] },
  { value: 'flute', label: 'Flute', preset: 'concert-flute', knobs: ['volume'] },
  { value: 'brass', label: 'Brass', preset: 'brass-section', knobs: ['volume'] },
  { value: 'marimba', label: 'Marimba', preset: 'marimba', knobs: ['volume'] },
  { value: 'kalimba', label: 'Kalimba', preset: 'kalimba', knobs: ['volume'] },
  { value: 'bell', label: 'FM Bell', preset: 'fm-bell-lead', knobs: ['volume'] },
  { value: 'choir', label: 'Choir', preset: 'choir-aah', knobs: ['volume'] },
  { value: 'lead', label: 'Analog Lead', preset: 'analog-lead', knobs: ['volume'] },
  { value: 'acid', label: 'Acid Bass', preset: 'acid-bass', knobs: ['volume'] },
  { value: 'motion', label: 'Motion Pad', preset: 'motion-pad', knobs: ['volume'] },
]

// Preset sounds get the dials their engine responds to (Tone, Attack, Release, Length, Vibrato).
for (const snd of SYNTH_SOUNDS) {
  if (snd.preset) snd.knobs = ['volume', ...macrosForEngine(presetEngine(snd.preset)).map((m) => `m_${m}`)]
}

const definition: NodeDefinition = {
  id: 'synth',
  component: markRaw(SynthNode),
  name: 'Synth',
  version: '2.0.0',
  category: 'audio',
  description: 'Easy synthesizer: pick an instrument and play it with notes (bellows engine)',
  icon: 'music',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'gate', type: 'boolean', label: 'Gate' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [{ id: 'audio', type: 'audio', label: 'Audio' }],
  controls: [
    {
      id: 'instrument', type: 'select', label: 'Instrument', default: 'sine',
      props: { options: SYNTH_SOUNDS.map((s) => ({ value: s.value, label: s.label })) },
    },
    { id: 'volume', type: 'number', label: 'Volume', default: -6, props: { min: -60, max: 6, step: 1 } },
    { id: 'attack', type: 'number', label: 'Attack', default: 0.01, props: { min: 0.001, max: 4, step: 0.001 } },
    { id: 'decay', type: 'number', label: 'Decay', default: 0.2, props: { min: 0.001, max: 4, step: 0.001 } },
    { id: 'sustain', type: 'number', label: 'Sustain', default: 0.7, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'release', type: 'number', label: 'Release', default: 0.4, props: { min: 0.001, max: 8, step: 0.001 } },
    { id: 'cutoff', type: 'number', label: 'Cutoff', default: 2000, props: { min: 20, max: 20000, step: 1 } },
    { id: 'resonance', type: 'number', label: 'Resonance', default: 1, props: { min: 0.1, max: 30, step: 0.1 } },
    { id: 'filterEnv', type: 'number', label: 'Filter Env', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'brightness', type: 'number', label: 'Brightness', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'damping', type: 'number', label: 'Damping', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'detune', type: 'number', label: 'Detune', default: 10, props: { min: 0, max: 50, step: 1 } },
    // Dials for the modelled instruments: 0 = the instrument as designed.
    ...buildMacroControls({}),
  ],
  info: {
    overview:
      'The easy synthesizer. Pick an instrument and play it from a Keyboard, MIDI, a sequencer or any note source: Gate holds a note while high, Trigger plays a short one. Sine, Moog Bass, Warm Pad and Pluck follow the envelope and filter knobs; the rest (electric piano, organ, guitar, harp, cello, flute, brass, mallets, bell, choir, leads) are modelled bellows instruments, shaded by Tone, Attack, Release, Length and Vibrato dials (whichever the instrument responds to; centred = as designed). Wire Audio to an Audio Output to hear it. For every engine and parameter, use Bellows Instrument.',
    tips: [
      'Changing notes while the gate stays high glides the voice to the new note, so legato playing never leaves a note hanging.',
      'Moog Bass: lower Cutoff and raise Resonance and Filter Env for acid squelch.',
      'Add Bellows Reverb between Synth and Audio Output for space.',
    ],
    pairsWith: ['keyboard', 'midi-input', 'step-sequencer', 'audio-output', 'bellows-reverb', 'bellows-instrument'],
  },
  tags: ['synth', 'instrument', 'keyboard', 'bellows', 'piano', 'bass', 'pad'],
}

export default defineNode({ definition })
