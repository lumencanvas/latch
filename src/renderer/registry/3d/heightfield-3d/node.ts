import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE, getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { convertToThreeTexture, nodeMaterials, nodeObjects, primitiveGeoKeys } from '../shared'

/**
 * Heightfield 3D (parity plan 5.6): a flat grid lifted by a texture's brightness: terrain from an
 * image, a camera, a shader or noise. The lift happens on the GPU (displacementMap), so a live
 * texture moves the surface every frame without reading pixels back. The same texture is used as
 * a bump map, because displacement on the GPU doesn't recompute the lighting normals.
 *
 * It has its own material (a wired Material 3D would be shared with other meshes, and the height
 * map would change them too); Color Map textures it.
 */
const definition: NodeDefinition = {
  id: 'heightfield-3d',
  name: 'Heightfield 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A surface lifted by a texture\'s brightness: terrain from an image, a camera, a shader or noise.',
  icon: 'mountain',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'heightMap', type: 'texture', label: 'Height Map', description: 'Brighter = higher; a live texture moves the surface' },
    { id: 'colorMap', type: 'texture', label: 'Color Map', description: 'Paints the surface (the height map itself works too)' },
    { id: 'height', type: 'number', label: 'Height', description: 'Overrides the Height control' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'width', type: 'number', label: 'Width', default: 4, props: { min: 0.01, max: 1000, step: 0.1 } },
    { id: 'depth', type: 'number', label: 'Depth', default: 4, props: { min: 0.01, max: 1000, step: 0.1 } },
    { id: 'height', type: 'number', label: 'Height', default: 1, description: 'How high white lifts above black', props: { min: -100, max: 100, step: 0.01 } },
    { id: 'resolution', type: 'number', label: 'Resolution', default: 128, description: 'Grid steps along each side: more is finer and slower', props: { min: 2, max: 512, step: 1 } },
    { id: 'color', type: 'color', label: 'Color', default: '#8fb37a' },
    { id: 'roughness', type: 'slider', label: 'Roughness', default: 0.9, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'wireframe', type: 'toggle', label: 'Wireframe', default: false },
  ],
  tags: ['heightfield', 'heightmap', 'terrain', 'landscape', 'displacement', 'displace', 'elevation', 'mountains', 'relief', 'surface', '3d', 'geometry', 'mesh'],
  info: {
    overview: 'Lays a flat grid on the ground and lifts every point by the brightness of the Height Map texture: white is Height above black. Feed it a photo for terrain, a Noise or a shader for an animated landscape, or a Webcam for a living relief of your face. Color Map paints it; without one it takes Color. Resolution sets how many grid points there are along each side.',
    tips: [
      'A blurred texture gives smoother hills; a sharp one gives cliffs and steps.',
      'Wire the same texture into Height Map and Color Map for terrain that is shaded by its own height.',
      'Negative Height carves into the ground instead of rising out of it.',
      'Wireframe with a moving noise texture is a classic synthwave landscape.',
    ],
    pairsWith: ['noise', 'webcam', 'image-loader', 'scene-3d', 'camera-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const width = Math.max(0.01, ctx.num('width', 4) || 4)
  const depth = Math.max(0.01, ctx.num('depth', 4) || 4)
  const resolution = Math.round(Math.min(512, Math.max(2, ctx.num('resolution', 128) || 2)))
  const key = `${width}|${depth}|${resolution}`

  let material = nodeMaterials.get(ctx.nodeId) as THREE.MeshStandardMaterial | undefined
  if (!(material instanceof THREE.MeshStandardMaterial)) {
    material = getThreeRenderer().createMaterial({ side: 'double' }) as THREE.MeshStandardMaterial
    nodeMaterials.set(ctx.nodeId, material)
  }
  let mesh = nodeObjects.get(ctx.nodeId) as THREE.Mesh | undefined
  if (!(mesh instanceof THREE.Mesh)) {
    mesh = new THREE.Mesh(undefined, material)
    mesh.castShadow = true
    mesh.receiveShadow = true
    nodeObjects.set(ctx.nodeId, mesh)
  }
  if (primitiveGeoKeys.get(ctx.nodeId) !== key) {
    mesh.geometry.dispose()
    // Lying flat: the grid is built in X/Y, then turned so +Z (the displacement direction) is up.
    const geometry = new THREE.PlaneGeometry(width, depth, resolution, resolution)
    geometry.rotateX(-Math.PI / 2)
    mesh.geometry = geometry
    primitiveGeoKeys.set(ctx.nodeId, key)
  }

  const heightMap = convertToThreeTexture(ctx.inputs.get('heightMap'), `${ctx.nodeId}_heightMap`, ctx.nodeId)
  const colorMap = convertToThreeTexture(ctx.inputs.get('colorMap'), `${ctx.nodeId}_colorMap`, ctx.nodeId)
  const height = ctx.num('height', 1)
  let changed = false
  const set = <K extends keyof THREE.MeshStandardMaterial>(k: K, v: THREE.MeshStandardMaterial[K]) => {
    if (material![k] !== v) {
      material![k] = v
      changed = true
    }
  }
  set('displacementMap', heightMap ?? null)
  set('bumpMap', heightMap ?? null)
  set('map', colorMap ?? null)
  set('wireframe', ctx.bool('wireframe', false))
  material.displacementScale = height
  material.bumpScale = height * 0.5
  material.roughness = Math.min(1, Math.max(0, ctx.num('roughness', 0.9)))
  material.color.set(colorMap ? '#ffffff' : ctx.str('color', '#8fb37a'))
  // A map added or removed changes the shader: three must rebuild it.
  if (changed) material.needsUpdate = true

  mesh.position.set(ctx.num('posX', 0), ctx.num('posY', 0), ctx.num('posZ', 0))
  return new Map<string, unknown>([['object', mesh]])
}

export default defineNode({ definition, executor })
