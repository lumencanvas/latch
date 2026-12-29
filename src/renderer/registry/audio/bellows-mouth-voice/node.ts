import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { voiceControls, mixControls } from '../bellows-singer/voiceNodeShared'

/**
 * Mouth Voice: your mouth shape, read from MediaPipe Face blendshapes, played through the
 * articulatory voice. Three readings of the face drive it:
 *   open   = jaw drop, round = pucker / funnel, spread = smile / stretch.
 * The nearest vowel on that (open, round, spread) chart becomes the engine's phoneme (it morphs at
 * articulator speed), the raw readings also steer the engine's jaw / lip / tongue offsets so the
 * sound follows the mouth between vowels, and lips pressed shut, the lower lip under the teeth or
 * the tongue out give m, v and th.
 *
 * v2: the inner-lip outline (Landmarks) sharpens open and width against a resting mouth it learns
 * on the fly; a Calibration from the Mouth Calibrate node swaps the generic chart for the person's
 * own recorded vowels; p / b / w / sh come from lip gestures; and, experimentally, the video shows
 * how high the tongue sits.
 */

export const DEFAULT_VOICE = 'pop-female'

const definition: NodeDefinition = {
  id: 'bellows-mouth-voice',
  name: 'Mouth Voice',
  version: '2.0.0',
  category: 'audio',
  description: 'Your mouth shape becomes a voice: face tracking picks the vowel you are making and the articulatory voice sings it',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'blendshapes', type: 'data', label: 'Face Blendshapes' },
    { id: 'landmarks', type: 'data', label: 'Face Landmarks (sharper)' },
    { id: 'calibration', type: 'data', label: 'Calibration' },
    { id: 'video', type: 'video', label: 'Video (tongue reading)' },
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'gate', type: 'boolean', label: 'Gate (override)' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'ipa', type: 'string', label: 'Sound (IPA)' },
    { id: 'word', type: 'string', label: 'Sound (as in…)' },
    { id: 'open', type: 'number', label: 'Open' },
    { id: 'round', type: 'number', label: 'Round' },
    { id: 'spread', type: 'number', label: 'Spread' },
    { id: 'tongue', type: 'number', label: 'Tongue Height' },
    { id: 'calibrated', type: 'boolean', label: 'Calibrated' },
    { id: 'sounding', type: 'boolean', label: 'Sounding' },
  ],
  controls: [
    {
      id: 'voicing', type: 'select', label: 'Sound When', default: 'open',
      props: { options: [
        { value: 'open', label: 'Mouth moves (open, rounded, smiling or humming)' },
        { value: 'face', label: 'Face is in view (drone)' },
        { value: 'gate', label: 'Gate input is on' },
      ] },
    },
    { id: 'threshold', type: 'slider', label: 'Open Threshold', default: 0.1, props: { min: 0.02, max: 0.5, step: 0.01 } },
    { id: 'sensitivity', type: 'slider', label: 'Mouth Sensitivity', default: 1.2, props: { min: 0.5, max: 3, step: 0.05 } },
    {
      id: 'follow', type: 'slider', label: 'Follow Mouth Exactly', default: 0.6, props: { min: 0, max: 1, step: 0.05 },
      description: 'How far the voice’s jaw, lips and tongue follow your exact shape between vowels (0 = clean vowels only).',
    },
    { id: 'glide', type: 'slider', label: 'Morph Speed (s)', default: 0.08, props: { min: 0.01, max: 0.4, step: 0.01 } },
    {
      id: 'consonants', type: 'toggle', label: 'Lip Consonants (p b m w v sh th)', default: true,
      description: 'Puffed cheeks then open = p; hum then open = b; oo opening fast = w; funnelled lips with teeth showing = sh.',
    },
    {
      id: 'readTongue', type: 'toggle', label: 'Read Tongue From Video (experimental)', default: false,
      description: 'Looks inside the open mouth for how high the tongue sits. Needs Video and Landmarks wired and light on your face.',
    },
    { id: 'baseNote', type: 'number', label: 'Note (if unwired)', default: 57, props: { min: 24, max: 96, step: 1 } },
    ...voiceControls(DEFAULT_VOICE),
    ...mixControls(),
  ],
  info: {
    overview:
      'Mime and it speaks. Feed it MediaPipe Face blendshapes and it reads your mouth as three numbers: how open, how rounded (pucker) and how spread (smile). The nearest vowel (ee, ih, ay, eh, a, ah, uh, aw, oh, oo) is what the articulatory voice sings, morphing between them at your speed, while the voice’s own jaw, lips and tongue follow your mouth between vowels. Lip gestures add consonants: hum (m), puff then open (p), hum then open (b), oo opening fast (w), lower lip under the teeth (v), funnelled lips with teeth showing (sh), tongue out (th). Wire Face Landmarks too for a sharper reading of lip opening and width, and a Calibration from Mouth Calibrate to match YOUR mouth instead of an average one.',
    tips: [
      'Basic: Webcam → MediaPipe Face → Blendshapes into Face Blendshapes, Audio on to an Audio Output.',
      'Better: also wire Face → Landmarks, and add a Mouth Calibrate node: run it once (relax, ah, ee, oo, oh, eh) and wire its Calibration in.',
      'Shapes read differently on every face. Uncalibrated, raise Mouth Sensitivity if the vowel rarely leaves "uh", lower it if it jumps to "ah".',
      'Read Tongue From Video is a rough guess from the colours inside your mouth; it helps ee vs eh in good light and does little in dim light.',
      'Wire a pitch into Note (a Keyboard, or eyebrows through a Remap and Scale Quantize) to sing with your mouth.',
    ],
    pairsWith: ['mediapipe-face', 'mouth-calibrate', 'tracking-overlay', 'scale-quantize', 'bellows-reverb', 'audio-output'],
  },
  tags: ['bellows', 'voice', 'vocal', 'mouth', 'lip', 'face', 'vowel', 'ipa', 'puppet', 'mime', 'articulatory', 'mediapipe', 'calibrate'],
}

export default defineNode({ definition })
