<script setup lang="ts">
/**
 * What's in a Control Panel tile, and its writes to the node: the one control it is, or what the node
 * draws (its folder's PanelTile.vue), or its declared layout, or each of its controls.
 */
import { computed, defineAsyncComponent } from 'vue'
import type { ControlDefinition } from '@/engine/nodeDefinition'
import type { PlacedTile } from '@/composables/usePanelTiles'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import { panelTile } from '@/registry/panelTiles'
import { useFlowsStore } from '@/stores/flows'

// Only a tile with a declared layout needs it, and it brings the previews and file pickers along: a
// phone playing this panel (remote/) has neither.
const NodeView = defineAsyncComponent(() => import('@/components/controls/NodeView.vue'))

const props = defineProps<{
  tile: PlacedTile
  /** The room there is to draw in, in pixels. */
  width: number
  height: number
  editMode: boolean
}>()

const flows = useFlowsStore()
/** One function for the tile's life, so what's in it isn't drawn again for a new one. */
const set = (values: Record<string, unknown>): void => flows.updateNodeData(props.tile.node.id, values)

const drawn = computed(() => (props.tile.control ? undefined : panelTile(props.tile.nodeType)))
/** The controls it shows, when it doesn't draw itself. */
const controls = computed<ControlDefinition[]>(() => (props.tile.control ? [props.tile.control] : props.tile.definition?.controls ?? []))
const valueOf = (c: ControlDefinition): unknown => props.tile.node.data?.[c.id] ?? c.default

/** Its definition with the tile's layout as the one NodeView draws. */
const declared = computed(() => {
  const { control, definition } = props.tile
  return !control && definition?.performance?.ui ? { ...definition, ui: definition.performance.ui } : undefined
})
</script>

<template>
  <!-- The panel is dark whatever the app's theme is, and so are the controls on it. -->
  <div
    class="control-widget"
    data-theme="dark"
  >
    <component
      :is="drawn"
      v-if="drawn"
      :node="tile.node"
      :definition="tile.definition"
      :label="tile.label"
      :accent="tile.accent"
      :width="width"
      :height="height"
      :edit-mode="editMode"
      :set="set"
    />
    <!-- A tile that's one control is that control's to press all over, for mapping it. -->
    <div
      v-else
      :class="tile.control ? 'exposed-control' : 'performance-tile'"
      :data-bind-node="tile.control && tile.node.id"
      :data-bind-control="tile.control?.id"
    >
      <NodeView
        v-if="declared"
        :node-id="tile.node.id"
        :definition="declared"
        :values="Object.fromEntries(controls.map((c) => [c.id, valueOf(c)]))"
        surface="panel"
        @update="(id: string, v: unknown) => set({ [id]: v })"
      />
      <template v-else>
        <ControlRenderer
          v-for="c in controls"
          :key="c.id"
          :data-bind-node="tile.node.id"
          :data-bind-control="c.id"
          :control="c"
          :model-value="valueOf(c)"
          context="panel"
          @update="(v: unknown) => set({ [c.id]: v })"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.control-widget {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  z-index: 1;
}

.exposed-control,
.performance-tile {
  width: 100%;
  padding: 4px 2px;
}

/* A node's controls, stacked */
.performance-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
</style>
