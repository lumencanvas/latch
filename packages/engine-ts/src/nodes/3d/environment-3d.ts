import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { EnvironmentState, readEnv } from '../../services/visual/environment'
import declaration from '@/registry/3d/environment-3d/node'

/** The node's light (PMREM target, sky, sun, HDRI). Taken off the scene and freed on delete / Stop. */
const envs = defineNodeState<EnvironmentState>({
  label: 'environment-3d',
  dispose: (env) => env.dispose(),
})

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

export default defineNode({ ...declaration, executor })
