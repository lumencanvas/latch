import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import declaration from '@/registry/timing/ramp/node'

/**
 * Ramp (June roadmap Phase 5, "a phasor/ramp timing node"): a value climbing from 0 to 1, either
 * over and over at a rate (a phasor: Max's phasor~, TouchDesigner's ramp) or once over a duration
 * when started. The phase is integrated from deltaTime, so changing the rate never jumps it.
 */
interface RampState {
  /** 0–1 through the current cycle (or the one-shot). */
  phase: number
  running: boolean
  mode: string
  autoStarted: boolean
}

export const rampState = defineNodeState<RampState>({ label: 'ramp' })

const executor = (ctx: ExecutionContext) => {
  const mode = ctx.str('mode', 'loop') === 'once' ? 'once' : 'loop'
  let s = rampState.get(ctx.nodeId)
  if (!s || s.mode !== mode) {
    s = { phase: 0, running: mode === 'loop', mode, autoStarted: false }
    rampState.set(ctx.nodeId, s)
  }
  const dt = Math.max(0, ctx.deltaTime)
  let wrap = false

  if (ctx.trig('reset')) {
    s.phase = 0
    s.running = mode === 'loop'
  }
  const start = ctx.trig('start') || (mode === 'once' && !s.autoStarted && ctx.bool('autoStart', false))
  s.autoStarted = true
  if (start) {
    s.phase = 0
    s.running = true
  } else if (mode === 'loop') {
    const rate = ctx.num('rate', 1)
    const next = s.phase + dt * rate
    wrap = next >= 1 || next < 0
    s.phase = next - Math.floor(next)
  } else if (s.running) {
    const duration = ctx.num('duration', 1)
    s.phase = duration > 0 ? Math.min(1, s.phase + dt / duration) : 1
    if (s.phase >= 1) {
      s.running = false
      wrap = true
    }
  }

  const from = ctx.num('from', 0)
  const to = ctx.num('to', 1)
  return new Map<string, unknown>([
    ['value', from + (to - from) * s.phase],
    ['phase', s.phase],
    ['wrap', wrap ? TRIGGER : 0],
    ['running', s.running],
  ])
}

export default defineNode({ ...declaration, executor })
