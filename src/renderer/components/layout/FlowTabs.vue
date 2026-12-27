<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { Plus, X } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import { useControlPanelStore } from '@/stores/controlPanel'
import { usePersistence } from '@/composables/usePersistence'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { copyFlow, exportFlowFile } from '@/services/security/exportSecrets'
import { copyPlayerLink, exportPlayerFile } from '@/services/player/share'
import ExportAppModal from '@/components/modals/ExportAppModal.vue'

const flowsStore = useFlowsStore()
const controlPanel = useControlPanelStore()
const { deleteFlow: deleteFlowFromDb, saveFlow } = usePersistence()

// Tabs show the OPEN main flows; closed ones live on in the Flows library (sidebar).
const openFlows = computed(() => flowsStore.openFlows)
const activeFlowId = computed(() => flowsStore.activeFlowId)

// The roving-tabindex entry point. Normally the active tab, but fall back to the
// first tab when the active flow is not in the strip (e.g. while editing a
// subflow, whose id is not a main flow) so the tablist always keeps exactly one
// Tab-reachable tab. aria-selected still tracks the real activeFlowId.
const rovingTabId = computed(() => {
  const flows = openFlows.value
  if (flows.some((f) => f.id === activeFlowId.value)) return activeFlowId.value
  return flows[0]?.id ?? null
})

// Context menu state
const contextMenu = ref<{
  visible: boolean
  flowId: string | null
  x: number
  y: number
}>({
  visible: false,
  flowId: null,
  x: 0,
  y: 0,
})

// Track context menu cleanup function for proper disposal
let contextMenuCleanup: (() => void) | null = null

// Rename modal state
const renameModal = ref<{
  visible: boolean
  flowId: string | null
  name: string
}>({
  visible: false,
  flowId: null,
  name: '',
})

// Delete confirmation modal state
const deleteModal = ref<{
  visible: boolean
  flowId: string | null
  flowName: string
}>({
  visible: false,
  flowId: null,
  flowName: '',
})

function selectFlow(flowId: string) {
  flowsStore.setActiveFlow(flowId)
}

function startRenameFlow(flowId: string) {
  const flow = flowsStore.getFlowById(flowId)
  if (flow) {
    renameModal.value = {
      visible: true,
      flowId: flow.id,
      name: flow.name,
    }
  }
}

async function createNewFlow() {
  const flow = flowsStore.createFlow('Untitled Flow')
  // Save the new flow to the database
  await saveFlow(flow.id)
}

/** Close a tab (the flow stays in the library). Persist the change so it survives a reload. */
async function closeFlowById(flowId: string) {
  const changed = flowsStore.closeFlow(flowId)
  for (const id of changed) await saveFlow(id)
}

function askDeleteFlow(flowId: string) {
  const flow = flowsStore.getFlowById(flowId)
  deleteModal.value = {
    visible: true,
    flowId,
    flowName: flow?.name ?? 'this flow',
  }
}

function closeFlow(flowId: string, event: MouseEvent) {
  event.stopPropagation()
  void closeFlowById(flowId)
}

function openContextMenu(flowId: string, x: number, y: number) {
  // Clean up any existing listener
  if (contextMenuCleanup) {
    contextMenuCleanup()
    contextMenuCleanup = null
  }

  contextMenu.value = { visible: true, flowId, x, y }

  // Close menu when clicking elsewhere
  const closeMenu = () => {
    contextMenu.value.visible = false
    document.removeEventListener('click', closeMenu)
    contextMenuCleanup = null
  }
  setTimeout(() => {
    document.addEventListener('click', closeMenu)
    contextMenuCleanup = closeMenu
  }, 0)
}

function showContextMenu(flowId: string, event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  openContextMenu(flowId, event.clientX, event.clientY)
}

// Keyboard operation of the tablist: activate, arrow-navigate, rename, delete,
// and open the context menu — all without a mouse (WCAG 2.1.1).
function onTabKeydown(event: KeyboardEvent, flowId: string) {
  const el = event.currentTarget as HTMLElement
  const focusSibling = (sibling: Element | null | undefined) => {
    const next = sibling as HTMLElement | null
    if (!next) return
    const id = next.dataset.flowId
    if (id) selectFlow(id)
    next.focus()
  }

  switch (event.key) {
    case 'Enter':
    case ' ':
      event.preventDefault()
      selectFlow(flowId)
      break
    case 'ArrowRight':
      event.preventDefault()
      focusSibling(el.nextElementSibling)
      break
    case 'ArrowLeft':
      event.preventDefault()
      focusSibling(el.previousElementSibling)
      break
    case 'Home':
      event.preventDefault()
      focusSibling(el.parentElement?.firstElementChild)
      break
    case 'End':
      event.preventDefault()
      focusSibling(el.parentElement?.lastElementChild)
      break
    case 'F2':
      event.preventDefault()
      startRenameFlow(flowId)
      break
    case 'Delete':
    case 'Backspace':
      event.preventDefault()
      void closeFlowById(flowId)
      break
    case 'ContextMenu': {
      event.preventDefault()
      const r = el.getBoundingClientRect()
      openContextMenu(flowId, r.left, r.bottom)
      break
    }
    default:
      if (event.shiftKey && event.key === 'F10') {
        event.preventDefault()
        const r = el.getBoundingClientRect()
        openContextMenu(flowId, r.left, r.bottom)
      }
  }
}

// Clean up on unmount
onUnmounted(() => {
  if (contextMenuCleanup) {
    contextMenuCleanup()
    contextMenuCleanup = null
  }
})

function renameFlow() {
  const flow = flowsStore.getFlowById(contextMenu.value.flowId!)
  // Close the menu FIRST so its focus-restore returns focus to the tab, THEN open
  // the modal on the next tick so the modal captures the tab (not the about-to-
  // unmount menu item) as its focus-restore target. See closeFlowFromMenu.
  contextMenu.value.visible = false
  if (flow) {
    nextTick(() => {
      renameModal.value = {
        visible: true,
        flowId: flow.id,
        name: flow.name,
      }
    })
  }
}

function confirmRename() {
  if (renameModal.value.flowId && renameModal.value.name.trim()) {
    flowsStore.renameFlow(renameModal.value.flowId, renameModal.value.name.trim())
  }
  renameModal.value.visible = false
}

function cancelRename() {
  renameModal.value.visible = false
}

async function duplicateFlow() {
  const from = contextMenu.value.flowId
  if (from) {
    // The copy gets fresh node ids; carry the original's Control Panel over to them.
    const newFlow = flowsStore.duplicateFlow(from, (idMap) => controlPanel.cloneControlPanelForNodes(idMap, from))
    if (newFlow) {
      flowsStore.setActiveFlow(newFlow.id)
      // Save the duplicated flow to the database, with the original's connections (its nodes name them)
      await saveFlow(newFlow.id, { connectionsFrom: from })
    }
  }
  contextMenu.value.visible = false
}

function closeFlowFromMenu() {
  const flowId = contextMenu.value.flowId
  contextMenu.value.visible = false
  if (flowId) void closeFlowById(flowId)
}

function exportFlowFromMenu() {
  const flowId = contextMenu.value.flowId
  contextMenu.value.visible = false
  if (flowId) void exportFlowFile(flowId) // asks first when the flow holds secrets
}

async function copyFlowFromMenu() {
  const flowId = contextMenu.value.flowId
  contextMenu.value.visible = false
  if (flowId) await copyFlow(flowId)
}

// The standalone player (decision 8′): a link or file anyone can play, secrets always left out.
const menuFlowPlayable = computed(() => {
  const id = contextMenu.value.flowId
  return !!id && !flowsStore.getFlowById(id)?.isSubflow
})

async function copyPlayerLinkFromMenu() {
  const flowId = contextMenu.value.flowId
  contextMenu.value.visible = false
  if (flowId) await copyPlayerLink(flowId)
}

function exportPlayerFileFromMenu() {
  const flowId = contextMenu.value.flowId
  contextMenu.value.visible = false
  if (flowId) exportPlayerFile(flowId)
}

// Export App (desktop, when it came with the native player the app is a copy of). It needs a window
// to show, or nobody could close it.
const canExportApps = ref(false)
onMounted(async () => { canExportApps.value = (await window.electronAPI?.player?.get())?.available === true })
const menuFlowIsAnApp = computed(() => {
  const flow = contextMenu.value.flowId ? flowsStore.getFlowById(contextMenu.value.flowId) : null
  return canExportApps.value && !!flow?.nodes.some((n) => n.data?.nodeType === 'main-output')
})
const exportingApp = ref<{ id: string; name: string } | null>(null)

function exportAppFromMenu() {
  const flow = contextMenu.value.flowId ? flowsStore.getFlowById(contextMenu.value.flowId) : null
  // Closed first, as for Delete: the dialog gives the focus back to the tab.
  contextMenu.value.visible = false
  if (flow) nextTick(() => { exportingApp.value = { id: flow.id, name: flow.name } })
}

function deleteFlowFromMenu() {
  const flowId = contextMenu.value.flowId
  // Close the menu first (restores focus to the tab), then open the modal next
  // tick so it captures the tab as its restore target rather than the menu item.
  contextMenu.value.visible = false
  if (flowId) nextTick(() => askDeleteFlow(flowId))
}

async function confirmDelete() {
  if (!deleteModal.value.flowId) return
  const id = deleteModal.value.flowId
  const wasOpen = openFlows.value.some((f) => f.id === id)
  const isLastTab = wasOpen && openFlows.value.length <= 1

  await deleteFlowFromDb(id)
  flowsStore.deleteFlow(id)

  if (isLastTab || !flowsStore.openFlows.length) {
    const flow = flowsStore.createFlow('Untitled Flow')
    await saveFlow(flow.id)
  } else if (!flowsStore.openFlows.some((f) => f.id === flowsStore.activeFlowId)) {
    flowsStore.setActiveFlow(flowsStore.openFlows[0].id)
  }

  deleteModal.value.visible = false
}

function cancelDelete() {
  deleteModal.value.visible = false
}

// Handle keyboard in rename input
function handleRenameKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    confirmRename()
  } else if (event.key === 'Escape') {
    cancelRename()
  }
}

// Dialog accessibility (focus move-in/trap/restore + Escape) for the two modals.
// (Opening a modal FROM the context menu is decoupled with nextTick in
// renameFlow/closeFlowFromMenu so focus restores to the tab, not the menu item.)
const renameDialogRef = ref<HTMLElement | null>(null)
const { onKeydown: onRenameKeydown } = useDialogA11y({
  isOpen: () => renameModal.value.visible,
  container: renameDialogRef,
  onClose: cancelRename,
})

const deleteDialogRef = ref<HTMLElement | null>(null)
const { onKeydown: onDeleteKeydown } = useDialogA11y({
  isOpen: () => deleteModal.value.visible,
  container: deleteDialogRef,
  onClose: cancelDelete,
})

// The context menu behaves like a dialog for the keyboard: focus moves into it,
// Escape closes it, and focus returns to the tab that opened it.
const contextMenuRef = ref<HTMLElement | null>(null)
const { onKeydown: onContextMenuKeydown } = useDialogA11y({
  isOpen: () => contextMenu.value.visible,
  container: contextMenuRef,
  onClose: () => {
    contextMenu.value.visible = false
    if (contextMenuCleanup) {
      contextMenuCleanup()
      contextMenuCleanup = null
    }
  },
})
</script>

<template>
  <div class="flow-tabs">
    <!-- Each tab controls the shared node-canvas region (`#flow-canvas-panel`,
         the EditorView host) via aria-controls. That host is deliberately NOT
         also given role="tabpanel": it is already role="application" (the Theme-F
         canvas keyboard surface) — an element can hold only one role — and it
         carries its own dynamic "Node canvas, N nodes" label. aria-controls
         conveys the tab↔region relationship without either conflict. -->
    <div
      class="tabs-container"
      role="tablist"
      aria-label="Open flows"
    >
      <div
        v-for="flow in openFlows"
        :key="flow.id"
        :data-flow-id="flow.id"
        class="flow-tab"
        :class="{ active: flow.id === activeFlowId }"
        role="tab"
        :aria-selected="flow.id === activeFlowId"
        aria-controls="flow-canvas-panel"
        :tabindex="flow.id === rovingTabId ? 0 : -1"
        @click="selectFlow(flow.id)"
        @dblclick="startRenameFlow(flow.id)"
        @contextmenu="showContextMenu(flow.id, $event)"
        @keydown="onTabKeydown($event, flow.id)"
      >
        <span class="tab-name">
          {{ flow.name }}
          <span
            v-if="flow.dirty"
            class="dirty-dot"
          >*</span>
        </span>
        <button
          class="close-btn"
          tabindex="-1"
          :aria-label="`Close ${flow.name} (it stays in your Flows library)`"
          :title="'Close tab (the flow stays in your Flows library)'"
          @click="closeFlow(flow.id, $event)"
        >
          <X :size="12" />
        </button>
      </div>
    </div>

    <button
      class="new-tab-btn"
      title="New Flow"
      @click="createNewFlow"
    >
      <Plus :size="16" />
    </button>

    <!-- Context Menu -->
    <Teleport to="body">
      <!-- A focus-trapped popup of action buttons (Tab to move, Enter to activate,
           Escape to close). Deliberately role="group", NOT role="menu": we don't
           implement the APG menu arrow-key model, so claiming it would mislead AT. -->
      <div
        v-if="contextMenu.visible"
        ref="contextMenuRef"
        class="context-menu"
        role="group"
        aria-label="Flow actions"
        :style="{ left: contextMenu.x + 'px', top: contextMenu.y + 'px' }"
        @keydown="onContextMenuKeydown"
      >
        <button
          class="menu-item"
          @click="renameFlow"
        >
          Rename
        </button>
        <button
          class="menu-item"
          @click="duplicateFlow"
        >
          Duplicate
        </button>
        <button
          class="menu-item"
          @click="exportFlowFromMenu"
        >
          Export Flow…
        </button>
        <button
          class="menu-item"
          @click="copyFlowFromMenu"
        >
          Copy Flow JSON
        </button>
        <template v-if="menuFlowPlayable">
          <button
            class="menu-item"
            title="A link that plays this flow without the editor (passwords and keys left out)"
            @click="copyPlayerLinkFromMenu"
          >
            Copy Player Link
          </button>
          <button
            class="menu-item"
            title="A small web page that plays this flow at latch.design (passwords and keys left out)"
            @click="exportPlayerFileFromMenu"
          >
            Export Player File…
          </button>
          <button
            v-if="menuFlowIsAnApp"
            class="menu-item"
            title="A program that plays this flow by itself, with nothing else installed"
            @click="exportAppFromMenu"
          >
            Export App…
          </button>
        </template>
        <div class="menu-divider" />
        <button
          class="menu-item"
          @click="closeFlowFromMenu"
        >
          Close Tab
        </button>
        <button
          class="menu-item danger"
          @click="deleteFlowFromMenu"
        >
          Delete Flow…
        </button>
      </div>
    </Teleport>

    <ExportAppModal
      :flow="exportingApp"
      @close="exportingApp = null"
    />

    <!-- Rename Modal -->
    <Teleport to="body">
      <div
        v-if="renameModal.visible"
        class="modal-overlay"
        @click.self="cancelRename"
        @keydown="onRenameKeydown"
      >
        <div
          ref="renameDialogRef"
          class="rename-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rename-modal-title"
        >
          <h3 id="rename-modal-title">
            Rename Flow
          </h3>
          <input
            ref="renameInput"
            v-model="renameModal.name"
            type="text"
            class="rename-input"
            placeholder="Flow name"
            autofocus
            @keydown="handleRenameKeydown"
          >
          <div class="modal-actions">
            <button
              class="btn btn-secondary"
              @click="cancelRename"
            >
              Cancel
            </button>
            <button
              class="btn btn-primary"
              @click="confirmRename"
            >
              Rename
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Delete Confirmation Modal -->
    <Teleport to="body">
      <div
        v-if="deleteModal.visible"
        class="modal-overlay"
        @click.self="cancelDelete"
        @keydown="onDeleteKeydown"
      >
        <div
          ref="deleteDialogRef"
          class="delete-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
        >
          <h3 id="delete-modal-title">
            Delete Flow
          </h3>
          <p class="delete-message">
            Are you sure you want to delete <strong>{{ deleteModal.flowName }}</strong>? This cannot be undone.
          </p>
          <div class="modal-actions">
            <button
              class="btn btn-secondary"
              @click="cancelDelete"
            >
              Cancel
            </button>
            <button
              class="btn btn-danger"
              @click="confirmDelete"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.flow-tabs {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: 32px;
  padding: 0 var(--space-2);
  background: var(--color-neutral-900);
  border-bottom: 1px solid var(--color-neutral-700);
}

.tabs-container {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  /* Size to the tabs so the new-tab button sits right after them, not at the far
     end of the row; still shrinks + scrolls when the tabs overflow. */
  flex: 0 1 auto;
  min-width: 0;
  scrollbar-width: none;
}

.tabs-container::-webkit-scrollbar {
  display: none;
}

.flow-tab {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-400);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
  max-width: 160px;
}

.flow-tab:hover {
  color: var(--color-neutral-200);
  background: var(--color-neutral-800);
}

.flow-tab.active {
  color: var(--color-neutral-0);
  background: var(--color-neutral-700);
}

.flow-tab:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: -2px;
}

.tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dirty-dot {
  color: var(--color-warning);
  margin-left: 2px;
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  color: var(--color-neutral-500);
  cursor: pointer;
  opacity: 0;
  transition: all 0.1s ease;
}

.flow-tab:hover .close-btn,
.flow-tab:focus-within .close-btn {
  opacity: 1;
}

.close-btn:hover {
  background: var(--color-neutral-600);
  color: var(--color-neutral-200);
}

.new-tab-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: all 0.15s ease;
}

.new-tab-btn:hover {
  background: var(--color-neutral-700);
  color: var(--color-neutral-200);
}

/* Context Menu */
.context-menu {
  position: fixed;
  z-index: 1000;
  min-width: 150px;
  background: var(--color-neutral-800);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-sm);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  padding: var(--space-1);
}

.menu-item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-200);
  background: transparent;
  border: none;
  text-align: left;
  cursor: pointer;
  border-radius: var(--radius-xs);
  transition: background 0.1s ease;
}

.menu-item:hover:not(:disabled) {
  background: var(--color-neutral-700);
}

.menu-item:disabled {
  color: var(--color-neutral-500);
  cursor: not-allowed;
}

.menu-item.danger {
  color: var(--color-error);
}

.menu-item.danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.15);
}

.menu-divider {
  height: 1px;
  background: var(--color-neutral-600);
  margin: var(--space-1) 0;
}

/* Rename Modal */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1001;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}

.rename-modal {
  width: 320px;
  padding: var(--space-4);
  background: var(--color-neutral-800);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-md);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.rename-modal h3 {
  margin: 0 0 var(--space-3) 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-100);
}

.rename-input {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-100);
  background: var(--color-neutral-900);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-4);
}

.rename-input:focus {
  outline: none;
  border-color: var(--color-primary-500);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}

.modal-actions .btn {
  padding: var(--space-2) var(--space-4);
  font-size: var(--font-size-sm);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all 0.15s ease;
}

.modal-actions .btn-secondary {
  background: var(--color-neutral-700);
  border: 1px solid var(--color-neutral-600);
  color: var(--color-neutral-200);
}

.modal-actions .btn-secondary:hover {
  background: var(--color-neutral-600);
}

.modal-actions .btn-primary {
  background: var(--color-primary-500);
  border: 1px solid var(--color-primary-500);
  color: white;
}

.modal-actions .btn-primary:hover {
  background: var(--color-primary-600);
}

/* Delete Modal */
.delete-modal {
  width: 360px;
  padding: var(--space-4);
  background: var(--color-neutral-800);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-md);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}

.delete-modal h3 {
  margin: 0 0 var(--space-3) 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-100);
}

.delete-message {
  margin: 0 0 var(--space-4) 0;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-300);
  line-height: 1.5;
}

.modal-actions .btn-danger {
  background: var(--color-error);
  border: 1px solid var(--color-error);
  color: white;
}

.modal-actions .btn-danger:hover {
  background: #dc2626;
}
</style>
