import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { ENV_BACKGROUND, ENV_LIGHT } from '../../services/visual/environment'
import { nodeSceneRefs, sceneNodeState } from '../../shared/3d/shared'
import declaration from '@/registry/3d/scene-3d/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const renderer = getThreeRenderer()
  const sceneData = renderer.getOrCreateScene(ctx.nodeId)
  const scene = sceneData.scene

  // Get objects input (can be array or single object)
  const objectsInput = ctx.inputs.get('objects')
  const backgroundColorHex = (ctx.controls.get('backgroundColor') as string) ?? '#000000'
  const showGrid = (ctx.controls.get('showGrid') as boolean) ?? false

  // Background: mutate in place (was a new Color per frame). An Environment 3D node downstream may
  // own it instead (it sets the flag), and then this leaves it alone.
  if (!scene.userData[ENV_BACKGROUND]) {
    if (scene.background instanceof THREE.Color) scene.background.set(backgroundColorHex)
    else scene.background = new THREE.Color(backgroundColorHex)
  }

  // Persistent helpers. This used to clearScene() every frame — which DISPOSED every upstream
  // mesh's geometry + material (forcing a re-upload and shader recompile per frame) — then
  // re-created the grid and two fallback lights each frame. Now the scene is diffed instead:
  // upstream objects are only attached/detached, never disposed here.
  let st = sceneNodeState.get(ctx.nodeId)
  if (!st) {
    const ambient = new THREE.AmbientLight(0xffffff, 0.6)
    const directional = new THREE.DirectionalLight(0xffffff, 0.8)
    directional.position.set(5, 10, 7)
    st = { grid: null, ambient, directional, current: new Set() }
    sceneNodeState.set(ctx.nodeId, st)
  }

  if (showGrid && !st.grid) st.grid = new THREE.GridHelper(10, 10, 0x444444, 0x222222)
  if (st.grid) {
    if (st.grid.parent !== scene) scene.add(st.grid)
    st.grid.visible = showGrid
  }

  // Track what we're adding this frame
  const sceneRef = { objects: [] as THREE.Object3D[], lights: [] as THREE.Light[] }
  let hasLight = false
  const next = new Set<THREE.Object3D>()

  if (objectsInput) {
    const objects = Array.isArray(objectsInput) ? objectsInput : [objectsInput]
    for (const obj of objects) {
      if (obj instanceof THREE.Object3D && !next.has(obj)) {
        next.add(obj)
        if (obj.parent !== scene) scene.add(obj)
        sceneRef.objects.push(obj)
        if (obj instanceof THREE.Light) {
          hasLight = true
          sceneRef.lights.push(obj)
        }
      }
    }
  }

  // Detach objects that are no longer wired (still owned by their own nodes)
  for (const obj of st.current) {
    if (!next.has(obj) && obj.parent === scene) scene.remove(obj)
  }
  st.current = next

  // Default lighting only if no lights present (an Environment 3D node lighting the scene counts)
  const lit = hasLight || !!scene.userData[ENV_LIGHT]
  for (const light of [st.ambient, st.directional]) {
    if (light.parent !== scene) scene.add(light)
    light.visible = !lit
  }

  nodeSceneRefs.set(ctx.nodeId, sceneRef)

  const outputs = new Map<string, unknown>()
  outputs.set('scene', scene)
  return outputs
}

export default defineNode({ ...declaration, executor })
