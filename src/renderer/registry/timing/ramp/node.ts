import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'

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

const definition: NodeDefinition = {
  id: 'ramp',
  name: 'Ramp',
  version: '1.0.0',
  category: 'timing',
  description: 'A value that climbs from From to To: over and over at a rate (a phasor), or once over a duration when started.',
  icon: 'trending-up',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'start', type: 'trigger', label: 'Start', description: 'From the beginning (Once: runs it; Loop: restarts the cycle)' },
    { id: 'reset', type: 'trigger', label: 'Reset', description: 'Back to From (Once: and stops)' },
    { id: 'rate', type: 'number', label: 'Rate', description: 'Overrides the Rate control (cycles a second)', when: { mode: 'loop' } },
    { id: 'duration', type: 'number', label: 'Duration', description: 'Overrides the Duration control (seconds)', when: { mode: 'once' } },
  ],
  outputs: [
    { id: 'value', type: 'number', label: 'Value', description: 'From → To' },
    { id: 'phase', type: 'number', label: 'Phase', description: '0–1 through the cycle' },
    { id: 'wrap', type: 'trigger', label: 'Wrap / Done', description: 'Loop: fires as each cycle starts again. Once: fires when it reaches To' },
    { id: 'running', type: 'boolean', label: 'Running' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Mode', default: 'loop', description: 'Loop climbs again and again; Once climbs one time when started',
      props: { options: [{ value: 'loop', label: 'Loop (phasor)' }, { value: 'once', label: 'Once' }] },
    },
    { id: 'rate', type: 'number', label: 'Rate (Hz)', default: 1, description: 'Cycles a second; negative runs it backwards', when: { mode: 'loop' }, props: { min: -50, max: 50, step: 0.01 } },
    { id: 'duration', type: 'number', label: 'Duration (s)', default: 1, description: 'How long one climb takes', when: { mode: 'once' }, props: { min: 0, max: 3600, step: 0.01 } },
    { id: 'from', type: 'number', label: 'From', default: 0, description: 'Where it starts', props: { step: 0.01 } },
    { id: 'to', type: 'number', label: 'To', default: 1, description: 'Where it ends', props: { step: 0.01 } },
    { id: 'autoStart', type: 'toggle', label: 'Start on Play', default: false, description: 'Once: run as soon as the flow plays', when: { mode: 'once' } },
  ],
  tags: ['ramp', 'phasor', 'phasor~', 'sawtooth', 'saw', 'line', 'line~', 'timer', 'progress', 'fade', 'tween', 'animation', 'timer chop', 'linear', 'one shot'],
  info: {
    overview: 'Gives a value that climbs steadily from From to To. In Loop it starts over at the top, at Rate cycles a second: a phasor, the clock behind sequencers, scanning and rotation. In Once it climbs one time, over Duration seconds, when Start fires, then holds at To and fires Done: fades, wipes and transitions. Phase is always 0–1, ready for an Easing node to shape the motion.',
    tips: [
      'Ramp → Easing → anything gives smooth starts and stops; Phase into a Map Range reaches any range.',
      'Wrap fires once a cycle: a steady pulse at any rate, in step with the ramp.',
      'Once with a long Duration and Done into the next Ramp\'s Start chains steps of a show.',
      'Edge on Value fires when the ramp passes a point of your choosing.',
    ],
    pairsWith: ['easing', 'map-range', 'edge', 'lfo', 'interval'],
  },
}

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

export default defineNode({ definition, executor })
