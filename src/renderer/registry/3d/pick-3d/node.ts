import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { TRIGGER } from '@/engine/trigger'
import { defineNodeState } from '@/engine/nodeState'

/**
 * Pick 3D (parity plan 5.7): what is under a point of the camera's view. x and y are 0–1 from
 * the left and from the bottom, as the Pointer node gives them, so Pointer → Pick 3D is a hover or a
 * click on 3D objects. A ray from the camera through that point finds the nearest visible object.
 */
const pickState = defineNodeState<{ last: THREE.Object3D | null }>({ label: 'pick-3d' })
const raycaster = new THREE.Raycaster()
raycaster.params.Line = { threshold: 0.05 }
raycaster.params.Points = { threshold: 0.05 }

const definition: NodeDefinition = {
  id: 'pick-3d',
  name: 'Pick 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Finds the 3D object under a point of the camera\'s view: hover and click on 3D scenes.',
  icon: 'mouse-pointer-click',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'scene', type: 'scene3d', label: 'Scene', required: true },
    { id: 'camera', type: 'camera3d', label: 'Camera', required: true },
    { id: 'x', type: 'number', label: 'X', description: '0–1 from the left (Pointer X)' },
    { id: 'y', type: 'number', label: 'Y', description: '0–1 from the bottom (Pointer Y)' },
  ],
  outputs: [
    { id: 'hit', type: 'boolean', label: 'Hit', description: 'Something is under the point' },
    { id: 'object', type: 'object3d', label: 'Object', description: 'The nearest object under the point' },
    { id: 'name', type: 'string', label: 'Name', description: 'Its name (a glTF part\'s name), or its type' },
    { id: 'point', type: 'array', label: 'Point', description: 'Where the ray meets it, [x, y, z]' },
    { id: 'normal', type: 'array', label: 'Normal', description: 'Which way the surface faces there, [x, y, z]' },
    { id: 'distance', type: 'number', label: 'Distance', description: 'From the camera' },
    { id: 'changed', type: 'trigger', label: 'Changed', description: 'Fires when the object under the point changes (onto, off or across)' },
  ],
  controls: [
    { id: 'x', type: 'number', label: 'X', default: 0.5, description: 'Used when X is not wired', props: { min: 0, max: 1, step: 0.01 } },
    { id: 'y', type: 'number', label: 'Y', default: 0.5, description: 'Used when Y is not wired', props: { min: 0, max: 1, step: 0.01 } },
  ],
  tags: ['pick', 'raycast', 'ray', 'hover', 'click', 'select', 'mouse', 'pointer', 'hit test', 'intersect', '3d', 'interaction'],
  info: {
    overview: 'Answers "what is under this point?" for a 3D scene. Wire the same Scene and Camera that go into Render 3D, and a Pointer\'s X and Y: Hit says whether the pointer is over something, Object and Name say what, Point and Normal say exactly where on its surface, and Changed fires as the pointer moves from one object to another. With X and Y at 0.5 it is what the camera looks straight at.',
    tips: [
      'Pointer Down + Hit makes a click on a 3D object; Changed is a hover in or out.',
      'Point into a Transform 3D moves a marker to where you point, on any surface.',
      'Name tells parts of a glTF model apart (the names come from the model file).',
      'Only visible objects are picked: hide one to make it click-through.',
    ],
    pairsWith: ['pointer', 'render-3d', 'scene-3d', 'camera-3d', 'transform-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const scene = ctx.inputs.get('scene')
  const camera = ctx.inputs.get('camera')
  const st = pickState.getOrCreate(ctx.nodeId, () => ({ last: null }))
  const out = new Map<string, unknown>([['hit', false], ['object', null], ['name', ''], ['point', []], ['normal', []], ['distance', 0], ['changed', 0]])
  if (!(scene instanceof THREE.Object3D) || !(camera instanceof THREE.Camera)) {
    if (st.last) { st.last = null; out.set('changed', TRIGGER) }
    return out
  }
  const x = ctx.num('x', 0.5)
  const y = ctx.num('y', 0.5)
  scene.updateMatrixWorld()
  camera.updateMatrixWorld()
  raycaster.setFromCamera(new THREE.Vector2(x * 2 - 1, y * 2 - 1), camera)
  // Nearest visible object (a hidden parent hides its children; lights and helpers aren't hit).
  // Not pickable: helpers (the grid, axes), particle batches (an invisible plane at the emitter),
  // or anything marked `userData.noPick`.
  const pickable = (o: THREE.Object3D | null): boolean => {
    for (let p = o; p; p = p.parent) if (!p.visible || p.userData?.noPick || p.type.endsWith('Helper')) return false
    return o!.type !== 'VFXBatch'
  }
  const hit = raycaster.intersectObjects(scene.children, true).find((h) => pickable(h.object))
  const object = hit?.object ?? null
  if (object !== st.last) { st.last = object; out.set('changed', TRIGGER) }
  if (!hit) return out
  const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null
  out.set('hit', true)
  out.set('object', hit.object)
  out.set('name', hit.object.name || hit.object.type)
  out.set('point', [hit.point.x, hit.point.y, hit.point.z])
  out.set('normal', normal ? [normal.x, normal.y, normal.z] : [])
  out.set('distance', hit.distance)
  return out
}

export default defineNode({ definition, executor })
