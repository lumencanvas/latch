import type * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { sharedPicture } from '@/services/share/pictures'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import declaration from '@/registry/inputs/syphon-spout-in/node'

/** The nodes that receive, and each one's texture. */
const receiving = defineNodeState<{ texture: THREE.Texture | null }>({
  label: 'syphon-spout-in',
  dispose: (state, id) => {
    sharedPicture(id, null)
    state.texture?.dispose()
  },
})

function nothing(error?: string | null): Map<string, unknown> {
  const out = new Map<string, unknown>([['texture', null], ['width', 0], ['height', 0], ['connected', false]])
  if (error) out.set('_error', error)
  return out
}

const executor = (ctx: ExecutionContext) => {
  if (!(ctx.controls.get('enabled') ?? true)) {
    receiving.delete(ctx.nodeId)
    return nothing()
  }
  const state = receiving.getOrCreate(ctx.nodeId, () => ({ texture: null }))
  const source = String(ctx.controls.get('source') ?? '').trim()
  const { picture, error } = sharedPicture(ctx.nodeId, { source, flip: !!ctx.controls.get('flip') })
  if (error || !picture) return nothing(error)

  const renderer = getThreeShaderRenderer()
  if (state.texture) renderer.updateTexture(state.texture, picture.image)
  else state.texture = renderer.createTexture(picture.image, ctx.nodeId)
  return new Map<string, unknown>([
    ['texture', state.texture],
    ['width', picture.width],
    ['height', picture.height],
    ['connected', true],
  ])
}

export default defineNode({ ...declaration, executor })
