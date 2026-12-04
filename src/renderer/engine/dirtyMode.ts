/**
 * Change-driven ("dirty") execution: the allow-list of node types that may be skipped when nothing
 * feeding them changed, and the comparisons that decide it. The frame loop that uses them stays in
 * the engine (it runs nodes). Out of the engine class (refactor 3.2). Dirty mode is built but not
 * switched on anywhere; whether it ships or goes is the maintainer's call (NEXT_STEPS W3 item 4).
 */
import type { Node } from '@vue-flow/core'
import { getOverrides } from './overrides'

export type ExecutionMode = 'full' | 'dirty'

/**
 * Node types whose executor is a verified PURE function of (inputs, controls):
 * no module-level state, no time (`ctx.deltaTime`/`totalTime`/`frameCount`), no
 * randomness, no side effects. Only these may be SKIPPED in dirty mode when their
 * inputs and controls are unchanged. Everything else always runs (safe default —
 * a misclassification can never freeze a node, only forgo a speedup).
 *
 * Verified by direct reading of `engine/executors/index.ts` (2026-06-14). Notable
 * exclusions: `gate` (module state), `smooth` (deltaTime), `random` (Math.random),
 * and all timing/stateful nodes. See docs/agents/AUDIT_2026-06-14.md. Grow this set only
 * after reading the executor.
 */
export const PURE_NODE_TYPES: ReadonlySet<string> = new Set([
  'constant',
  'add', 'subtract', 'multiply', 'divide',
  'map-range', 'clamp', 'abs', 'trig', 'atan2', 'power', 'vector-math', 'modulo',
  'min', 'max',
  'lerp', 'step', 'smoothstep', 'remap', 'quantize', 'wrap',
  'compare', 'and', 'or', 'not', 'select', 'switch',
])

/** Snapshot a node's controls (node.data minus engine metadata) for change detection. */
export function controlSnapshot(node: Node): Map<string, unknown> {
  const snap = new Map<string, unknown>()
  const data = node.data as Record<string, unknown> | undefined
  if (data) {
    for (const [key, value] of Object.entries(data)) {
      if (key !== 'label' && key !== 'nodeType' && key !== 'definition') {
        snap.set(key, value)
      }
    }
  }
  // A pure node must re-run when an override (E12) changes, even though node.data didn't.
  const overrides = getOverrides(node.id)
  if (overrides) for (const [key, value] of overrides) snap.set(key, value)
  return snap
}

/** Equal iff same keys and each value is identical (Object.is). Objects compare by ref. */
export function snapshotsEqual(a: Map<string, unknown>, b: Map<string, unknown>): boolean {
  if (a.size !== b.size) return false
  for (const [key, value] of a) {
    if (!b.has(key) || !Object.is(value, b.get(key))) return false
  }
  return true
}

/** Conservative output comparison: any added/removed key or non-identical value ⇒ changed. */
export function outputsDiffer(
  prev: Map<string, unknown> | undefined,
  next: Map<string, unknown>,
): boolean {
  if (!prev || prev.size !== next.size) return true
  for (const [key, value] of next) {
    if (!prev.has(key) || !Object.is(prev.get(key), value)) return true
  }
  return false
}

/** True if any of a node's sources changed its output this frame. */
export function anyUpstreamChanged(sources: readonly string[] | undefined, changed: ReadonlySet<string>): boolean {
  if (!sources) return false
  for (const src of sources) {
    if (changed.has(src)) return true
  }
  return false
}
