/**
 * Shared by Split, Join and Batch (node parity plan, 4.2): when does a new item arrive, and is a
 * list the same one as before. Frame-based flows hold values, so an "item" is either an Add
 * trigger (exact, and the way to count repeats) or, with Add unwired, each change of the value.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { sameValue } from './valueHelpers'

/** Did an item arrive this frame? `slot.last` remembers the value for change detection. */
export function itemArrived(ctx: ExecutionContext, slot: { last?: unknown; seen?: boolean }, itemId = 'item', addId = 'add'): boolean {
  if (ctx.inputs.has(addId)) return ctx.trig(addId) && ctx.inputs.get(itemId) !== undefined
  const value = ctx.inputs.get(itemId)
  if (value === undefined || value === null) return false
  if (slot.seen && sameValue(value, slot.last)) return false
  slot.seen = true
  slot.last = value
  return true
}

/** The same list as before: identical, or equal item by item (upstream may rebuild it each frame). */
export function sameList(a: readonly unknown[] | null, b: readonly unknown[] | null): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
  return true
}
