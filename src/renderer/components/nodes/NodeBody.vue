<script setup lang="ts">
/** What a node shows under its header: a preview of what it makes, and its controls. */
import { computed } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import ControlRenderer from '@/components/controls/ControlRenderer.vue'
import NodeView from '@/components/controls/NodeView.vue'
import TexturePreview from '@/components/preview/TexturePreview.vue'
import { bodyPreview, drawnInNode, hasTexture } from './nodeShape'

const props = defineProps<{
  nodeId: string
  label: string
  data: Record<string, unknown>
  definition: NodeDefinition
  /** The controls to draw, where the definition has no `ui` of its own. */
  controls: ControlDefinition[]
  values: Record<string, unknown>
}>()

/** A node with more than this many (a Shader's uniforms, a light) would be as tall as the screen. */
const MOST_CONTROLS = 8
const shown = computed(() => props.controls.filter(drawnInNode).slice(0, MOST_CONTROLS))
const left = computed(() => props.controls.length - shown.value.length)

const preview = computed(() => bodyPreview(props.definition.id))

const flows = useFlowsStore()
const ui = useUIStore()
const { recordParamEdit } = useFlowHistory()

function update(id: string, value: unknown): void {
  recordParamEdit(props.nodeId, `Change ${props.label}`, () => flows.updateNodeData(props.nodeId, { [id]: value }))
}

function openInProperties(): void {
  ui.selectNodes([props.nodeId])
  ui.setInspectedNode(props.nodeId)
  ui.openPropertiesPanel()
}
</script>

<template>
  <div class="node-body">
    <div
      v-if="hasTexture(definition)"
      class="node-preview"
    >
      <TexturePreview
        :node-id="nodeId"
        :width="120"
        :height="80"
      />
    </div>
    <div
      v-if="preview"
      class="node-preview node-type-preview"
      @mousedown.stop
    >
      <component
        :is="preview"
        :data="data"
      />
    </div>

    <div
      v-if="definition.ui"
      class="node-controls"
    >
      <NodeView
        :node-id="nodeId"
        :definition="definition"
        :values="values"
        surface="node"
        @update="update"
      />
    </div>
    <div
      v-else-if="controls.length"
      class="node-controls"
    >
      <div
        v-for="control in shown"
        :key="control.id"
        class="inline-control"
        :data-bind-node="nodeId"
        :data-bind-control="control.id"
      >
        <label
          class="control-label"
          :title="control.label"
        >{{ control.label }}</label>
        <ControlRenderer
          :control="control"
          :model-value="values[control.id]"
          context="canvas"
          @update="(v) => update(control.id, v)"
        />
      </div>
      <button
        v-if="left"
        type="button"
        class="more-controls-btn nodrag"
        :aria-label="`${left} more controls — open ${label} in the Properties panel`"
        @click.stop="openInProperties"
      >
        {{ shown.length ? `+${left} more` : left }} in Properties
      </button>
    </div>
  </div>
</template>

<style scoped>
.node-body {
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.node-preview {
  margin: 0 auto;
  border-radius: 2px;
  overflow: hidden;
}

/* The previews of a type (gradient, curve, rhythm) are as wide as the node. */
.node-type-preview {
  width: 100%;
  margin-bottom: var(--space-2);
}

.node-controls {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.inline-control {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.control-label {
  flex-shrink: 0;
  max-width: 90px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 9px;
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-500);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  min-width: 40px;
}

.more-controls-btn {
  align-self: stretch;
  padding: 3px var(--space-2);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--color-neutral-600);
  background: var(--color-neutral-50);
  border: 1px dashed var(--color-neutral-300);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.more-controls-btn:hover {
  color: var(--color-primary-600);
  border-color: var(--color-primary-400);
}

.more-controls-btn:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
