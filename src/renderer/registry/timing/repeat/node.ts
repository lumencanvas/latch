import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'

interface Burst {
  /** Fires still to come. */
  remaining: number
  index: number
  lastFireMs: number
  lastFireFrame: number
  /** Done fires the frame after the last trigger. */
  doneNext: boolean
}

/** Per-node burst in progress (cleared on Stop and delete). */
export const repeatState = defineNodeState<Burst>({ label: 'repeat' })

const definition: NodeDefinition = {
  id: 'repeat',
  name: 'Repeat',
  version: '1.0.0',
  category: 'timing',
  description: 'Turns one trigger into a burst: fires Count times, Spacing apart, with the index of each.',
  icon: 'repeat',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Starts a burst (restarts one in progress)' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: 'Ends a burst early' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'spacing', type: 'number', label: 'Spacing' },
  ],
  outputs: [
    { id: 'trigger', type: 'trigger', label: 'Trigger', description: 'Fires Count times per burst' },
    { id: 'index', type: 'number', label: 'Index', description: '0, 1, 2… for each fire in the burst' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires once after the last' },
    { id: 'active', type: 'boolean', label: 'Active', description: 'A burst is running' },
  ],
  controls: [
    { id: 'count', type: 'number', label: 'Count', default: 4, props: { min: 1, max: 10000, step: 1 } },
    { id: 'spacing', type: 'number', label: 'Spacing', default: 100, description: 'Time between fires, in the unit below', props: { min: 0, step: 1 } },
    {
      id: 'unit', type: 'select', label: 'Unit', default: 'ms',
      description: 'Milliseconds, or frames. Fires are always at least 2 frames apart, so each one registers as its own trigger.',
      props: { options: [{ value: 'ms', label: 'Milliseconds' }, { value: 'frames', label: 'Frames' }] },
    },
  ],
  tags: ['repeat', 'burst', 'uzi', 'ratchet', 'roll', 'times', 'loop', 'stutter', 'flam'],
  info: {
    overview:
      'Each Trigger starts a burst: Repeat fires Count times, Spacing apart, sending 0, 1, 2… out of Index with each, then fires Done. A new Trigger mid-burst starts over; Stop ends it. Fires are at least two frames apart so each registers as its own trigger.',
    tips: [
      'A drum hit through Repeat (Count 3, Spacing 60 ms) makes a ratchet or a flam.',
      'Index into a Map Range or an array lookup steps through values during the burst.',
      'Done into another node chains an action after the burst.',
    ],
    pairsWith: ['metronome', 'chance', 'counter', 'envelope'],
  },
}

const MIN_FRAMES = 2

const executor = (ctx: ExecutionContext) => {
  const now = performance.now()
  const frame = ctx.frameCount
  const count = Math.max(1, Math.min(10000, Math.round(ctx.num('count', 4))))
  const spacing = Math.max(0, ctx.num('spacing', 100))
  const frames = ctx.str('unit', 'ms') === 'frames'
  let s = repeatState.get(ctx.nodeId)

  let fire = false
  let done = false
  if (s?.doneNext) {
    done = true
    s.doneNext = false
  }
  if (ctx.trig('trigger')) {
    s = { remaining: count, index: -1, lastFireMs: -Infinity, lastFireFrame: -Infinity, doneNext: false }
    repeatState.set(ctx.nodeId, s)
    done = false
  }
  if (s && ctx.trig('stop') && s.remaining > 0) {
    s.remaining = 0
    s.doneNext = true
  }
  if (s && s.remaining > 0) {
    const framesSince = frame - s.lastFireFrame
    const due = frames ? framesSince >= Math.max(MIN_FRAMES, spacing) : framesSince >= MIN_FRAMES && now - s.lastFireMs >= spacing
    if (due) {
      fire = true
      s.index++
      s.remaining--
      s.lastFireMs = now
      s.lastFireFrame = frame
      if (s.remaining === 0) s.doneNext = true
    }
  }
  return new Map<string, unknown>([
    ['trigger', fire ? TRIGGER : 0],
    ['index', s ? Math.max(0, s.index) : 0],
    ['done', done ? TRIGGER : 0],
    ['active', !!s && (s.remaining > 0 || fire)],
  ])
}

export default defineNode({ definition, executor })
