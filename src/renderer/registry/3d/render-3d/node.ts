import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { enterXR } from '@/services/visual/xrSession'

const FX = { effects: true }
const FX_PANEL = { surfaces: ['panel' as const], inline: true }

const definition: NodeDefinition = {
  id: 'render-3d',
  name: 'Render 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Render 3D scene to texture',
  icon: 'image',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene', required: true },
    { id: 'camera', type: 'camera3d', label: 'Camera', required: true },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'depth', type: 'texture', label: 'Depth', description: 'With Include Depth on: white at the camera, black at Depth Range and beyond' },
    { id: 'xr', type: 'string', label: 'VR / AR' },
  ],
  controls: [
    { id: 'width', type: 'number', label: 'Width', default: 512, props: { min: 64, max: 2048 } },
    { id: 'height', type: 'number', label: 'Height', default: 512, props: { min: 64, max: 2048 } },
    { id: 'includeDepth', type: 'toggle', label: 'Include Depth', default: false, description: 'Draws how far away everything is, out of Depth. It costs a second draw of the scene' },
    { id: 'depthRange', type: 'number', label: 'Depth Range', default: 10, props: { min: 0.01, max: 10000, step: 0.1 }, when: { includeDepth: true }, description: 'The distance from the camera at which Depth turns black' },
    {
      id: 'toneMapping', type: 'select', label: 'Tone Mapping', default: 'none',
      props: { options: [
        { value: 'none', label: 'None' }, { value: 'aces', label: 'ACES Filmic' },
        { value: 'agx', label: 'AgX' }, { value: 'neutral', label: 'Neutral' },
      ] },
    },
    { id: 'exposure', type: 'slider', label: 'Exposure', default: 1, props: { min: 0, max: 4, step: 0.01 }, when: { toneMapping: { ne: 'none' } } },
    { id: 'effects', type: 'toggle', label: 'Effects', default: false },
    { id: 'bloom', type: 'toggle', label: 'Bloom', default: false, when: FX },
    { id: 'bloomStrength', type: 'slider', label: 'Bloom Strength', default: 0.8, props: { min: 0, max: 3, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'bloomRadius', type: 'slider', label: 'Bloom Radius', default: 0.4, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'bloomThreshold', type: 'slider', label: 'Bloom Threshold', default: 0.8, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, bloom: true } },
    { id: 'dof', type: 'toggle', label: 'Depth of Field', default: false, when: FX },
    { id: 'focus', type: 'number', label: 'Focus Distance', default: 5, props: { min: 0.01, max: 1000, step: 0.1 }, when: { ...FX, dof: true } },
    { id: 'aperture', type: 'slider', label: 'Aperture', default: 0.5, props: { min: 0, max: 10, step: 0.01 }, when: { ...FX, dof: true } },
    { id: 'maxBlur', type: 'slider', label: 'Max Blur', default: 0.01, props: { min: 0, max: 0.05, step: 0.001 }, when: { ...FX, dof: true } },
    { id: 'ao', type: 'toggle', label: 'Ambient Occlusion', default: false, when: FX },
    { id: 'aoRadius', type: 'slider', label: 'AO Radius', default: 0.5, props: { min: 0.01, max: 4, step: 0.01 }, when: { ...FX, ao: true } },
    { id: 'aoIntensity', type: 'slider', label: 'AO Intensity', default: 1, props: { min: 0, max: 1, step: 0.01 }, when: { ...FX, ao: true } },
    { id: 'vignette', type: 'toggle', label: 'Vignette', default: false, when: FX },
    { id: 'vignetteAmount', type: 'slider', label: 'Vignette Amount', default: 1, props: { min: 0, max: 2, step: 0.01 }, when: { ...FX, vignette: true } },
  ],
  ui: {
    rows: [
      { inline: true, widgets: [{ type: 'number', bind: 'width', label: 'Width' }, { type: 'number', bind: 'height', label: 'Height' }] },
      { widgets: [{ type: 'button', bind: 'enterVR', label: 'Enter VR' }, { type: 'button', bind: 'enterAR', label: 'Enter AR' }] },
      { widgets: [{ type: 'readout', bind: 'xr', source: 'output', label: 'VR / AR' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'includeDepth', label: 'Include Depth' }] },
      { surfaces: ['panel'], when: { includeDepth: true }, widgets: [{ type: 'number', bind: 'depthRange', label: 'Depth Range' }] },
      { surfaces: ['panel'], widgets: [{ type: 'select', bind: 'toneMapping', label: 'Tone Mapping' }] },
      { surfaces: ['panel'], when: { toneMapping: { ne: 'none' } }, widgets: [{ type: 'slider', bind: 'exposure', label: 'Exposure' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'effects', label: 'Effects' }] },
      { ...FX_PANEL, when: FX, widgets: [{ type: 'toggle', bind: 'bloom', label: 'Bloom' }] },
      { surfaces: ['panel'], when: { ...FX, bloom: true }, widgets: [{ type: 'slider', bind: 'bloomStrength', label: 'Bloom Strength' }] },
      { surfaces: ['panel'], when: { ...FX, bloom: true }, widgets: [{ type: 'slider', bind: 'bloomRadius', label: 'Bloom Radius' }] },
      { surfaces: ['panel'], when: { ...FX, bloom: true }, widgets: [{ type: 'slider', bind: 'bloomThreshold', label: 'Bloom Threshold' }] },
      { ...FX_PANEL, when: FX, widgets: [{ type: 'toggle', bind: 'dof', label: 'Depth of Field' }] },
      { surfaces: ['panel'], when: { ...FX, dof: true }, widgets: [{ type: 'number', bind: 'focus', label: 'Focus Distance' }] },
      { surfaces: ['panel'], when: { ...FX, dof: true }, widgets: [{ type: 'slider', bind: 'aperture', label: 'Aperture' }] },
      { surfaces: ['panel'], when: { ...FX, dof: true }, widgets: [{ type: 'slider', bind: 'maxBlur', label: 'Max Blur' }] },
      { ...FX_PANEL, when: FX, widgets: [{ type: 'toggle', bind: 'ao', label: 'Ambient Occlusion' }] },
      { surfaces: ['panel'], when: { ...FX, ao: true }, widgets: [{ type: 'slider', bind: 'aoRadius', label: 'AO Radius' }] },
      { surfaces: ['panel'], when: { ...FX, ao: true }, widgets: [{ type: 'slider', bind: 'aoIntensity', label: 'AO Intensity' }] },
      { ...FX_PANEL, when: FX, widgets: [{ type: 'toggle', bind: 'vignette', label: 'Vignette' }] },
      { surfaces: ['panel'], when: { ...FX, vignette: true }, widgets: [{ type: 'slider', bind: 'vignetteAmount', label: 'Vignette Amount' }] },
    ],
  },
  tags: ['render', '3d', 'output', 'rasterize', 'draw', 'camera', 'scene', 'vr', 'ar', 'xr', 'webxr', 'headset', 'quest', 'vision pro'],
  info: {
    overview: 'Takes a scene and a camera and produces a rendered texture output. This is the final step in any 3D pipeline. It can also output its depth: a picture of how far away everything is.',
    tips: [
      'Increase width and height for sharper output, but watch performance on complex scenes.',
      'Turn on Include Depth for a second picture out of Depth, where nearer is brighter: mix it in as fog, find edges in it, or drive a Displacement. Set Depth Range to about how far your scene reaches, so its greys are spread over it.',
      'Connect the texture output to an image display or further processing nodes.',
      'Tone Mapping (ACES, AgX, Neutral) squeezes bright lights into range; Exposure brightens or darkens before it.',
      'Turn on Effects for Bloom, Depth of Field, Ambient Occlusion and Vignette. They run on the GPU next to the scene, so they can read its depth; each costs frame time, so turn on only what you use.',
      'Enter VR or Enter AR (in a headset’s browser, while playing) puts you in the scene: you stand on the ground below the camera, facing where it looks. In AR the room shows through instead of the background. Press again, or take the headset off, to leave. Effects and tone mapping are left out in the headset.',
      'Wire XR Input into the scene for your head, controllers and hands: a hand can be a Physics Body that Follows its position.',
    ],
    pairsWith: ['scene-3d', 'camera-3d', 'xr-input'],
  },
}

export default defineNode({
  definition,
  actions: {
    enterVR: (nodeId) => enterXR(nodeId, 'vr'),
    enterAR: (nodeId) => enterXR(nodeId, 'ar'),
  },
})
