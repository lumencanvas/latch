import { watch } from 'vue'
import type { FlowState } from '@/stores/flows'

/**
 * Gives a flow leaving the canvas nodes and wires of its own. Vue Flow writes its objects back into
 * the flow it shows (`v-model`), and when it's handed the next flow it reuses the one it has for an
 * id, writing the new values over it. Two flows from files can share ids (language models write
 * `e1`, `e2`): switching between them pointed the first one's wires at the second's nodes, and the
 * canvas then dropped them.
 */
export function useOwnElements(shown: () => FlowState | null): void {
  watch(shown, (_, left) => {
    if (!left) return
    left.nodes = left.nodes.map((n) => ({ ...n }))
    left.edges = left.edges.map((e) => ({ ...e }))
  })
}
