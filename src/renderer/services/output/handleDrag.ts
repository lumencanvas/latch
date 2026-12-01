/**
 * Dragging handles on the output (parity plan 8.4): Corner Pin and Mesh Warp draw handles into their
 * own image, and these are dragged on whatever shows it (an Output Window, Main Output's preview)
 * through the shared output pointer. While a handle moves, the node writes overrides (E12); on
 * release `commitControls` writes them into the node once, so the change saves and undoes.
 */
import { getPointer } from '@/services/input/pointer'
import { clearOverride } from '@/engine/overrides'
import { nearestHandle, type Pt } from './warp'

/** A handle's pick radius, as a share of the output's height. */
export const GRAB = 0.06

export interface HandleDrag {
  /** The pointer's press count when last seen: a change is a new press. */
  presses: number
  /** The handle being dragged, or -1. */
  index: number
  /** Handle minus pointer at the grab, so the handle keeps its place under the pointer. */
  offset: Pt
  /** Where the handle was last moved to. */
  last: Pt
}

export const newHandleDrag = (): HandleDrag => ({ presses: getPointer().presses, index: -1, offset: [0, 0], last: [0, 0] })

/** The press a node has already taken: two nodes in Edit never pick up handles on the same press. */
let claimed = -1

export type DragStep =
  | { kind: 'idle' }
  | { kind: 'move'; index: number; to: Pt }
  | { kind: 'release'; index: number; to: Pt }

/**
 * One frame: a new press near a handle (with Edit on) picks it up; while the pointer is down it
 * moves, clamped to the output; letting go, or Edit going off, releases it.
 */
export function stepHandleDrag(drag: HandleDrag, handles: readonly Pt[], edit: boolean, aspect: number): DragStep {
  const p = getPointer()
  if (p.presses !== drag.presses) {
    drag.presses = p.presses
    if (edit && p.down && claimed !== p.presses) {
      drag.index = nearestHandle(handles, [p.clickX, p.clickY], GRAB, aspect)
      if (drag.index >= 0) {
        claimed = p.presses
        drag.offset = [handles[drag.index][0] - p.clickX, handles[drag.index][1] - p.clickY]
        drag.last = [handles[drag.index][0], handles[drag.index][1]]
      }
    }
  }
  if (drag.index < 0) return { kind: 'idle' }
  if (edit && p.down) {
    const x = p.dragX + drag.offset[0]
    const y = p.dragY + drag.offset[1]
    drag.last = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]
    return { kind: 'move', index: drag.index, to: drag.last }
  }
  const index = drag.index
  drag.index = -1
  return { kind: 'release', index, to: drag.last }
}

/**
 * Write a node's overridden controls into its flow and drop the overrides (after a drag), as one
 * undo step. The stores load on first use: this module is imported by node executors.
 */
export function commitControls(nodeId: string, ids: readonly string[], description = 'Move handle'): void {
  void Promise.all([import('@/stores/bindings'), import('@/composables/useFlowHistory')])
    .then(([{ useBindingsStore }, { useFlowHistory }]) => {
      const store = useBindingsStore()
      useFlowHistory().recordParamEdit(nodeId, description, () => {
        for (const id of ids) store.commit(nodeId, id)
      })
    })
    .catch(() => {})
}

/**
 * A drag ended: keep the values. A node in the flow commits them as one undo step; a node running
 * inside a subflow (its id is `instance/inner`, which no flow holds) hands them to the engine as
 * `_controlUpdates`, which writes them into the subflow, and drops its overrides now.
 */
export function finishDrag(nodeId: string, values: Record<string, unknown>, out: Map<string, unknown>, description: string): void {
  if (nodeId.includes('/')) {
    out.set('_controlUpdates', values)
    // The overrides stay until the subflow holds these values (`settleDrag`), so nothing snaps back.
    unsettled.set(nodeId, { ...(unsettled.get(nodeId) ?? {}), ...values })
    return
  }
  commitControls(nodeId, Object.keys(values), description)
}

/** Values handed to a subflow, waiting to show up in its saved data. */
const unsettled = new Map<string, Record<string, unknown>>()

/** Each frame: drop a subflow node's overrides once its saved values have caught up. */
export function settleDrag(nodeId: string, saved: (key: string) => unknown): void {
  const wait = unsettled.get(nodeId)
  if (!wait) return
  for (const [k, v] of Object.entries(wait)) {
    if (JSON.stringify(saved(k)) !== JSON.stringify(v)) continue
    clearOverride(nodeId, k)
    delete wait[k]
  }
  if (!Object.keys(wait).length) unsettled.delete(nodeId)
}

/** Test-only. */
export function __resetHandleClaimForTest(): void {
  claimed = -1
  unsettled.clear()
}

/** Set a node's controls from an action (a Reset button), as one undo step. */
export async function setControlsUndoably(nodeId: string, data: Record<string, unknown>, description: string): Promise<void> {
  const [{ useFlowsStore }, { useFlowHistory }] = await Promise.all([import('@/stores/flows'), import('@/composables/useFlowHistory')])
  useFlowHistory().recordParamEdit(nodeId, description, () => useFlowsStore().updateNodeData(nodeId, data))
}
