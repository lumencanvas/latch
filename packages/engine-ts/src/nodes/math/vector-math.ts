import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/vector-math/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const ax = ctx.num('ax', 0)
  const ay = ctx.num('ay', 0)
  const az = ctx.num('az', 0)
  const bx = ctx.num('bx', 0)
  const by = ctx.num('by', 0)
  const bz = ctx.num('bz', 0)
  const scalar = ctx.num('scalar', 1)
  const operation = (ctx.controls.get('operation') as string) ?? 'Add'

  let x: number, y: number, z: number

  switch (operation) {
    case 'Add':
      x = ax + bx
      y = ay + by
      z = az + bz
      break
    case 'Subtract':
      x = ax - bx
      y = ay - by
      z = az - bz
      break
    case 'Cross':
      x = ay * bz - az * by
      y = az * bx - ax * bz
      z = ax * by - ay * bx
      break
    case 'Normalize': {
      const mag = Math.sqrt(ax * ax + ay * ay + az * az)
      if (mag > 0) {
        x = ax / mag
        y = ay / mag
        z = az / mag
      } else {
        x = y = z = 0
      }
      break
    }
    case 'Scale':
      x = ax * scalar
      y = ay * scalar
      z = az * scalar
      break
    case 'Lerp':
      x = ax + (bx - ax) * scalar
      y = ay + (by - ay) * scalar
      z = az + (bz - az) * scalar
      break
    case 'Dot': {
      const dot = ax * bx + ay * by + az * bz
      x = dot
      y = dot
      z = dot
      break
    }
    default:
      x = ax + bx
      y = ay + by
      z = az + bz
  }

  // Dot is a scalar (carried on X/Y/Z alike): its magnitude is |dot|, not |(d,d,d)| = |d|·√3.
  const magnitude = operation === 'Dot' ? Math.abs(x) : Math.sqrt(x * x + y * y + z * z)

  return new Map([
    ['x', x],
    ['y', y],
    ['z', z],
    ['magnitude', magnitude],
  ])
}

export default defineNode({ ...declaration, executor })
