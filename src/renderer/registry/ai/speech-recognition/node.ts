import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'speech-recognition',
  name: 'Speech to Text',
  version: '2.0.0',
  category: 'ai',
  description: 'Transcribe audio to text (Whisper or Moonshine) on a trigger, continuously, or as people speak, with barge-in',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'trigger', type: 'trigger', label: 'Transcribe' },
    { id: 'talking', type: 'boolean', label: 'Talking', feedback: true, description: "Wire a voice's Speaking here: while on, only clear speech counts, and it fires Barge In. It reads the voice a frame late, so the voice can be one this node stops" },
  ],
  outputs: [
    { id: 'text', type: 'string', label: 'Transcribed Text' },
    { id: 'partial', type: 'string', label: 'Partial Text' },
    { id: 'speaking', type: 'boolean', label: 'Speaking' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'speechStart', type: 'trigger', label: 'Speech Start' },
    { id: 'bargeIn', type: 'trigger', label: 'Barge In' },
  ],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'manual',
      props: {
        options: [
          { value: 'manual', label: 'Manual (on trigger)' },
          { value: 'continuous', label: 'Continuous (auto-chunk)' },
          { value: 'vad', label: 'VAD (voice detection)' },
          { value: 'voice', label: 'Voice (barge-in)' },
        ],
      },
    },
    {
      id: 'detector',
      type: 'select',
      label: 'Detector',
      default: 'silero',
      when: { mode: 'voice' },
      description: 'Silero hears speech, not music or noise (a 2 MB download); Level needs none',
      props: {
        options: [
          { value: 'silero', label: 'Silero (2 MB)' },
          { value: 'level', label: 'Level (no download)' },
        ],
      },
    },
    {
      id: 'bufferDuration',
      type: 'number',
      label: 'Buffer (s)',
      description: 'How much audio to keep for one transcription',
      when: { mode: { in: ['manual', 'continuous', 'vad'] } },
      default: 5,
      props: { min: 1, max: 30, step: 1 },
    },
    {
      id: 'vadThreshold',
      type: 'number',
      label: 'Level Threshold',
      description: 'How loud counts as speech in VAD mode',
      when: { mode: 'vad' },
      default: 0.01,
      props: { min: 0.001, max: 0.1, step: 0.001 },
    },
    {
      id: 'vadSilenceDuration',
      type: 'number',
      label: 'Pause (ms)',
      description: 'The quiet that ends what someone says',
      when: { mode: { in: ['vad', 'voice'] } },
      default: 500,
      props: { min: 100, max: 2000, step: 50 },
    },
    {
      id: 'chunkInterval',
      type: 'number',
      label: 'Chunk (ms)',
      description: 'How often Continuous mode transcribes',
      when: { mode: 'continuous' },
      default: 3000,
      props: { min: 1000, max: 10000, step: 500 },
    },
  ],
  tags: ['speech recognition', 'stt', 'whisper', 'transcribe', 'voice', 'audio', 'ai'],
  info: {
    overview: 'Transcribes audio to text in the browser, with Whisper or Moonshine (pick the model; Moonshine Tiny is quick enough for live talk). Manual transcribes on a trigger, Continuous in chunks, VAD when the level drops after speech, and Voice transcribes each whole thing someone says, found by Silero voice detection (or the level), and supports barge-in: wire your voice node\'s Speaking into Talking and Barge In into its Stop, and it stops talking when someone talks over it.',
    tips: [
      'Voice mode is the one for conversations: it waits for the end of a sentence (Pause) and ignores clicks, music and noise that the level-based VAD mode would hear.',
      'Speech Start pulses as soon as someone starts talking: use it to show the character listening.',
      'Increase the buffer duration in continuous mode to get longer, more coherent transcription chunks.',
      'Use headphones or a microphone with echo cancellation, so the voice coming from the speakers is not heard as a person.',
    ],
    pairsWith: ['audio-input', 'bellows-speak', 'text-to-speech', 'llm-json', 'text-generation'],
  },
}

export default defineNode({ definition, models: [{ task: 'automatic-speech-recognition' }] })
