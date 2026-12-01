/**
 * Dragging handles on the output (parity plan 8.4): Corner Pin and Mesh Warp draw handles into their
 * own image, and these are dragged on whatever shows it (an Output Window, Main Output's preview)
 * through the shared output pointer. While a handle moves, the node writes overrides (E12); on
 * release `commitControls` writes them into the node once, so the change saves and undoes.
 */
import { getPointer } from '@/services/input/pointer'
import { nearestHandle, type Pt } from './warp'

/** A handle's pick radius, as a share of the output's height. */
export const GRAB = 0.06

export interface HandleDrag {
  /** The pointer's press count when last seen: a change is a new press. */
  presses: number
  /** The handle being dragged, or -1. */
  index: number
}

export const newHandleDrag = (): HandleDrag => ({ presses: getPointer().presses, index: -1 })

export type DragStep =
  | { kind: 'idle' }
  | { kind: 'move'; index: number; to: Pt }
  | { kind: 'release'; index: number }

/**
 * One frame: a new press near a handle (with Edit on) picks it up; while the pointer is down it
 * moves, clamped to the output; letting go, or Edit going off, releases it.
 */
export function stepHandleDrag(drag: HandleDrag, handles: readonly Pt[], edit: boolean, aspect: number): DragStep {
  const p = getPointer()
  if (p.presses !== drag.presses) {
    drag.presses = p.presses
    if (edit && p.down) drag.index = nearestHandle(handles, [p.clickX, p.clickY], GRAB, aspect)
  }
  if (drag.index < 0) return { kind: 'idle' }
  if (edit && p.down) {
    return { kind: 'move', index: drag.index, to: [Math.min(1, Math.max(0, p.dragX)), Math.min(1, Math.max(0, p.dragY))] }
  }
  const index = drag.index
  drag.index = -1
  return { kind: 'release', index }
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

/** Set a node's controls from an action (a Reset button), as one undo step. */
export async function setControlsUndoably(nodeId: string, data: Record<string, unknown>, description: string): Promise<void> {
  const [{ useFlowsStore }, { useFlowHistory }] = await Promise.all([import('@/stores/flows'), import('@/composables/useFlowHistory')])
  useFlowHistory().recordParamEdit(nodeId, description, () => useFlowsStore().updateNodeData(nodeId, data))
}
