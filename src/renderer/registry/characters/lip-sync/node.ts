import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'lip-sync',
  name: 'Lip Sync',
  version: '1.0.0',
  category: 'characters',
  description: 'Moves an avatar\'s mouth with a voice: the exact mouth of a bellows voice, or any sound by its level',
  icon: 'mic-vocal',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar (or Alive)' },
    { id: 'audio', type: 'audio', label: 'Voice', description: 'Speak, Singer, Vocal Keys or Beatbox for an exact mouth; any audio by its level' },
    { id: 'strength', type: 'number', label: 'Strength', description: 'Overrides the control, 0–1' },
    {
      id: 'text',
      type: 'string',
      label: 'Text',
      description: "What a voice Lip Sync can't hear is saying (the system voice): Speech Actions' Say, or Text to Speech's text. With Spoken and Speaking",
    },
    { id: 'spoken', type: 'number', label: 'Spoken', description: "Text to Speech's Spoken: each word's mouth as the voice reaches it. Needs Speaking" },
    { id: 'speaking', type: 'boolean', label: 'Speaking', description: "Text to Speech's Speaking: when the voice starts and stops. Needs Spoken" },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'open', type: 'number', label: 'Open', description: 'How open the mouth is, 0–1' },
    { id: 'vowel', type: 'string', label: 'Vowel', description: 'The strongest mouth shape now: aa, ih, ou, ee, oh, or empty when closed' },
    { id: 'source', type: 'string', label: 'Source', description: 'voice (a bellows voice\'s own mouth), level (read from the sound), words (from Text and Spoken) or silent' },
  ],
  controls: [
    { id: 'strength', type: 'slider', label: 'Strength', default: 1, description: 'How far the mouth moves', props: { min: 0, max: 1, step: 0.01 } },
    {
      id: 'mode', type: 'select', label: 'Read', default: 'auto', description: 'Auto follows a bellows voice\'s mouth when the audio is one, and the level otherwise',
      props: { options: [{ value: 'auto', label: 'Auto' }, { value: 'level', label: 'Level only' }] },
    },
    { id: 'sensitivity', type: 'slider', label: 'Sensitivity', default: 4, description: 'Level mode: how much a quiet sound opens the mouth', props: { min: 0.5, max: 20, step: 0.1 } },
  ],
  tags: ['lip sync', 'lipsync', 'mouth', 'visemes', 'talking', 'speech', 'avatar', 'character', 'vtuber', 'puppet', 'voice'],
  info: {
    overview:
      'Makes an avatar talk or sing. Wire the avatar into Avatar and a sound into Voice. A bellows voice (Speak, Singer, Vocal Keys, Beatbox) gives the exact mouth it is sounding, jaw, lips and tongue; any other sound (a microphone, a music file, text to speech) moves the mouth by its loudness and vowel colour, with Sensitivity for quiet sources. The mouth shapes are the five every VRM has (aa, ih, ou, ee, oh); other avatars map them.',
    tips: [
      'Speak → Lip Sync for a talking head: the mouth matches every word, because it reads the voice itself.',
      'The Voice wire only listens: send the voice to an Audio Output too to hear it.',
      'Open and Vowel are outputs: light a mouth LED or drive a shader with them.',
      'Works with Alive: its face keeps the mood while Lip Sync moves the mouth. Between words Lip Sync lets go of the mouth, so a Face → Avatar or the Avatar\'s Expression shows.',
      "Text to Speech's system voice can't be heard by the page: wire the text it says into Text, and its Spoken and Speaking, and the mouth shapes each word as the voice reaches it.",
    ],
    pairsWith: ['avatar', 'avatar-presence', 'bellows-speak', 'bellows-singer', 'audio-input', 'text-to-speech', 'speech-actions'],
  },
}

export default defineNode({ definition })
