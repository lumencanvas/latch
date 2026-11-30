import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { EnvironmentState, readEnv } from '@/services/visual/environment'

/** The node's light (PMREM target, sky, sun, HDRI). Taken off the scene and freed on delete / Stop. */
const envs = defineNodeState<EnvironmentState>({
  label: 'environment-3d',
  dispose: (env) => env.dispose(),
})

const SKY = { source: 'sky' }

const definition: NodeDefinition = {
  id: 'environment-3d',
  name: 'Environment',
  version: '1.0.0',
  category: '3d',
  description: 'Light a 3D scene from a studio, a sky or an HDRI, and show it behind',
  icon: 'sun',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene', required: true },
    { id: 'hdri', type: 'string', label: 'HDRI URL' },
    { id: 'intensity', type: 'number', label: 'Intensity' },
    { id: 'sunElevation', type: 'number', label: 'Sun Elevation' },
    { id: 'sunAzimuth', type: 'number', label: 'Sun Azimuth' },
  ],
  outputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene' },
    { id: 'status', type: 'string', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    {
      id: 'source', type: 'select', label: 'Light From', default: 'room',
      props: { options: [
        { value: 'room', label: 'Studio (no file)' },
        { value: 'sky', label: 'Sky (sun, haze, clouds)' },
        { value: 'hdri', label: 'HDRI file (.hdr)' },
      ] },
    },
    { id: 'intensity', type: 'slider', label: 'Intensity', default: 1, props: { min: 0, max: 4, step: 0.01 } },
    { id: 'background', type: 'toggle', label: 'Show as Background', default: true },
    { id: 'blur', type: 'slider', label: 'Background Blur', default: 0, props: { min: 0, max: 1, step: 0.01 }, when: { background: true } },
    { id: 'backgroundIntensity', type: 'slider', label: 'Background Brightness', default: 1, props: { min: 0, max: 4, step: 0.01 }, when: { background: true } },
    { id: 'onlyLight', type: 'toggle', label: 'Replace Default Lights', default: true, description: "Hides Scene 3D's fallback lights so this light shows as it is. Lights you wire into the scene stay." },
    { id: 'sunElevation', type: 'slider', label: 'Sun Elevation (°)', default: 20, props: { min: -10, max: 90, step: 0.1 }, when: SKY },
    { id: 'sunAzimuth', type: 'slider', label: 'Sun Azimuth (°)', default: 180, props: { min: 0, max: 360, step: 0.5 }, when: SKY },
    { id: 'haze', type: 'slider', label: 'Haze', default: 2, props: { min: 0, max: 20, step: 0.1 }, when: SKY },
    { id: 'clouds', type: 'slider', label: 'Clouds', default: 0.4, props: { min: 0, max: 1, step: 0.01 }, when: SKY },
    { id: 'sunLight', type: 'toggle', label: 'Sun Casts Shadows', default: true, when: SKY },
    { id: 'sunIntensity', type: 'slider', label: 'Sun Strength', default: 2, props: { min: 0, max: 10, step: 0.01 }, when: { ...SKY, sunLight: true } },
    { id: 'hdriUrl', type: 'text', label: 'HDRI URL', default: '', when: { source: 'hdri' }, description: 'An equirectangular .hdr. Or wire Open File\'s URL into HDRI URL.' },
  ],
  tags: ['environment', 'hdri', 'sky', 'ibl', 'image based lighting', 'reflections', 'skybox', 'sun', 'background', '3d'],
  info: {
    overview: 'Lights a scene the way the world does: from every direction at once, so shiny and metal materials get real reflections. Place it between Scene 3D and Render 3D. The light can come from a built-in studio, a physical sky with a sun you can move (with real shadows), or an HDRI photo of a place.',
    tips: [
      'Physical and metallic materials (Material 3D) show it best; matte ones just look evenly lit.',
      'Wire an LFO or Time into Sun Elevation for a day going by: the sky, the light and the shadows all follow.',
      'Blur the background to keep the light of a place but soften what is behind your subject.',
      'Pair with Render 3D\'s Tone Mapping (ACES or AgX): skies and HDRIs are brighter than a screen can show.',
      'Free HDRIs: polyhaven.com (CC0). Pick one with Open File and wire its URL in.',
    ],
    pairsWith: ['scene-3d', 'render-3d', 'material-3d', 'file-open'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const scene = ctx.inputs.get('scene') as THREE.Scene | undefined
  const outputs = new Map<string, unknown>()
  if (!(scene instanceof THREE.Scene)) {
    envs.delete(ctx.nodeId)
    outputs.set('scene', null)
    outputs.set('status', 'waiting for a scene')
    outputs.set('error', '')
    return outputs
  }
  const get = (id: string) => (ctx.inputs.has(id) && ctx.inputs.get(id) != null && id !== 'hdri' ? ctx.inputs.get(id) : ctx.controls.get(id))
  const settings = readEnv(get, ctx.inputs.get('hdri'))
  const env = envs.getOrCreate(ctx.nodeId, () => new EnvironmentState(getThreeRenderer().getRenderer()))
  env.apply(scene, settings, performance.now())
  outputs.set('scene', scene)
  outputs.set('status', env.status)
  outputs.set('error', env.error)
  return outputs
}

export default defineNode({ definition, executor })
