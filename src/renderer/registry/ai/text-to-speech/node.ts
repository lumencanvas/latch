import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { ask } from '@/services/ask'
import { KOKORO_NOTICE, KOKORO_VOICES, agreeToKokoro, kokoroAgreed, kokoroAgreedNatively } from '@/services/ai/kokoro'
import { press } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'text-to-speech',
  name: 'Text to Speech',
  version: '1.0.0',
  category: 'ai',
  description: "Speak text aloud: the system's voice (offline, no download) or Kokoro (natural, through the master, opt in)",
  icon: 'volume-2',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'trigger', type: 'trigger', label: 'Speak' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: "Stops speaking at once: wire Speech to Text's Barge In here" },
  ],
  outputs: [
    { id: 'speaking', type: 'boolean', label: 'Speaking' },
    { id: 'level', type: 'number', label: 'Level', description: "The voice's loudness, 0–1, for a mouth or a light (Kokoro)" },
    { id: 'status', type: 'string', label: 'Status' },
    {
      id: 'spoken',
      type: 'number',
      label: 'Spoken',
      description: "How many characters of the text the voice has reached; the whole length once it's done. Wire it into Speech Actions' Spoken so an avatar acts as the voice reaches each tag",
    },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'Text', default: '' },
    { id: 'autoSpeak', type: 'toggle', label: 'Auto Speak', default: false },
    {
      id: 'engine',
      type: 'select',
      label: 'Engine',
      default: 'system',
      description: "The system voice is offline with no download, but recordings can't hear it; Kokoro is natural-sounding, plays through the master and is opt in (92 MB, once)",
      props: {
        options: [
          { value: 'system', label: 'System voice' },
          { value: 'kokoro', label: 'Kokoro (92 MB)' },
        ],
      },
    },
    { id: 'voice', type: 'text', label: 'Voice (name match)', default: '', when: { engine: 'system' } },
    { id: 'kokoroVoice', type: 'select', label: 'Voice', default: 'af_heart', when: { engine: 'kokoro' }, props: { options: KOKORO_VOICES } },
    { id: 'rate', type: 'slider', label: 'Rate', default: 1, props: { min: 0.1, max: 2, step: 0.05 } },
    { id: 'pitch', type: 'slider', label: 'Pitch', default: 1, when: { engine: 'system' }, props: { min: 0, max: 2, step: 0.05 } },
    { id: 'volume', type: 'slider', label: 'Volume', default: 1, props: { min: 0, max: 1, step: 0.05 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'speak', label: 'Speak' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'text', bind: 'text', label: 'Text' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'text', bind: 'voice', label: 'Voice' }], when: { engine: 'system' } },
      { widgets: [{ type: 'select', bind: 'kokoroVoice', label: 'Voice' }], when: { engine: 'kokoro' } },
      { widgets: [{ type: 'button', bind: 'allowKokoro', label: 'Allow Kokoro…' }], when: { engine: 'kokoro' } },
      { widgets: [{ type: 'toggle', bind: 'autoSpeak', label: 'Auto Speak' }] },
      { widgets: [{ type: 'slider', bind: 'rate', label: 'Rate' }] },
      { widgets: [{ type: 'slider', bind: 'pitch', label: 'Pitch' }], when: { engine: 'system' } },
      { widgets: [{ type: 'slider', bind: 'volume', label: 'Volume' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['text to speech', 'tts', 'speech', 'voice', 'synthesis', 'speak', 'ai', 'audio', 'kokoro'],
  info: {
    overview:
      "Speaks text aloud. The System voice is the browser's own: offline, no download, but the browser plays it, so recordings don't hear it. Kokoro is a natural-sounding voice model that plays through LATCH's master (so Record Audio and Main Output's recording hear it) and gives a Level for a mouth. Kokoro is opt in: its text-to-sound step is GPL-licensed, so LATCH doesn't include it; press Allow Kokoro to load it (about 92 MB, once), in this browser and in flows played natively. Trigger to speak once, or turn on Auto Speak to read the text whenever it changes.",
    tips: [
      'Pair with Speech to Text or LLM for a full voice loop.',
      'Auto Speak re-reads only when the text actually changes, so it will not repeat every frame.',
      'Some browsers require a user interaction on the page before audio will play.',
      "For barge-in, wire Speaking into Speech to Text's Talking (Voice mode) and its Barge In into Stop.",
      'Kokoro runs in its own worker, so a long sentence never stalls the visuals.',
      "Spoken follows the voice word by word. Some system voices (network ones) report no words: there it's estimated from the time.",
    ],
    pairsWith: ['speech-recognition', 'llm', 'llm-json', 'record-audio', 'string-template', 'speech-actions'],
  },
}

export default defineNode({
  definition,
  actions: {
    speak: (nodeId) => press(nodeId, 'trigger'),
    stop: (nodeId) => press(nodeId, 'stop'),
    // The notice is shown, and agreed to, before anything of kokoro-js is fetched.
    allowKokoro: async () => {
      if (kokoroAgreed() && kokoroAgreedNatively()) return 'Kokoro is allowed in this browser'
      if (!await ask({ title: 'Load Kokoro in this browser?', text: KOKORO_NOTICE, yes: 'Load Kokoro' })) return 'Kokoro was not loaded'
      agreeToKokoro()
      return 'Kokoro allowed in this browser: press Speak'
    },
  },
})
