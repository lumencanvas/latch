import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const MOODS = ['neutral', 'happy', 'sad', 'angry', 'relaxed', 'surprised']
const label = (s: string) => s[0].toUpperCase() + s.slice(1)

const definition: NodeDefinition = {
  id: 'avatar-presence',
  name: 'Alive',
  version: '1.0.0',
  category: 'characters',
  description: 'Makes an avatar look present: arms down, breathing, blinking, looking around, a mood on its face',
  icon: 'heart-pulse',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar node' },
    { id: 'lookX', type: 'number', label: 'Look X' },
    { id: 'lookY', type: 'number', label: 'Look Y' },
    { id: 'lookZ', type: 'number', label: 'Look Z' },
    { id: 'mood', type: 'string', label: 'Mood', description: 'happy, sad, angry, relaxed, surprised or neutral; overrides the control' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the mood is, 0–1' },
    { id: 'mode', type: 'string', label: 'Mode', description: 'listen, talk or think; overrides the control' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'blink', type: 'number', label: 'Blink', description: 'How closed the eyes are, 0–1' },
    { id: 'breath', type: 'number', label: 'Breath', description: 'How full the lungs are, 0–1' },
    { id: 'averted', type: 'boolean', label: 'Looking Away' },
  ],
  controls: [
    { id: 'armsDown', type: 'toggle', label: 'Arms Down', default: true, description: 'Out of the T pose; turn off when a Clip Player moves the arms' },
    { id: 'breathe', type: 'toggle', label: 'Breathe', default: true },
    { id: 'blink', type: 'toggle', label: 'Blink', default: true },
    { id: 'look', type: 'toggle', label: 'Look Around', default: true, description: 'Eyes and head toward the Look point, with small glances away' },
    { id: 'lookX', type: 'number', label: 'Look X', default: 0, description: 'Where it looks, in metres from its feet: sideways (its left is +X)', props: { step: 0.1 } },
    { id: 'lookY', type: 'number', label: 'Look Y', default: 1.4, description: 'Height', props: { step: 0.1 } },
    { id: 'lookZ', type: 'number', label: 'Look Z', default: 2, description: 'In front of it', props: { step: 0.1 } },
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'listen', description: 'How often it looks away: least when listening, most when thinking',
      props: { options: ['listen', 'talk', 'think'].map((m) => ({ value: m, label: label(m) })) },
    },
    { id: 'mood', type: 'select', label: 'Mood', default: 'neutral', description: 'Neutral rests at a slight smile', props: { options: MOODS.map((m) => ({ value: m, label: label(m) })) } },
    { id: 'amount', type: 'slider', label: 'Amount', default: 0.7, props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['alive', 'presence', 'idle', 'blink', 'breathe', 'breathing', 'gaze', 'look at', 'eyes', 'mood', 'emotion', 'avatar', 'character', 'vtuber', 'npc'],
  info: {
    overview:
      'Brings an avatar to life without any animation files: its arms come down from the T pose, its chest breathes, it blinks, and its eyes and head turn toward the Look point with the small glances away people make (more often in Talk and Think mode). Its face rests at a slight smile, or eases into the Mood you choose. Wire an Avatar into it and its output on to Scene 3D.',
    tips: [
      'Wire a webcam face position or a moving object into Look X/Y/Z so it follows someone.',
      'Alive owns the face\'s moods and blink: set the mood here. The Avatar\'s Expression still works for mouth shapes (aa, oh…).',
      'With a Clip Player before Alive, turn Arms down off; breathing and looking still play on top of the clip.',
      'Blink and Breath are outputs too: drive a light or a sound from them.',
    ],
    pairsWith: ['avatar', 'scene-3d', 'clip-player', 'mediapipe-face'],
  },
}

export default defineNode({ definition })
