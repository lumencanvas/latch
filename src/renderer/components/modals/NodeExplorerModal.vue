<script setup lang="ts">
import { watch } from 'vue'
import { Boxes } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { useNodeExplorerStore } from '@/stores/node-explorer'
import { flowSnippets } from '@/data/flow-snippets'
import NodeExplorer from '@/components/node-explorer/NodeExplorer.vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'

const uiStore = useUIStore()
const explorerStore = useNodeExplorerStore()


// Reset explorer state when opening
watch(() => uiStore.nodeExplorerOpen, (open) => {
  if (open) {
    explorerStore.reset()
    explorerStore.setTab(uiStore.nodeExplorerTab)
  }
})

function close() {
  uiStore.closeNodeExplorer()
}

function handleAddNode(nodeId: string) {
  uiStore.requestNodeAdd(nodeId)
  close()
}

function handleInsertSnippet(snippetId: string) {
  // Placement mode: the editor shows the example under the cursor until a click drops it.
  if (!flowSnippets.some(s => s.id === snippetId)) return
  uiStore.beginSnippetPlacement(snippetId)
  close()
}
</script>

<template>
  <DialogFrame
    :open="uiStore.nodeExplorerOpen"
    title="Node Explorer"
    :icon="Boxes"
    :width="900"
    close-label="Close node explorer"
    style="height: 700px"
    bare
    @close="close"
  >
    <NodeExplorer
      @add-node="handleAddNode"
      @insert-snippet="handleInsertSnippet"
      @close="close"
    />
  </DialogFrame>
</template>

<style scoped>
/* Transitions */
</style>
