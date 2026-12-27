/** The ports and controls the bellows-voice nodes share. */

import type { ControlDefinition, PortDefinition } from '@/stores/nodes'
import { VOICE_PRESET_OPTIONS, ACCENT_OPTIONS, SHAPE_OPTIONS } from './voiceData'

/**
 * The articulator probe as numbers to drive visuals. Normalized outputs are 0..1 using the
 * ranges bellows-voice documents for its frame (src/probe/frame.ts); tongue position stays in
 * its native centimetres (head frame: x forward, y up from the glottis).
 */
export const MOUTH_OUTPUTS: PortDefinition[] = [
  { id: 'jaw', type: 'number', label: 'Jaw Open (0–1)' },
  { id: 'mouthOpen', type: 'number', label: 'Lip Opening (0–1)' },
  { id: 'lipRound', type: 'number', label: 'Lip Rounding (0–1)' },
  { id: 'lipWidth', type: 'number', label: 'Lip Spread (0–1)' },
  { id: 'nasal', type: 'number', label: 'Nasal / Velum (0–1)' },
  { id: 'voicing', type: 'number', label: 'Voicing (0–1)' },
  { id: 'tongueX', type: 'number', label: 'Tongue X (cm)' },
  { id: 'tongueY', type: 'number', label: 'Tongue Y (cm)' },
  { id: 'phoneme', type: 'string', label: 'Phoneme (IPA)' },
  { id: 'sounding', type: 'boolean', label: 'Sounding' },
]

export const LINE_OUTPUTS: PortDefinition[] = [
  { id: 'ipa', type: 'string', label: 'IPA' },
  { id: 'busy', type: 'boolean', label: 'Busy' },
  { id: 'done', type: 'trigger', label: 'Done' },
]

/** Voice / accent / posture + mix controls, shared by both voice nodes. */
export function voiceControls(defaultVoice: string): ControlDefinition[] {
  return [
    { id: 'voice', type: 'select', label: 'Voice', default: defaultVoice, props: { options: VOICE_PRESET_OPTIONS } },
    { id: 'accent', type: 'select', label: 'Accent', default: 'general-american', props: { options: ACCENT_OPTIONS } },
    { id: 'shape', type: 'select', label: 'Mouth Posture', default: 'neutral', props: { options: SHAPE_OPTIONS } },
    {
      id: 'dictionary', type: 'toggle', label: 'Dictionary Pronunciation', default: true,
      description: 'Pronounce words with the CMU Pronouncing Dictionary (124k words) so vowels, stress and irregular words sound right — e.g. "beautiful", "island", the schwa in "listen". Loads ~570 KB once. Off: letter-to-sound rules only (~77% of words exact). Tip: write /IPA/ between slashes to set any word\'s sounds directly.',
    },
  ]
}

export function mixControls(): ControlDefinition[] {
  return [
    { id: 'mouth', type: 'toggle', label: 'Mouth Outputs', default: true, description: 'Read the jaw / lips / tongue as it plays (up to 8 voices at once).' },
    { id: 'gain', type: 'number', label: 'Level', default: 0.8, props: { min: 0, max: 2, step: 0.01 } },
    { id: 'pan', type: 'number', label: 'Pan (L ← → R)', default: 0, props: { min: -1, max: 1, step: 0.01 } },
  ]
}

/** Note-length select (beats). */
export const NOTE_LENGTH_OPTIONS = [
  { value: 0.25, label: 'Sixteenth' },
  { value: 0.5, label: 'Eighth' },
  { value: 1, label: 'Quarter' },
  { value: 2, label: 'Half' },
  { value: 4, label: 'Whole' },
]

/** Improvised melodies' scales, as semitones above the key. */
export const IMPROV_SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  blues: [0, 3, 5, 6, 7, 10],
}
