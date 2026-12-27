import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'speech-actions',
  name: 'Speech Actions',
  version: '1.0.0',
  category: 'characters',
  description: 'A character acts as it speaks: tags in a reply ([happy] Hello! *waves*) become moods, gestures and postures that fire as the voice reaches them',
  icon: 'theater',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'Reply', description: 'The reply with its tags, whole or still streaming (an LLM\'s Text)' },
    { id: 'done', type: 'trigger', label: 'Done', description: "The reply is complete: wire the LLM's Done. Without it, each new text is a whole reply" },
    {
      id: 'spoken',
      type: 'number',
      label: 'Spoken',
      feedback: true,
      description: "From Text to Speech's Spoken: each cue fires as the voice reaches it. Without it, cues fire as the text arrives",
    },
    // Feedback: Mood may drive the Avatar these come from, and Gesture the Motion (a loop otherwise).
    {
      id: 'expressions',
      type: 'array',
      label: 'Expressions',
      feedback: true,
      description: "The Avatar's Expressions: the moods it can show. Without them: happy, sad, angry, relaxed and surprised",
    },
    { id: 'clips', type: 'array', label: 'Clips', feedback: true, description: "The Avatar's or Motion's Clips: its gestures and postures" },
  ],
  outputs: [
    { id: 'say', type: 'string', label: 'Say', description: "The reply without its tags: to Text to Speech's Text" },
    { id: 'ready', type: 'trigger', label: 'Ready', description: "Fires when the whole reply is in Say: to Text to Speech's Speak" },
    { id: 'mood', type: 'string', label: 'Mood', description: "The mood now (neutral when none): to Alive's Mood or the Avatar's Expression" },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the mood is, 0–1; it fades after a while' },
    { id: 'gesture', type: 'string', label: 'Gesture', description: "The clip to play (its name without Clips): to Motion's Gesture" },
    { id: 'gestureFired', type: 'trigger', label: 'Play Gesture', description: "Fires as the voice reaches a gesture: to Motion's Play Gesture" },
    { id: 'posture', type: 'string', label: 'Posture', description: 'The posture held now (its clip with Clips wired), empty when none' },
    { id: 'cues', type: 'array', label: 'Cues', description: "This reply's cues: kind, name and where in Say" },
    { id: 'prompt', type: 'string', label: 'Prompt', description: "Lines for the LLM's system prompt: the tags it may use" },
  ],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'tags',
      description: 'Tags only, or also moods and gestures found in what is said (no model: by its words)',
      props: {
        options: [
          { value: 'tags', label: 'Tags only' },
          { value: 'hybrid', label: 'Tags, and from the words' },
        ],
      },
    },
  ],
  tags: ['speech', 'actions', 'tags', 'emotes', 'mood', 'gesture', 'posture', 'avatar', 'character', 'llm', 'act', 'expressions'],
  info: {
    overview:
      "Lets a character act while it speaks. A language model writes tags in its reply, like [happy] Hello! *waves*; Speech Actions takes them out, so Say holds only what to say, and fires each one as the voice reaches it: a mood for the face, a gesture to play once, or a posture to hold. The tags are limited to what this avatar can do: wire the Avatar's Expressions and Clips, and Prompt lists them for the LLM's system prompt, so it uses only those. Tags it can't match are dropped, as stage directions.",
    tips: [
      "Chain: LLM Text → Reply, LLM Done → Done; Say → Text to Speech's Text, Ready → its Speak; its Spoken → Spoken.",
      "Mood and Amount → Alive's Mood and Amount; Gesture and Play Gesture → Motion's Gesture and Play Gesture, which play it over the idle clip and blend back.",
      "Add Prompt to the LLM's system prompt (a Template node), so it knows which tags it may use.",
      'Keep the reply with its tags in the chat history, so the model keeps tagging.',
      'Without Spoken wired, cues fire as the text arrives, not as it is said.',
    ],
    pairsWith: ['llm', 'text-to-speech', 'avatar', 'avatar-presence', 'avatar-motion', 'template'],
  },
}

export default defineNode({ definition })
