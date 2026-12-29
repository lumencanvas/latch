import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { markRaw } from 'vue'
import MediaPipeAudioNode from './MediaPipeAudioNode.vue'

const definition: NodeDefinition = {
  id: 'mediapipe-audio',
  component: markRaw(MediaPipeAudioNode),
  name: 'Audio Classifier',
  version: '1.0.0',
  category: 'ai',
  description: 'Classify audio using MediaPipe YamNet model',
  icon: 'audio-waveform',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
  ],
  outputs: [
    { id: 'category', type: 'string', label: 'Category' },
    { id: 'confidence', type: 'number', label: 'Confidence' },
    { id: 'categories', type: 'data', label: 'All Categories' },
    { id: 'scores', type: 'data', label: 'Scores' },
    { id: 'isSpeech', type: 'boolean', label: 'Is Speech' },
    { id: 'isMusic', type: 'boolean', label: 'Is Music' },
    { id: 'detected', type: 'boolean', label: 'Detected' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
  ],
  controls: [
    {
      id: 'enabled',
      type: 'toggle',
      label: 'Enabled',
      default: true,
    },
    {
      id: 'classifyInterval',
      type: 'number',
      label: 'Interval (ms)',
      default: 500,
      props: { min: 100, max: 5000, step: 100 },
    },
    {
      id: 'maxResults',
      type: 'slider',
      label: 'Max Results',
      default: 5,
      props: { min: 1, max: 20, step: 1 },
    },
    {
      id: 'scoreThreshold',
      type: 'slider',
      label: 'Min Score',
      default: 0.3,
      props: { min: 0, max: 1, step: 0.05 },
    },
  ],
  tags: ['audio classification', 'mediapipe', 'yamnet', 'sound', 'audio', 'ai'],
  info: {
    overview: 'Classifies audio input using the MediaPipe YamNet model, identifying sounds like speech, music, and environmental noise (521 kinds). Outputs the top category, confidence score, and convenience booleans for speech and music detection. All Categories lists the top few (Max Results, above Min Score); Scores holds every kind by name, so a sound can be listened for even when it is not the loudest.',
    tips: [
      'Raise the min score threshold to filter out low-confidence classifications.',
      'Use the isSpeech output to trigger speech recognition only when someone is actually talking.',
      'Listen for one sound: wire Scores into Object Get with its name as the path ("Clapping", "Whistling", "Finger snapping", "Singing", "Laughter") and set Default to 0. The score goes from 0 to 1; Edge turns it into a trigger.',
    ],
    pairsWith: ['audio-input', 'object-get', 'edge', 'smooth', 'speech-recognition', 'monitor'],
  },
}

export default defineNode({ definition })
