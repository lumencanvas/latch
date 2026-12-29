import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE, getThreeRenderer } from '@/services/visual/ThreeRenderer'
import { convertToThreeTexture, nodeMaterials, nodeObjects, primitiveGeoKeys } from '../../shared/3d/shared'
import declaration from '@/registry/3d/heightfield-3d/node'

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

export default defineNode({ ...declaration, executor })
