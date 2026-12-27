import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import declaration from '@/registry/timing/lfo/node'

// Co-located (was packages/engine-ts/src/executors/input.ts lfoExecutor). The old executor computed the
// phase as `totalTime * frequency`, so ANY frequency change jumped the phase by
// `totalTime * Δf` cycles (at t = 100 s, 1 → 1.01 Hz skipped a whole cycle): modulating the
// rate glitched every frame. The phase is now integrated from deltaTime per node.
export const lfoPhase = defineNodeState<number>({ label: 'lfo' })

export const lfoExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const frequency = ctx.num('frequency', 1)
  const amplitude = ctx.num('amplitude', 1)
  const offset = ctx.num('offset', 0)
  const phaseOffset = ctx.num('phase', 0)
  const waveform = (ctx.controls.get('waveform') as string) ?? 'sine'

  let cycle = lfoPhase.get(ctx.nodeId)
  const reset = ctx.trig('reset')
  if (cycle === undefined) {
    // Seed from the global clock so LFOs of the same frequency stay in phase with each other
    // (as they were when phase was derived from totalTime), then integrate from here on.
    cycle = ctx.totalTime * frequency
    cycle -= Math.floor(cycle)
  } else if (reset) {
    cycle = 0
  } else {
    cycle += Math.max(0, ctx.deltaTime) * frequency
    cycle -= Math.floor(cycle) // keep in [0, 1) — negative frequencies run backwards
  }
  lfoPhase.set(ctx.nodeId, cycle)

  let p = cycle + phaseOffset
  p -= Math.floor(p) // [0, 1)
  let value: number
  switch (waveform) {
    case 'square':
      value = p < 0.5 ? 1 : -1
      break
    case 'triangle':
      // 0 → 1 at p=0.25 → 0 at 0.5 → -1 at 0.75 (same shape/phase as the old asin(sin) form)
      value = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4
      break
    case 'sawtooth':
      value = p * 2 - 1
      break
    case 'sine':
    default:
      value = Math.sin(p * Math.PI * 2)
  }

  return new Map([
    ['value', value * amplitude + offset],
    ['phase', p],
  ])
}

export default defineNode({ ...declaration, executor: lfoExecutor })
