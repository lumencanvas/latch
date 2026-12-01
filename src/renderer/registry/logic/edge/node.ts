import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'

/**
 * Edge (June roadmap Phase 5, "an edge (rising/falling/both) logic node"): fires when a value
 * crosses a threshold. Hysteresis keeps a noisy value hovering at the threshold from firing again
 * and again: after going high it must fall below threshold − hysteresis to count as low.
 */
export const edgeState = defineNodeState<boolean>({ label: 'edge' })

const definition: NodeDefinition = {
  id: 'edge',
  name: 'Edge',
  version: '1.0.0',
  category: 'logic',
  description: 'Fires when a value crosses a threshold: on the way up, on the way down, or both.',
  icon: 'activity',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'number', label: 'Value', description: 'A number (or a true/false, as 1/0)' },
    { id: 'threshold', type: 'number', label: 'Threshold', description: 'Overrides the Threshold control' },
  ],
  outputs: [
    { id: 'edge', type: 'trigger', label: 'Edge', description: 'Fires on the crossings chosen in Direction' },
    { id: 'rising', type: 'trigger', label: 'Rising', description: 'Fires when it goes above the threshold' },
    { id: 'falling', type: 'trigger', label: 'Falling', description: 'Fires when it goes back below' },
    { id: 'high', type: 'boolean', label: 'High', description: 'Above the threshold now' },
  ],
  controls: [
    {
      id: 'direction', type: 'select', label: 'Direction', default: 'rising', description: 'Which crossings Edge fires on',
      props: { options: [{ value: 'rising', label: 'Rising (going up)' }, { value: 'falling', label: 'Falling (going down)' }, { value: 'both', label: 'Both' }] },
    },
    { id: 'threshold', type: 'number', label: 'Threshold', default: 0.5, description: 'The level to cross', props: { step: 0.01 } },
    { id: 'hysteresis', type: 'number', label: 'Hysteresis', default: 0, description: 'How far back below it must fall before it can fire again (ignores jitter)', props: { min: 0, step: 0.01 } },
  ],
  tags: ['edge', 'edge detect', 'rising edge', 'falling edge', 'threshold', 'crossing', 'schmitt trigger', 'hysteresis', 'onset', 'zero crossing', 'edge~', 'trigger', 'logic'],
  info: {
    overview: 'Turns a changing value into triggers: Rising fires as it goes above Threshold, Falling as it comes back below, and Edge on whichever crossings Direction picks. High says which side it is on now. Hysteresis makes it a Schmitt trigger: once high, it must fall below Threshold − Hysteresis to be low again, so a noisy sensor sitting on the line fires once, not every frame.',
    tips: [
      'Audio Analyzer level → Edge → a flash or a sample: an onset trigger, with Hysteresis against flicker.',
      'Ramp → Edge fires once a cycle at the point you set with Threshold.',
      'A distance or pressure sensor → Edge with Hysteresis gives clean "came close" / "went away" triggers.',
    ],
    pairsWith: ['ramp', 'audio-analyzer', 'counter', 'gate', 'changed'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const raw = ctx.inputs.get('value') ?? ctx.controls.get('value')
  const value = typeof raw === 'boolean' ? (raw ? 1 : 0) : Number(raw ?? 0)
  const threshold = ctx.num('threshold', 0.5)
  const hysteresis = Math.max(0, ctx.num('hysteresis', 0))
  const prev = edgeState.get(ctx.nodeId)
  let high: boolean
  if (!Number.isFinite(value)) high = prev ?? false
  else if (prev === undefined) high = value > threshold // first frame: where it is, no edge
  else high = prev ? value >= threshold - hysteresis : value > threshold
  edgeState.set(ctx.nodeId, high)

  const rising = prev === false && high
  const falling = prev === true && !high
  const direction = ctx.str('direction', 'rising')
  const edge = direction === 'both' ? rising || falling : direction === 'falling' ? falling : rising
  return new Map<string, unknown>([
    ['edge', edge ? TRIGGER : 0],
    ['rising', rising ? TRIGGER : 0],
    ['falling', falling ? TRIGGER : 0],
    ['high', high],
  ])
}

export default defineNode({ definition, executor })
