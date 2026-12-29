import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'
import { WEBLLM_MODELS, DEFAULT_WEBLLM_MODEL, ENGINE_CONTROL, ENDPOINT_CONTROL } from '../../ai/llm/node'

const definition: NodeDefinition = {
  id: 'character-chat',
  name: 'Character Chat',
  version: '1.0.0',
  category: 'characters',
  description: 'Chat with a character from a Character Card (JSON or PNG): its persona, greeting and lorebook, on the LLM engines',
  icon: 'message-circle',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'message', type: 'string', label: 'Message', description: 'What you say (Speech to Text\'s Text, or a text field); sent on Send' },
    { id: 'send', type: 'trigger', label: 'Send', description: 'Sends the message. A reply still being written ends where it is' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Stops the reply; what it had written stays in the conversation' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Starts the conversation over from the greeting (what it remembers stays)' },
    { id: 'forget', type: 'trigger', label: 'Forget', description: 'Deletes what this character remembers from earlier conversations' },
    // Feedback: Speech Actions reads this node's reply, so its Prompt coming back is a loop otherwise.
    { id: 'actions', type: 'string', label: 'Actions', feedback: true, description: "Speech Actions' Prompt: the tags the character may use, added to its system prompt" },
  ],
  outputs: [
    { id: 'reply', type: 'string', label: 'Reply', description: 'The last whole reply, with its tags' },
    { id: 'text', type: 'string', label: 'Text', description: "The reply as it's written (the last whole one between replies): to Speech Actions' Reply" },
    { id: 'name', type: 'string', label: 'Name', description: "The character's name" },
    { id: 'generating', type: 'boolean', label: 'Generating' },
    { id: 'done', type: 'trigger', label: 'Done', description: "Fires when a reply is whole, and when the greeting arrives: to Speech Actions' Done" },
    { id: 'history', type: 'array', label: 'History', description: 'The conversation, from the greeting: role and content per line' },
    { id: 'recalled', type: 'array', label: 'Recalled', description: 'With Remember on: what the character remembered for the last message' },
  ],
  controls: [
    ENGINE_CONTROL,
    ENDPOINT_CONTROL,
    {
      id: 'model',
      when: { engine: 'gpu' },
      type: 'select',
      label: 'Model',
      default: DEFAULT_WEBLLM_MODEL,
      props: { options: WEBLLM_MODELS.map((m) => ({ value: m.id, label: `${m.name} (${m.size})` })) },
    },
    { id: 'file', type: 'asset-picker', label: 'Card', default: null, description: 'A Character Card (.json or .png) from your library, or a sample', props: { assetType: 'all', samples: 'character' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', description: 'A card on the web (used instead of the file)', props: { placeholder: 'https://…/character.png' } },
    { id: 'user', type: 'text', label: 'Your Name', default: 'User', description: 'Who the character talks to: {{user}} in the card' },
    {
      id: 'remember',
      type: 'toggle',
      label: 'Remember',
      default: false,
      description: 'Keeps what was said, on this computer, and brings it back in later conversations: after Reset, Stop or a reload',
    },
    { id: 'message', type: 'text', label: 'Message', default: '' },
    { id: 'maxTokens', type: 'number', label: 'Max Tokens', default: 256, props: { min: 16, max: 4096 } },
    { id: 'temperature', type: 'slider', label: 'Temperature', default: 0.8, props: { min: 0, max: 2, step: 0.1 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'send', label: 'Send' }, { type: 'button', bind: 'stop', label: 'Stop' }, { type: 'button', bind: 'reset', label: 'Reset' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'Card', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'toggle', bind: 'remember', label: 'Remember' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'select', bind: 'model', label: 'Model' }], when: { engine: 'gpu' } },
      { widgets: [{ type: 'connection', bind: 'endpoint', label: 'Endpoint' }], when: { engine: 'endpoint' } },
      { widgets: [{ type: 'text', bind: 'message', label: 'Message' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'user', label: 'Your Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'maxTokens', label: 'Max tokens' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'temperature', label: 'Temperature' }] },
      { surfaces: ['panel'], widgets: [{ type: 'button', bind: 'forget', label: 'Forget' }] },
    ],
  },
  tags: ['character', 'card', 'persona', 'chat', 'roleplay', 'lorebook', 'chara', 'tavern', 'llm', 'avatar', 'companion'],
  info: {
    overview:
      "A conversation with a character from a Character Card: the JSON or PNG files character apps share (V1, V2 and V3). The card's description, personality, scenario and example lines make the system prompt; its greeting is the first line; {{char}} and {{user}} are filled in; lorebook entries come in when the chat mentions their keys. Replies run on the same engines as the LLM node, and the whole conversation is kept, so the character remembers what was said until Reset or Stop. With Remember on it also keeps each exchange on this computer and, when you say something, brings back up to three that fit into the conversation, after Reset, Stop or a reload. Wire Speech Actions' Prompt into Actions, and Text and Done into Speech Actions, for a character that acts as it speaks.",
    tips: [
      'To try it, pick the Boxy sample card and press Send with a message.',
      "For a spoken conversation: Speech to Text's Transcribed Text into Message, and through a Changed node into Send.",
      "Reply and History keep the tags; Speech Actions takes them out before the voice.",
      'Cards from the web are read, never run: their regex lorebook keys run on a matcher that cannot hang the page.',
      'Long conversations send the newest turns that fit; the greeting and the card are always sent. On this GPU a model holds 4,096 tokens (TinyLlama 2,048) for the card, the conversation and the reply together, so a long card or a high Max Tokens leaves less of the conversation.',
      "Remember recalls by words, and by meaning too while all-MiniLM-L6-v2 (Text Embed's model) is loaded in the AI Model Manager. Messages under three words aren't kept.",
      'What it remembers is kept per node and per card, only on this computer (a flow played from a link keeps its own, and so does one played natively or exported), and goes with the flow when you delete it; Forget deletes it now. It never leaves the computer except as part of a message sent to your endpoint. One tab or window at a time has it: in a second one on the same flow, Remember pauses until the first lets go.',
    ],
    pairsWith: ['speech-actions', 'text-to-speech', 'speech-recognition', 'avatar', 'llm'],
  },
}

export default defineNode({
  definition,
  actions: {
    send: (nodeId) => press(nodeId, 'send'),
    stop: (nodeId) => press(nodeId, 'stop'),
    reset: (nodeId) => press(nodeId, 'reset'),
    forget: (nodeId) => press(nodeId, 'forget'),
  },
})
