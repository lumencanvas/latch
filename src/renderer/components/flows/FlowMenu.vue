<script setup lang="ts">
/**
 * What can be done with a flow, from its tab or its row in the library, and what some of it asks
 * first. Renaming is the caller's: each shows the name in its own way.
 */
import { computed, ref } from 'vue'
import { whyNoApp, type NoApp } from '@/composables/useExportApp'
import { useFlowLibrary } from '@/composables/useFlowLibrary'
import { copyPlayerLink, exportPlayerFile } from '@/services/player/share'
import { useFlowsStore } from '@/stores/flows'
import ConfirmDialog from '@/components/modals/ConfirmDialog.vue'
import ExportAppModal from '@/components/modals/ExportAppModal.vue'
import type { MenuItem, MenuPlace } from '@/components/menus/menu'
import PopupMenu from '@/components/menus/PopupMenu.vue'

const props = defineProps<{
  flowId: string | null
  at: MenuPlace | null
  /** Only the ways to share it. */
  sharing?: boolean
}>()
const emit = defineEmits<{ close: []; rename: [id: string] }>()

const flows = useFlowsStore()
const lib = useFlowLibrary()
const deleting = ref<{ id: string; name: string } | null>(null)
const exportingApp = ref<{ id: string; name: string; blocked: NoApp | null } | null>(null)

const groups = computed<MenuItem[][]>(() => {
  const flow = props.flowId ? flows.getFlowById(props.flowId) : undefined
  if (!flow) return []
  const { id, name } = flow
  const isOpen = flow.open !== false
  const share: MenuItem[][] = [
    [
      { label: 'Export flow file…', run: () => lib.exportFlow(id) },
      { label: 'Copy flow JSON', run: () => lib.copyFlowJson(id) },
    ],
    flow.isSubflow ? [] : [
      { label: 'Copy player link', title: 'A link that plays this flow without the editor (passwords and keys left out)', run: () => copyPlayerLink(id) },
      { label: 'Export player file…', title: 'A small web page that plays this flow at latch.design (passwords and keys left out)', run: () => exportPlayerFile(id) },
      { label: 'Export App…', title: 'A program that plays this flow by itself, with nothing else installed', run: async () => { exportingApp.value = { id, name, blocked: await whyNoApp(id) } } },
    ],
  ]
  if (props.sharing) return share
  return [
    [
      ...(id === flows.activeFlowId ? [] : [{ label: isOpen ? 'Switch to tab' : 'Open in a tab', run: () => lib.openFlow(id) }]),
      { label: 'Rename', run: () => emit('rename', id) },
      { label: 'Duplicate', run: () => lib.duplicateFlow(id) },
    ],
    ...share,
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
    :label="sharing ? 'Share this flow' : 'Flow actions'"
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
