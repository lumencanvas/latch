import { macrosForEngine, presetEngine } from '../bellows-instrument/engineParams'

/** One of the Synth's sounds: what it's built on, and the knobs it answers to. */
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
