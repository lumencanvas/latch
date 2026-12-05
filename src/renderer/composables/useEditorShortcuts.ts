/**
 * The editor's window keyboard shortcuts: help, undo/redo, select all, copy/cut/duplicate (paste is
 * the window `paste` event), make / open / unpack a subflow, tidy, delete. Typing in a field is
 * left alone. The canvas's own keyboard model (navigate, move, wire) is useCanvasKeyboard, bound to
 * the canvas host; this one is bound to the window. Out of EditorView (refactor 3.4).
 */
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'

export interface EditorShortcutActions {
  copySelectedNodes(): void
  cutSelectedNodes(): void
  duplicateSelectedNodes(): void
  deleteSelected(): void
  createSubflowFromSelection(): void
  editSelectedSubflow(): void
  unpackSelectedSubflow(): void
  tidyGraph(): void
}

/**
 * `active`: whether the editor is on screen. EditorView stays alive (KeepAlive) on the Control
 * Panel, where its window listener would otherwise still select and delete nodes; and nothing is
 * edited in kiosk mode.
 */
export function useEditorShortcuts(actions: EditorShortcutActions, active: () => boolean = () => true) {
  const flowsStore = useFlowsStore()
  const uiStore = useUIStore()
  const { canUndo, canRedo, undo, redo } = useFlowHistory()
  const {
    copySelectedNodes, cutSelectedNodes, duplicateSelectedNodes, deleteSelected,
    createSubflowFromSelection, editSelectedSubflow, unpackSelectedSubflow, tidyGraph,
  } = actions

  function handleKeyDown(event: KeyboardEvent) {
    if (!active() || uiStore.kiosk) return
    // Ignore if typing in an input
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
      return
    }

    // Help: ? (Shift+/) toggles the shortcuts cheat sheet. Don't open it ON TOP of another
    // modal (every modal is aria-modal) — but still allow ? to toggle Help itself closed.
    if (event.key === '?') {
      if (document.querySelector('[aria-modal="true"]') && !uiStore.helpOpen) return
      event.preventDefault()
      uiStore.toggleHelp()
      return
    }

    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
    const modifier = isMac ? event.metaKey : event.ctrlKey

    // Undo: Ctrl/Cmd + Z
    if (modifier && event.key === 'z' && !event.shiftKey) {
      event.preventDefault()
      if (canUndo.value) {
        undo()
      }
      return
    }

    // Redo: Ctrl/Cmd + Shift + Z or Ctrl/Cmd + Y
    if ((modifier && event.key === 'z' && event.shiftKey) || (modifier && event.key === 'y')) {
      event.preventDefault()
      if (canRedo.value) {
        redo()
      }
      return
    }

    // Select All: Ctrl/Cmd + A
    if (modifier && event.key === 'a') {
      event.preventDefault()
      const allNodeIds = flowsStore.activeNodes.map(n => n.id)
      uiStore.selectNodes(allNodeIds)
      // Also select in Vue Flow
      flowsStore.activeNodes.forEach(n => {
        (n as { selected?: boolean }).selected = true
      })
      return
    }

    // Copy: Ctrl/Cmd + C
    if (modifier && event.key === 'c') {
      event.preventDefault()
      copySelectedNodes()
      return
    }

    // Cut: Ctrl/Cmd + X
    if (modifier && event.key === 'x') {
      event.preventDefault()
      cutSelectedNodes()
      return
    }

    // Paste: Ctrl/Cmd + V is handled by the `paste` event (onPaste), which can read the system
    // clipboard: flow JSON opens as a new flow, otherwise copied nodes are pasted. Don't block it.
    if (modifier && event.key === 'v') return

    // Duplicate: Ctrl/Cmd + D
    if (modifier && event.key === 'd') {
      event.preventDefault()
      duplicateSelectedNodes()
      return
    }

    // Unpack Subflow: Ctrl/Cmd + Shift + G. Checked before Ctrl+G, and by letter in either case:
    // with Cmd held, macOS reports Shift+G as 'g', so it used to open the create dialog instead.
    if (modifier && event.shiftKey && event.key.toLowerCase() === 'g') {
      event.preventDefault()
      unpackSelectedSubflow()
      return
    }

    // Create Subflow from Selection: Ctrl/Cmd + G
    if (modifier && !event.shiftKey && event.key.toLowerCase() === 'g') {
      event.preventDefault()
      createSubflowFromSelection()
      return
    }

    // Edit Subflow: Ctrl/Cmd + E (when a subflow instance is selected)
    if (modifier && event.key === 'e') {
      event.preventDefault()
      editSelectedSubflow()
      return
    }

    // Tidy graph: Shift + Alt + L (selection if 2+ selected, else the whole flow)
    if (event.shiftKey && event.altKey && !modifier && event.code === 'KeyL') {
      event.preventDefault()
      tidyGraph()
      return
    }

    // Delete selected nodes/edges: Delete or Backspace
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      deleteSelected()
      return
    }
  }

  return { handleKeyDown }
}
