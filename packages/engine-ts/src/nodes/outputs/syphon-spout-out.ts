import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { sharePicture } from '@/services/share/pictures'
import declaration from '@/registry/outputs/syphon-spout-out/node'

/** The nodes that share: each lets go on Stop and when it's deleted. */
const sharing = defineNodeState<true>({ label: 'syphon-spout-out', dispose: (_, id) => void sharePicture(id, null, null) })

const executor = (ctx: ExecutionContext) => {
  if (!(ctx.controls.get('enabled') ?? true)) {
    sharing.delete(ctx.nodeId)
    return new Map<string, unknown>([['sharing', false]])
  }
  const name = String(ctx.controls.get('name') ?? '').trim() || 'LATCH'
  const input = ctx.inputs.get('texture')
  sharing.set(ctx.nodeId, true)
  const error = sharePicture(ctx.nodeId, { name, flip: !!ctx.controls.get('flip') }, input instanceof THREE.Texture ? input : null)
  const out = new Map<string, unknown>([['sharing', !error]])
  if (error) out.set('_error', error)
  return out
}

export default defineNode({ ...declaration, executor })
