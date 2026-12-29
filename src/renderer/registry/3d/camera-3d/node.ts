import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const ORBITING = { mode: { in: ['orbit', 'first-person'] } }

const definition: NodeDefinition = {
  id: 'camera-3d',
  name: 'Camera 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Perspective or orthographic camera',
  icon: 'camera',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
    { id: 'targetX', type: 'number', label: 'Target X' },
    { id: 'targetY', type: 'number', label: 'Target Y' },
    { id: 'targetZ', type: 'number', label: 'Target Z' },
    { id: 'yaw', type: 'number', label: 'Yaw', description: 'Degrees around; overrides the Yaw control', when: ORBITING },
    { id: 'pitch', type: 'number', label: 'Pitch', description: 'Degrees up; overrides the Pitch control', when: ORBITING },
    { id: 'distance', type: 'number', label: 'Distance', description: 'Overrides the Distance control', when: { mode: { in: ['orbit', 'follow'] } } },
    { id: 'follow', type: 'object3d', label: 'Follow', description: 'The object to follow (its heading too)', when: { mode: 'follow' } },
    { id: 'shake', type: 'trigger', label: 'Shake', description: 'A jolt of camera shake, dying away' },
  ],
  outputs: [
    { id: 'camera', type: 'camera3d', label: 'Camera' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'fixed', description: 'Fixed: Position looking at Target. Orbit: around Target. Follow: behind an object. First person: from Position, looking by Yaw and Pitch',
      props: { options: [{ value: 'fixed', label: 'Fixed' }, { value: 'orbit', label: 'Orbit' }, { value: 'follow', label: 'Follow' }, { value: 'first-person', label: 'First person' }] },
    },
    { id: 'yaw', type: 'number', label: 'Yaw (°)', default: 0, description: '0 looks at the front (from +Z)', when: ORBITING, props: { min: -360, max: 360, step: 1 } },
    { id: 'pitch', type: 'number', label: 'Pitch (°)', default: 20, description: 'Up from level', when: ORBITING, props: { min: -85, max: 85, step: 1 } },
    { id: 'distance', type: 'number', label: 'Distance', default: 6, description: 'From Target (orbit) or behind the object (follow)', when: { mode: { in: ['orbit', 'follow'] } }, props: { min: 0.1, max: 1000, step: 0.1 } },
    { id: 'autoRotate', type: 'number', label: 'Auto-rotate (°/s)', default: 0, description: 'Keeps turning around Target', when: { mode: 'orbit' }, props: { min: -360, max: 360, step: 1 } },
    { id: 'shakeAmount', type: 'number', label: 'Shake Amount', default: 0.3, description: 'How hard Shake jolts it', props: { min: 0, max: 5, step: 0.01 } },
    { id: 'type', type: 'select', label: 'Type', default: 'perspective', props: { options: ['perspective', 'orthographic'] } },
    { id: 'fov', type: 'number', label: 'FOV', default: 50, props: { min: 10, max: 120 } },
    { id: 'near', type: 'number', label: 'Near', default: 0.1 },
    { id: 'far', type: 'number', label: 'Far', default: 1000 },
    { id: 'orthoSize', type: 'number', label: 'Ortho Size', default: 5 },
    { id: 'posX', type: 'number', label: 'Position X', default: 0 },
    { id: 'posY', type: 'number', label: 'Position Y', default: 2 },
    { id: 'posZ', type: 'number', label: 'Position Z', default: 5 },
    { id: 'targetX', type: 'number', label: 'Target X', default: 0 },
    { id: 'targetY', type: 'number', label: 'Target Y', default: 0 },
    { id: 'targetZ', type: 'number', label: 'Target Z', default: 0 },
    { id: 'audioListener', type: 'toggle', label: 'Audio Listener', default: false, description: 'Hear 3D Panner sounds from this camera\'s position and direction (one camera at a time)' },
  ],
  tags: ['camera', '3d', 'view', 'perspective', 'orthographic', 'lens', 'orbit', 'follow', 'chase cam', 'first person', 'fps', 'shake', 'turntable'],
  info: {
    overview: 'Defines the viewpoint used to render a 3D scene, in perspective (with foreshortening, like an eye) or orthographic (parallel lines stay parallel). Mode sets how it moves: Fixed sits at Position looking at Target; Orbit circles Target at a Yaw, Pitch and Distance (Auto-rotate makes a turntable); Follow trails behind a wired object, smoothly, turning with it; First person looks out from Position by Yaw and Pitch. Shake jolts it, dying away. Connect it to Render 3D alongside a scene.',
    tips: [
      'Orbit with Pointer X into Yaw and Y into Pitch lets you look around a model by moving the mouse.',
      'Follow a Transform 3D that you move to make a chase camera; it turns as the object turns.',
      'Shake from an Edge on the audio level jolts the view on every beat.',
      'Lower the FOV (30-40) for a telephoto look or raise it (90+) for a wide-angle feel.',
      'Switch to orthographic mode for UI mockups or isometric game views.',
      'Animate the position inputs with an LFO or time node to create camera sweeps.',
      'Turn on Audio listener so 3D Panner sounds are heard from where the camera is, facing where it looks.',
    ],
    pairsWith: ['render-3d', 'scene-3d', 'transform-3d'],
  },
}

export default defineNode({ definition })
