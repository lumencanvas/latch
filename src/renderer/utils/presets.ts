/**
 * Node presets and scenes (node parity plan, 2.3), the pure part.
 *
 * - A node preset is a named set of one node type's control values, saved in the flow. Only values
 *   that differ from the defaults are kept; recalling sets every other control back to its default.
 * - A scene is a named snapshot of the Control Panel's exposed controls across nodes. Morphing
 *   between two scenes interpolates numbers and colours and switches everything else at halfway.
 *
 * Code controls and internal keys are never captured or written: a preset or scene from an imported
 * file must not be a way to slip code past the import trust check. A node's own controls (a
 * Subflow node's parameters, a Shader's uniforms) count, given as the definition's `controls`
 * (`effectiveControls`): their ids are nanoids, which may start with `_`.
 */
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import { codeKeyOf, isInternalKey } from '@/services/security/flowTrust'
import { isSecretControl } from '@/utils/secretControls'

export interface NodePreset {
  name: string
  values: Record<string, unknown>
}

export interface Scene {
  id: string
  name: string
  /** nodeId → controlId → value */
  values: Record<string, Record<string, unknown>>
}

/**
 * Controls a preset or scene may hold: not code, not internal, and not the source of a code node
 * (`CODE_NODE_TYPES`), whatever its control type: Expression keeps its JavaScript in a `text`
 * control, and writing a code node's source clears its `_codeDisabled` flag (`updateNodeData`).
 */
export function isPresettable(c: Pick<ControlDefinition, 'id' | 'type' | 'props'>, nodeType: string | undefined): boolean {
  // Secrets (tokens, passwords) stay on the node: a preset or scene is shared and exported freely.
  if (c.type === 'code' || isInternalKey(c.id) || isSecretControl(c)) return false
  return !(nodeType && codeKeyOf(nodeType) === c.id)
}

/** The key a node's presets are kept under: its type, or for a node running a subflow, `type:subflowId`. */
export function presetKey(nodeType: string, subflowId?: string): string {
  return subflowId ? `${nodeType}:${subflowId}` : nodeType
}

/**
 * Presets kept under a renamed subflow's key, moved to its new id (an import re-ids a subflow
 * whose id is already in use, and its Subflow nodes follow; their presets must too).
 */
export function renameSubflowPresetKeys(presets: Record<string, NodePreset[]> | undefined, newId: ReadonlyMap<string, string>): void {
  if (!presets) return
  for (const key of Object.keys(presets)) {
    const at = key.indexOf(':')
    const id = at > 0 ? newId.get(key.slice(at + 1)) : undefined
    if (!id) continue
    presets[presetKey(key.slice(0, at), id)] = presets[key]
    delete presets[key]
  }
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))

/** A node's values that differ from its definition's defaults (presettable controls only). */
export function presetValues(def: NodeDefinition, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const c of def.controls) {
    if (!isPresettable(c, def.id) || !(c.id in data)) continue
    if (!same(data[c.id], c.default)) out[c.id] = clone(data[c.id])
  }
  return out
}

/** The data to write to recall `preset`: every presettable control's default, overlaid with the preset. */
export function presetPatch(def: NodeDefinition, preset: NodePreset): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const known = new Set<string>()
  for (const c of def.controls) {
    if (!isPresettable(c, def.id)) continue
    known.add(c.id)
    if (c.default !== undefined) patch[c.id] = clone(c.default)
  }
  for (const [k, v] of Object.entries(preset.values)) if (known.has(k)) patch[k] = clone(v)
  return patch
}

const HEX = /^#([0-9a-f]{6})$/i

function lerpHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - t) + ((pb >> shift) & 255) * t)
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`
}

/** Between two values at `t` (0–1): numbers and colours glide; anything else switches at 0.5. */
export function interpolate(a: unknown, b: unknown, t: number): unknown {
  if (t <= 0) return a
  if (t >= 1) return b
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  if (typeof a === 'string' && typeof b === 'string' && HEX.test(a) && HEX.test(b)) return lerpHex(a, b, t)
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => typeof x === 'number') && b.every((x) => typeof x === 'number')) {
    return a.map((x, i) => x + ((b[i] as number) - x) * t)
  }
  return t < 0.5 ? a : b
}

/** The values `t` of the way from scene `a` to scene `b`. A control in only one scene holds its value. */
export function morphScenes(a: Scene, b: Scene, t: number): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const nodeId of new Set([...Object.keys(a.values), ...Object.keys(b.values)])) {
    const av = a.values[nodeId] ?? {}
    const bv = b.values[nodeId] ?? {}
    const row: Record<string, unknown> = {}
    for (const id of new Set([...Object.keys(av), ...Object.keys(bv)])) {
      row[id] = id in av && id in bv ? interpolate(av[id], bv[id], t) : (id in av ? av[id] : bv[id])
    }
    out[nodeId] = row
  }
  return out
}

/**
 * Snapshot exposed controls into scene values. `read` gives a control's current value and its
 * definition (undefined when the node or control is gone: skipped).
 */
export function captureScene(
  exposed: ReadonlyArray<{ nodeId: string; controlId: string }>,
  read: (nodeId: string, controlId: string) => { value: unknown; control: Pick<ControlDefinition, 'id' | 'type'>; nodeType: string } | undefined,
): Scene['values'] {
  const values: Scene['values'] = {}
  for (const e of exposed) {
    const r = read(e.nodeId, e.controlId)
    if (!r || !isPresettable(r.control, r.nodeType) || r.value === undefined) continue
    const row = (values[e.nodeId] ??= {})
    row[e.controlId] = clone(r.value)
  }
  return values
}

/** Keep only presettable keys of a scene's values for a node (guards imported files). */
export function safeSceneRow(def: NodeDefinition | undefined, row: Record<string, unknown>): Record<string, unknown> {
  if (!def) return {}
  const ok = new Set(def.controls.filter((c) => isPresettable(c, def.id)).map((c) => c.id))
  return Object.fromEntries(Object.entries(row).filter(([k]) => ok.has(k)))
}
