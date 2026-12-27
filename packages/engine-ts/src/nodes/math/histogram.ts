import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { binCount, binOf, binValue } from './histogram/logic'
import declaration from '@/registry/math/histogram/node'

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

export default defineNode({ ...declaration, executor })
