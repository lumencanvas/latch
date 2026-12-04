/**
 * Graph edits a person makes on the canvas or in a panel, each recorded as one undo step. Undo
 * takes back only recorded steps (stores/history.ts `applyStep`), so an edit made outside history
 * can't be undone at all: every delete and every drawn wire goes through here.
 */
import { useFlowsStore } from '@/stores/flows'
import { useFlowHistory } from '@/composables/useFlowHistory'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export function useGraphEdits() {
  const flows = useFlowsStore()
  const { withHistory } = useFlowHistory()

  /** Delete these nodes (with their wires) and wires from the active flow. */
  function deleteSelection(nodeIds: readonly string[], edgeIds: readonly string[]): void {
    if (nodeIds.length === 0 && edgeIds.length === 0) return
    const what = nodeIds.length ? plural(nodeIds.length, 'node') : plural(edgeIds.length, 'connection')
    withHistory(`Delete ${what}`, () => {
      if (nodeIds.length) flows.removeNodes([...nodeIds])
      if (edgeIds.length) flows.removeEdges([...edgeIds])
    })
  }

  /** Wire an output to an input in the active flow. */
  function connect(c: { source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null }) {
    return withHistory('Add connection', () => flows.addEdge(c.source, c.sourceHandle ?? '', c.target, c.targetHandle ?? ''))
  }

  return { deleteSelection, connect }
}
