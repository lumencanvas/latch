import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { fbmNoise } from '@/utils/noise'
import declaration from '@/registry/math/noise/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const x = (ctx.inputs.get('x') as number) ?? 0
  const y = (ctx.inputs.get('y') as number) ?? 0
  const z = (ctx.inputs.get('z') as number) ?? 0
  const frequency = (ctx.controls.get('frequency') as number) ?? 1
  const octaves = (ctx.controls.get('octaves') as number) ?? 1
  const seed = (ctx.controls.get('seed') as number) ?? 0

  // Offset the sample point by the seed so a different seed samples a
  // decorrelated region of the same field — keeps the executor stateless.
  const off = seed * 137.13
  const value = fbmNoise(x * frequency + off, y * frequency + off, z * frequency + off, octaves)
  const clamped = Math.max(-1, Math.min(1, value))

  return new Map<string, unknown>([
    ['value', clamped],
    ['normalized', clamped * 0.5 + 0.5],
  ])
}

export default defineNode({ ...declaration, executor })
