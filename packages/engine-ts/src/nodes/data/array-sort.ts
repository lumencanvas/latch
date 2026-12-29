import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { collators } from '@/services/data/intl'
import declaration from '@/registry/data/array-sort/node'

/** A finite number for a number / numeric string, else null. */
function toSortNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')
  const direction = (ctx.controls.get('direction') as string) ?? 'ascending'
  const sortType = (ctx.controls.get('type') as string) ?? 'auto'

  if (!Array.isArray(array)) {
    return new Map<string, unknown>([['result', []]])
  }

  // Pick ONE comparison mode for the whole array. Deciding per pair (the old auto mode) is
  // non-transitive on mixed arrays, and numeric mode with any NaN (`a - NaN`) broke the sort
  // contract — Array.sort then leaves the numbers unsorted.
  const numeric =
    sortType === 'numeric' ||
    (sortType === 'auto' && array.length > 0 && array.every((v) => toSortNumber(v) !== null))
  const sign = direction === 'descending' ? -1 : 1
  let cmp: (a: unknown, b: unknown) => number
  if (numeric) {
    cmp = (a, b) => {
      // Non-numeric elements always sort LAST (both directions) so the comparator stays consistent.
      const x = toSortNumber(a)
      const y = toSortNumber(b)
      if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1
      return sign * (x - y)
    }
  } else {
    const collator = sortType === 'natural' ? collators.natural : collators.plain
    cmp = (a, b) => sign * collator.compare(String(a), String(b))
  }
  const sorted = [...array].sort(cmp)

  return new Map<string, unknown>([['result', sorted]])
}

export default defineNode({ ...declaration, executor })
