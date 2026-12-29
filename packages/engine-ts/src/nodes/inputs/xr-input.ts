import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { latestXRInput } from '@/services/visual/xrSession'
import declaration from '@/registry/inputs/xr-input/node'

const executor = (ctx: ExecutionContext) => {
  const state = latestXRInput()
  const side = ctx.str('side', 'right') === 'left' ? 'left' : 'right'
  const h = state[side]
  const out = new Map<string, unknown>()
  out.set('x', h.x).set('y', h.y).set('z', h.z)
  out.set('rotX', h.rotX).set('rotY', h.rotY).set('rotZ', h.rotZ)
  out.set('trigger', h.trigger).set('select', h.select).set('squeeze', h.squeeze)
  out.set('stickX', h.stickX).set('stickY', h.stickY)
  out.set('buttonA', h.buttonA).set('buttonB', h.buttonB)
  out.set('landmarks', h.landmarks).set('tracked', h.tracked)
  const head = state.head
  out.set('headX', head.x).set('headY', head.y).set('headZ', head.z)
  out.set('headRotX', head.rotX).set('headRotY', head.rotY).set('headRotZ', head.rotZ)
  const where = side === 'left' ? 'Left' : 'Right'
  out.set(
    'status',
    !state.mode
      ? 'Not in VR or AR: press Enter VR on a Render 3D'
      : !h.tracked
        ? `${where} hand not seen`
        : `${where} ${h.hand ? 'hand' : 'controller'}`,
  )
  return out
}

export default defineNode({ ...declaration, executor })
