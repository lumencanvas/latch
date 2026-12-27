import { defineNode } from '@/engine/defineNode'
import { defineNodeState } from '@/engine/nodeState'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/math/smooth/node'

// Per-node smoothing state (previous output). Outputs aren't fed back as inputs,
// so the previous value must live here, not in controls/outputs. defineNodeState
// auto-registers gc/dispose with the engine's generic lifecycle loop.
export const smoothState = defineNodeState<number>({ label: 'smooth' })

export const smoothExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const stored = smoothState.get(ctx.nodeId)
  // A non-numeric / NaN frame HOLDS the current output (fallback = previous) instead of
  // snapping toward 0; the accumulator can never be poisoned by NaN.
  const target = ctx.num('value', stored ?? 0)
  const factor = Math.max(0, Math.min(1, ctx.num('factor', 0.1)))

  // First frame (no stored state) initializes to the target, then eases toward it.
  const prev = stored ?? target
  // Frame-rate-independent exponential smoothing: `factor` is the per-frame blend at 60 fps.
  // The old linear `factor * dt * 60` over-corrected at low fps (dt 0.25 s, factor 0.1 →
  // alpha 1.5, clamped to 1 = no smoothing at all).
  const alpha = 1 - Math.pow(1 - factor, Math.max(0, ctx.deltaTime) * 60)
  const smoothed = prev + (target - prev) * alpha
  smoothState.set(ctx.nodeId, Number.isFinite(smoothed) ? smoothed : target)

  return new Map<string, unknown>([['result', smoothed]])
}

export default defineNode({ ...declaration, executor: smoothExecutor })
