import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Mouth Calibrate: a guided run that records the person's own mouth at rest and on five vowels
 * (ah, ee, oo, oh, eh), so Mouth Voice matches THEIR shapes instead of an average face. The result
 * is saved in the node (it travels with the flow) and comes out of Calibration.
 */
const definition: NodeDefinition = {
  id: 'mouth-calibrate',
  name: 'Mouth Calibrate',
  version: '1.0.0',
  category: 'audio',
  description: 'Records your mouth on a few vowels so Mouth Voice reads your face, not an average one',
  icon: 'scan-face',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'blendshapes', type: 'data', label: 'Face Blendshapes' },
    { id: 'landmarks', type: 'data', label: 'Face Landmarks' },
    { id: 'video', type: 'video', label: 'Video (tongue reading)' },
    { id: 'start', type: 'trigger', label: 'Start' },
  ],
  outputs: [
    { id: 'calibration', type: 'data', label: 'Calibration' },
    { id: 'prompt', type: 'string', label: 'Prompt' },
    { id: 'progress', type: 'number', label: 'Progress' },
    { id: 'calibrated', type: 'boolean', label: 'Calibrated' },
    { id: 'done', type: 'trigger', label: 'Done' },
  ],
  controls: [
    { id: 'calibrate', type: 'toggle', label: 'Calibrate Now', default: false, description: 'Turn on to start the guided run; it switches itself off when done.' },
    { id: 'holdSeconds', type: 'slider', label: 'Hold Each Shape (s)', default: 1.5, props: { min: 0.8, max: 4, step: 0.1 } },
    { id: 'readTongue', type: 'toggle', label: 'Record Tongue (experimental)', default: false, description: 'Also record the tongue reading; match it with Read Tongue on in Mouth Voice.' },
    { id: 'saved', type: 'text', label: 'Saved Calibration', default: '', description: 'Filled in by the run. Clear it to forget the calibration.' },
  ],
  info: {
    overview:
      'Teaches Mouth Voice your mouth. Turn on Calibrate Now (or pulse Start) and follow the Prompt: relax, then say and hold AH, EE, OO, OH and EH. Each shape is held for a moment while the node averages what the camera sees. The result is saved inside the node, so it stays with the flow, and comes out of Calibration: wire it into Mouth Voice. Run it again any time (new lighting, different person).',
    tips: [
      'Wire Prompt into a Tracking Overlay Label so the instructions show over the video (it goes empty once calibrated).',
      'Exaggerate a little and keep your head still while each shape is held.',
      'Wire the same Landmarks into both nodes: calibration and playing must see the same features.',
    ],
    pairsWith: ['bellows-mouth-voice', 'mediapipe-face', 'tracking-overlay'],
  },
  tags: ['calibrate', 'mouth', 'face', 'vowel', 'voice', 'mediapipe', 'training'],
}

export default defineNode({ definition })
