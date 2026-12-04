/**
 * The editor's subflow actions: make a subflow from the selection (through the name dialog), open
 * the selected instance's subflow, and unpack an instance back into its nodes. Each edit is one undo
 * step. Out of EditorView (refactor 3.4).
 */
import { ref, nextTick } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { hostsSubflow } from '@/engine/expandGraph'

export interface SubflowActionDeps {
  /** Show a short message over the canvas (the connection-error toast). */
  showError: (message: string) => void
  /** Mark exactly these nodes selected on the canvas, and in the ui store. */
  selectOnCanvas: (ids: string[]) => void
}

export function useSubflowActions(deps: SubflowActionDeps) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const { startBatch, endBatch } = useFlowHistory()

  // Subflow-name modal (replaces the native window.prompt — styled + focus-trapped + validated).
  const subflowNameModal = ref<{ visible: boolean; name: string; nodeIds: string[] }>({
    visible: false,
    name: '',
    nodeIds: [],
  })
  const subflowNameInput = ref<HTMLInputElement | null>(null)
  const subflowDialogRef = ref<HTMLElement | null>(null)
  const { onKeydown: onSubflowNameKeydown } = useDialogA11y({
    isOpen: () => subflowNameModal.value.visible,
    container: subflowDialogRef,
    onClose: cancelSubflowName,
  })

  /**
   * Create a subflow from selected nodes
   */
  function createSubflowFromSelection() {
    const selectedNodeIds = uiStore.selectedNodes
    if (selectedNodeIds.length < 1) {
      deps.showError('Select at least one node to create a subflow')
      return
    }
    // Open the name modal; the actual creation happens on confirm (see confirmSubflowName).
    subflowNameModal.value = { visible: true, name: 'My Subflow', nodeIds: [...selectedNodeIds] }
    nextTick(() => {
      subflowNameInput.value?.focus()
      subflowNameInput.value?.select()
    })
  }

  function cancelSubflowName() {
    subflowNameModal.value.visible = false
  }

  function confirmSubflowName() {
    const name = subflowNameModal.value.name.trim()
    const nodeIds = subflowNameModal.value.nodeIds
    if (!name || nodeIds.length < 1) return // empty name: keep the modal open for correction

    subflowNameModal.value.visible = false

    const before = startBatch()
    const result = flowsStore.createSubflowFromSelection(nodeIds, name)

    if (result) {
      uiStore.clearSelection()
      uiStore.selectNodes([result.instanceNodeId])
      uiStore.notify(`Made subflow "${name}": Ctrl+E (⌘E on a Mac) opens it, and a Subflow node from the palette reuses it.`, 'success')
      endBatch(before, `Create subflow "${name}"`)
    } else {
      deps.showError('Failed to create subflow')
    }
  }

  /**
   * Edit the selected subflow (open it for editing)
   */
  function editSelectedSubflow() {
    if (uiStore.selectedNodes.length !== 1) {
      deps.showError('Select a single subflow instance to edit')
      return
    }

    const nodeId = uiStore.selectedNodes[0]
    const node = flowsStore.activeNodes.find(n => n.id === nodeId)

    if (!node || !hostsSubflow(node.data?.nodeType)) {
      deps.showError('Selected node is not a subflow')
      return
    }

    const subflowId = node.data.subflowId as string
    const subflow = flowsStore.getFlowById(subflowId)

    if (!subflow) {
      deps.showError('Subflow not found')
      return
    }

    // Step in (the breadcrumb above the canvas steps back out)
    flowsStore.enterSubflow(subflowId)
  }

  /**
   * Unpack a subflow instance back to its constituent nodes
   */
  function unpackSelectedSubflow() {
    if (uiStore.selectedNodes.length !== 1) {
      deps.showError('Select a single subflow instance to unpack')
      return
    }

    const nodeId = uiStore.selectedNodes[0]
    const node = flowsStore.activeNodes.find(n => n.id === nodeId)

    if (!node || node.data?.nodeType !== 'subflow') {
      deps.showError('Selected node is not a subflow')
      return
    }

    const before = startBatch()

    const newNodeIds = flowsStore.unpackSubflowInstance(nodeId)

    if (newNodeIds && newNodeIds.length > 0) {
      uiStore.clearSelection()
      deps.selectOnCanvas(newNodeIds)

      endBatch(before, `Unpack subflow`)
    } else {
      deps.showError('Failed to unpack subflow')
    }
  }

  return {
    subflowNameModal, subflowNameInput, subflowDialogRef, onSubflowNameKeydown,
    createSubflowFromSelection, cancelSubflowName, confirmSubflowName, editSelectedSubflow, unpackSelectedSubflow,
  }
}
