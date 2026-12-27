<script setup lang="ts">
import { Boxes } from '@lucide/vue'
import NodeExplorer from '@/components/node-explorer/NodeExplorer.vue'
import { useUIStore } from '@/stores/ui'
import DialogFrame from './DialogFrame.vue'

const ui = useUIStore()
</script>

<template>
  <DialogFrame
    :open="ui.nodeExplorerOpen"
    title="Node Explorer"
    :icon="Boxes"
    :width="900"
    close-label="Close node explorer"
    style="height: 700px"
    bare
    @close="ui.closeNodeExplorer()"
  >
    <NodeExplorer
      :open-on="ui.nodeExplorerTab"
      @close="ui.closeNodeExplorer()"
    />
  </DialogFrame>
</template>
