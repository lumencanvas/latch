import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'clone-voice',
  name: 'Clone Voice',
  version: '1.0.0',
  category: 'ai',
  alsoIn: ['audio'],
  description: 'Makes a voice from a recording of someone who agreed to it, for Text to Speech to speak with, on your machine',
  icon: 'mic-vocal',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'An audio file on the web; overrides the file' },
    { id: 'clone', type: 'trigger', label: 'Clone' },
    { id: 'forget', type: 'trigger', label: 'Forget', description: 'Deletes the voice made from this recording' },
  ],
  outputs: [
    { id: 'voice', type: 'data', label: 'Voice', description: "Into Text to Speech's Voice (its engine set to Zonos3 mini)" },
    { id: 'progress', type: 'number', label: 'Progress', description: '0–1, while the model downloads (once)' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'Recording', default: null, props: { assetType: 'audio' } },
    { id: 'url', type: 'text', label: 'or URL', default: '' },
    {
      id: 'permission', type: 'toggle', label: 'They agreed to this', default: false,
      description: "The person speaking said yes to having their voice cloned, or it's your own. Clone does nothing until this is on",
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'clone', label: 'Clone' }, { type: 'button', bind: 'forget', label: 'Forget' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'Recording' }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'toggle', bind: 'permission', label: 'They agreed to this' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['clone voice', 'voice cloning', 'voice', 'speaker', 'embedding', 'zonos', 'tts', 'text to speech', 'ai', 'audio'],
  info: {
    overview:
      "Listens to a recording of someone speaking and makes a voice of it, which Text to Speech speaks with: wire Voice into Text to Speech's Voice, set its Engine to Zonos3 mini, and it reads any text, in 44 languages, sounding like them. It all happens on your machine (Zyphra's ZONOS3 Mini: 0.9 GB downloaded once, and it needs WebGPU). Only clone your own voice, or that of someone who said yes, and tell people when what they hear is a clone.",
    tips: [
      "Ten to thirty seconds of one person speaking plainly, with no music or room echo, works best. It listens to the first minute.",
      "The voice is kept in this browser with the flow, by recording, so it's there when you come back without cloning again. It isn't in the flow's file: whoever you send the flow to doesn't get it. Forget deletes it.",
      'Pick another recording and Clone it to have two: going back to the first brings its voice back.',
      "An app you export makes the voice again on its own computer: wire a Constant of 1 into Clone, which fires once as the flow starts.",
    ],
    pairsWith: ['text-to-speech', 'record-audio', 'speech-recognition', 'llm', 'trigger'],
  },
}

export default defineNode({
  definition,
  actions: {
    clone: (nodeId) => press(nodeId, 'clone'),
    forget: (nodeId) => press(nodeId, 'forget'),
  },
})
