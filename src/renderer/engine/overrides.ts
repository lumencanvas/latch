/**
 * The runtime override layer (node parity plan, E12). Scene morphs (2.3), MIDI CC and recorded
 * control motion change control values every frame; writing those to the flows store would churn
 * reactivity, autosave and undo on every frame. They write here instead: the engine applies a
 * node's overrides on top of its saved controls each frame (`ctx` resolves override → input →
 * control), and whoever set them commits the final values to the store once (on release) and
 * clears them. Overrides of a deleted node are dropped.
 */
import { defineLifecycle } from './nodeState'

const overrides = new Map<string, Map<string, unknown>>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  for (const fn of listeners) fn()
}

/** Override one control of a node until cleared. */
export function setOverride(nodeId: string, controlId: string, value: unknown): void {
  let m = overrides.get(nodeId)
  if (!m) {
    m = new Map()
    overrides.set(nodeId, m)
  }
  if (m.has(controlId) && Object.is(m.get(controlId), value)) return
  m.set(controlId, value)
  changed()
}

/** Drop one override, or all of a node's. */
export function clearOverride(nodeId: string, controlId?: string): void {
  const m = overrides.get(nodeId)
  if (!m) return
  if (controlId === undefined) overrides.delete(nodeId)
  else {
    if (!m.delete(controlId)) return
    if (m.size === 0) overrides.delete(nodeId)
  }
  changed()
}

/** Drop every override. */
export function clearAllOverrides(): void {
  if (overrides.size === 0) return
  overrides.clear()
  changed()
}

/** A node's current overrides (empty when none). */
export function getOverrides(nodeId: string): ReadonlyMap<string, unknown> | undefined {
  return overrides.get(nodeId)
}

/** Every node with overrides, and their values (for committing). */
export function allOverrides(): ReadonlyMap<string, ReadonlyMap<string, unknown>> {
  return overrides
}

/** Bumps on every change, for views that show live values. */
export function overridesVersion(): number {
  return version
}

export function onOverridesChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

defineLifecycle({
  label: 'overrides',
  gc: (valid) => {
    let any = false
    for (const id of [...overrides.keys()]) {
      if (!valid.has(id)) {
        overrides.delete(id)
        any = true
      }
    }
    if (any) changed()
  },
})
