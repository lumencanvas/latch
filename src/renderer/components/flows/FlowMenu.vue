<script setup lang="ts">
/**
 * What can be done with a flow, from its tab or its row in the library, and what some of it asks
 * first. Renaming is the caller's: each shows the name in its own way.
 */
import { computed, onMounted, ref } from 'vue'
import { useFlowLibrary } from '@/composables/useFlowLibrary'
import { copyPlayerLink, exportPlayerFile } from '@/services/player/share'
import { useFlowsStore } from '@/stores/flows'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import ExportAppModal from '@/components/modals/ExportAppModal.vue'
import type { MenuItem, MenuPlace } from '@/components/menus/menu'
import PopupMenu from '@/components/menus/PopupMenu.vue'

const props = defineProps<{ flowId: string | null; at: MenuPlace | null }>()
const emit = defineEmits<{ close: []; rename: [id: string] }>()

const flows = useFlowsStore()
const lib = useFlowLibrary()
const deleting = ref<{ id: string; name: string } | null>(null)
const exportingApp = ref<{ id: string; name: string } | null>(null)

// Export App: on the desktop, when it came with the native player an app is a copy of.
const canExportApps = ref(false)
onMounted(async () => { canExportApps.value = (await window.electronAPI?.player?.get())?.available === true })

const groups = computed<MenuItem[][]>(() => {
  const flow = props.flowId ? flows.getFlowById(props.flowId) : undefined
  if (!flow) return []
  const { id, name } = flow
  const isOpen = flow.open !== false
  // It needs a window to show, or nobody could close it.
  const isAnApp = canExportApps.value && flow.nodes.some((n) => n.data?.nodeType === 'main-output')
  return [
    [
      ...(id === flows.activeFlowId ? [] : [{ label: isOpen ? 'Switch to tab' : 'Open in a tab', run: () => lib.openFlow(id) }]),
      { label: 'Rename', run: () => emit('rename', id) },
      { label: 'Duplicate', run: () => lib.duplicateFlow(id) },
    ],
    [
      { label: 'Export flow file…', run: () => lib.exportFlow(id) },
      { label: 'Copy flow JSON', run: () => lib.copyFlowJson(id) },
    ],
    flow.isSubflow ? [] : [
      { label: 'Copy player link', title: 'A link that plays this flow without the editor (passwords and keys left out)', run: () => copyPlayerLink(id) },
      { label: 'Export player file…', title: 'A small web page that plays this flow at latch.design (passwords and keys left out)', run: () => exportPlayerFile(id) },
      ...(isAnApp ? [{ label: 'Export App…', title: 'A program that plays this flow by itself, with nothing else installed', run: () => { exportingApp.value = { id, name } } }] : []),
    ],
    [
      ...(isOpen ? [{ label: 'Close tab', run: () => lib.closeFlow(id) }] : []),
      { label: 'Delete…', danger: true, run: () => { deleting.value = { id, name } } },
    ],
  ]
})

function confirmDelete(): void {
  const id = deleting.value?.id
  deleting.value = null
  if (id) void lib.deleteFlow(id)
}
</script>

<template>
  <PopupMenu
    :at="at"
    label="Flow actions"
    :groups="groups"
    @close="emit('close')"
  />
  <ConfirmDialog
    :open="!!deleting"
    :title="`Delete “${deleting?.name}”?`"
    @cancel="deleting = null"
    @confirm="confirmDelete"
  >
    It's removed from here for good. Export it first if you might want it back.
    <template #actions>
      <button
        type="button"
        class="btn btn-ghost"
        @click="deleting && lib.exportFlow(deleting.id)"
      >
        Export first
      </button>
    </template>
  </ConfirmDialog>
  <ExportAppModal
    :flow="exportingApp"
    @close="exportingApp = null"
  />
</template>
