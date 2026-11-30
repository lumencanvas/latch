/**
 * Load-time fixes for saved node data that a per-node `migrate()` can't do, because the saved data
 * carries no version and the answer depends on the node's wires.
 *
 * CONDUYT Board (1.7): the Board used to drive its own pins; since the CONDUYT category that is the
 * `legacyPins` toggle, off by default. Flows from 1.6 and from 1.7.0 both saved boards without it
 * (defaults aren't stored), so the version alone can't tell them apart. A board that relied on its
 * built-in pins has either changed one of their settings or has wires on their ports; turn legacy
 * on for those, and write `false` for the rest so the choice is explicit from then on.
 *
 * Only for boards saved before data version 2 (1.8): from then on a board is saved with its version
 * and its explicit choice, so wires on the (always visible) legacy ports never turn it on.
 */
import type { Node, Edge } from '@vue-flow/core'

const BOARD = 'conduyt-board'
const LEGACY_KEYS = ['outPin', 'outMode', 'inPin', 'inMode', 'servoPin', 'pixelPin', 'pixelCount']
const LEGACY_INPUTS = new Set(['out', 'angle', 'colors'])
const LEGACY_OUTPUTS = new Set(['in', 'inNorm'])

function nodeTypeOf(n: Node): string | undefined {
  const t = (n.data as Record<string, unknown> | undefined)?.nodeType
  return typeof t === 'string' ? t : undefined
}

/** Returns the nodes with fixes applied (the same array when nothing changed). */
export const BOARD_EXPLICIT_VERSION = 2

/** `savedVersion` gives the data version each node was saved at (1 when it has none). */
export function fixLegacyNodeData(nodes: Node[], edges: Edge[], savedVersion: (n: Node) => number = () => 1): Node[] {
  let changed = false
  const out = nodes.map((n) => {
    if (nodeTypeOf(n) !== BOARD || savedVersion(n) >= BOARD_EXPLICIT_VERSION) return n
    const data = (n.data ?? {}) as Record<string, unknown>
    if (typeof data.legacyPins === 'boolean') return n
    const wired = edges.some((e) =>
      (e.target === n.id && LEGACY_INPUTS.has(e.targetHandle ?? '')) ||
      (e.source === n.id && LEGACY_OUTPUTS.has(e.sourceHandle ?? '')))
    const legacyPins = wired || LEGACY_KEYS.some((k) => k in data)
    changed = true
    return { ...n, data: { ...data, legacyPins } }
  })
  return changed ? out : nodes
}
