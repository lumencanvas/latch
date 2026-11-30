import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { binCount, binOf, binValue } from './logic'

interface HistogramState {
  counts: number[]
  /** Bin of each sample still in the window, oldest first (a ring buffer). */
  recent: number[]
  head: number
  /** The bin layout the counts were made for; a change starts over. */
  layout: string
}

/** Per-node counts (cleared on Stop and delete). */
export const histogramState = defineNodeState<HistogramState>({ label: 'histogram' })

const definition: NodeDefinition = {
  id: 'histogram',
  name: 'Histogram',
  version: '1.0.0',
  category: 'math',
  description: 'Counts how often values fall in each range: the shape of a signal, and its most common value.',
  icon: 'chart-column',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'trigger', type: 'trigger', label: 'Sample', description: 'With Sample on trigger, counts the value only when this fires' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'counts', type: 'array', label: 'Counts', description: 'How many values fell in each bin' },
    { id: 'mostCommon', type: 'number', label: 'Most common', description: 'The value of the fullest bin (its whole number, or the middle of its range)' },
    { id: 'total', type: 'number', label: 'Total', description: 'Values counted' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Bins', default: 'even',
      description: 'Even: Count equal slices from Min to Max. Whole numbers: one bin per whole number from Min to Max.',
      props: { options: [{ value: 'even', label: 'Even slices' }, { value: 'whole', label: 'Whole numbers' }] },
    },
    { id: 'bins', type: 'number', label: 'Count', default: 10, when: { mode: 'even' }, props: { min: 1, max: 1024, step: 1 } },
    { id: 'min', type: 'number', label: 'Min', default: 0 },
    { id: 'max', type: 'number', label: 'Max', default: 1 },
    { id: 'window', type: 'number', label: 'Window', default: 0, description: 'Count only the last this-many values (0 = everything since start or Reset)', props: { min: 0, max: 100000, step: 1 } },
    {
      id: 'sample', type: 'select', label: 'Sample', default: 'every-frame',
      props: { options: [{ value: 'every-frame', label: 'Every frame' }, { value: 'on-trigger', label: 'On trigger' }] },
    },
  ],
  tags: ['histogram', 'histo', 'distribution', 'count', 'frequency', 'statistics', 'bins', 'mode', 'analyze chop', 'learn'],
  info: {
    overview:
      'Sorts each value into bins and counts them: Even slices splits Min–Max into Count equal ranges; Whole numbers gives one bin per whole number. Counts is the list of tallies, Most common the value of the fullest bin. Window keeps only recent values, so the shape follows what is happening now. Sample on trigger counts only when Sample fires, e.g. once per note.',
    tips: [
      'Feed notes in with Sample on trigger, then wire Counts into Random\'s Weights (Weighted kind): it plays new notes as often as yours occurred.',
      'Brightness from Analyze Image with a Window of 300 shows how a scene\'s light has been spread over the last few seconds.',
    ],
    pairsWith: ['random', 'analyze-image', 'monitor', 'audio-analyzer'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const mode = ctx.str('mode', 'even')
  const min = ctx.num('min', 0)
  const max = ctx.num('max', 1)
  const n = binCount(mode, min, max, ctx.num('bins', 10))
  const window = Math.max(0, Math.min(100000, Math.round(ctx.num('window', 0))))
  const layout = `${mode}|${min}|${max}|${n}|${window}`

  let s = histogramState.get(ctx.nodeId)
  if (!s || s.layout !== layout || ctx.trig('reset')) {
    s = { counts: new Array(n).fill(0), recent: [], head: 0, layout }
    histogramState.set(ctx.nodeId, s)
  }

  const sampleNow = ctx.str('sample', 'every-frame') === 'on-trigger' ? ctx.trig('trigger') : true
  const raw = ctx.inputs.get('value')
  if (sampleNow && raw !== undefined && raw !== null) {
    const bin = binOf(Number(raw), mode, min, max, n)
    if (bin >= 0) {
      s.counts[bin]++
      if (window > 0) {
        if (s.recent.length < window) s.recent.push(bin)
        else {
          // The oldest value leaves the window.
          s.counts[s.recent[s.head]]--
          s.recent[s.head] = bin
          s.head = (s.head + 1) % window
        }
      }
    }
  }

  let best = 0
  let total = 0
  for (let i = 0; i < n; i++) {
    total += s.counts[i]
    if (s.counts[i] > s.counts[best]) best = i
  }
  return new Map<string, unknown>([
    // A copy: downstream nodes mustn't change the tallies.
    ['counts', s.counts.slice()],
    ['mostCommon', total > 0 ? binValue(best, mode, min, max, n) : 0],
    ['total', total],
  ])
}

export default defineNode({ definition, executor })
