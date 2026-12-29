import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { MOUTH_OUTPUTS, voiceControls, mixControls } from '../bellows-singer/voiceNodeShared'

export const DEFAULT_VOICE = 'pop-female'

/** Sustainable vowels the vocal engine has, as people read them. */
const VOWELS: { value: string; label: string }[] = [
  { value: 'ɑ', label: 'ah (father)' },
  { value: 'i', label: 'ee (see)' },
  { value: 'u', label: 'oo (blue)' },
  { value: 'e', label: 'ay (say)' },
  { value: 'o', label: 'oh (go)' },
  { value: 'ɛ', label: 'eh (bed)' },
  { value: 'æ', label: 'a (cat)' },
  { value: 'ɪ', label: 'ih (sit)' },
  { value: 'ʊ', label: 'uh (book)' },
  { value: 'ʌ', label: 'uh (cup)' },
  { value: 'ɔ', label: 'aw (law)' },
  { value: 'ə', label: 'schwa (about)' },
  { value: 'ɝ', label: 'er (bird)' },
  { value: 'm', label: 'mm (hum)' },
  { value: 'n', label: 'nn (hum)' },
]

const definition: NodeDefinition = {
  id: 'bellows-vocal-keys',
  name: 'Bellows Voice Keys',
  version: '1.0.0',
  category: 'audio',
  description: 'Play the singing voice like an instrument: hold a vowel on each key, or step through lyrics one syllable per key',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'gate', type: 'boolean', label: 'Gate (hold)' },
    { id: 'trigger', type: 'trigger', label: 'Trigger (one-shot)' },
    { id: 'lyrics', type: 'string', label: 'Lyrics' },
    { id: 'reset', type: 'trigger', label: 'Back to First Syllable' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'syllable', type: 'string', label: 'Syllable' },
    { id: 'syllableIndex', type: 'number', label: 'Syllable #' },
    { id: 'ipa', type: 'string', label: 'IPA' },
    { id: 'held', type: 'boolean', label: 'Sounding' },
    ...MOUTH_OUTPUTS.filter((o) => o.id !== 'sounding'),
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Play', default: 'lyrics',
      props: { options: [
        { value: 'lyrics', label: 'Lyrics: one syllable per key' },
        { value: 'vowel', label: 'Vowel: the same sound on every key' },
      ] },
    },
    { id: 'lyrics', type: 'text', label: 'Lyrics', default: 'twin-kle twin-kle lit-tle star', when: { mode: 'lyrics' }, props: { placeholder: 'words to sing, one syllable per key' } },
    { id: 'loop', type: 'toggle', label: 'Loop Lyrics', default: true, when: { mode: 'lyrics' } },
    { id: 'vowel', type: 'select', label: 'Vowel', default: 'ɑ', when: { mode: 'vowel' }, props: { options: VOWELS } },
    {
      id: 'legato', type: 'toggle', label: 'Legato', default: false,
      description: 'A new key while one is still held glides to it (and sings the next syllable) without a new attack.',
    },
    { id: 'length', type: 'number', label: 'Trigger Note Length (s)', default: 0.4, props: { min: 0.05, max: 4, step: 0.01 } },
    ...voiceControls(DEFAULT_VOICE),
    ...mixControls(),
  ],
  info: {
    overview:
      'The articulatory singing voice as a keyboard instrument. In Lyrics mode, type a line of words: every key press sings the next syllable on that key’s pitch (its consonants, then the vowel, held for as long as the key is down, then the closing consonants on release), so playing a melody on a MIDI or on-screen keyboard sings the words. In Vowel mode every key sings the vowel you pick, like a choir patch. Legato glides between held keys instead of re-attacking.',
    tips: [
      'Wire a Keyboard or MIDI In node’s Note, Velocity and Gate in, then play the melody: the lyric advances one syllable per key.',
      'Split a word across keys with a hyphen ("twin-kle"); the Syllable output shows what sings next.',
      'Pulse Back to First Syllable to restart the line; turn Loop off to stop at the end.',
      'Trigger plays a one-shot syllable of Trigger Note Length; drive it from a Sequencer for a sung pattern.',
      'Wire the mouth outputs (Jaw, Lip Opening…) into visuals to lip-sync to what you play.',
    ],
    pairsWith: ['keyboard', 'midi-input', 'sequencer', 'bellows-reverb', 'bellows-singer'],
  },
  tags: ['bellows', 'voice', 'vocal', 'sing', 'keyboard', 'instrument', 'lyrics', 'choir', 'chimera', 'lip-sync'],
}

export default defineNode({ definition })
