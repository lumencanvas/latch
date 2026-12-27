<script setup lang="ts">
/** The Properties tab: everything about one node, in sections. */
import { computed } from 'vue'
import type { Node } from '@vue-flow/core'
import { ChevronRight, Code } from '@lucide/vue'
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import { usePresetsStore } from '@/stores/presets'
import { useUIStore } from '@/stores/ui'
import { coreTypes, engineInUse } from '@/engine/hybrid/status'
import { safeDynamicControls } from '@/services/security/flowTrust'
import NodePresetsMenu from '@/components/presets/NodePresetsMenu.vue'
import TexturePreview from '@/components/preview/TexturePreview.vue'
import NodeControls from './NodeControls.vue'
import NodeHeading from './NodeHeading.vue'
import NodePorts from './NodePorts.vue'
import PanelSection from './PanelSection.vue'
import RunsIn from './RunsIn.vue'

const props = defineProps<{ node: Node; definition: NodeDefinition | null }>()

const ui = useUIStore()
const presets = usePresetsStore()

/** The definition's controls and the node's own: a Shader's uniforms, a Subflow node's parameters. */
const controls = computed<ControlDefinition[]>(() => {
  const defined = props.definition?.controls ?? []
  const ids = new Set(defined.map((c) => c.id))
  const own = safeDynamicControls<ControlDefinition>(props.node.data?.nodeType, props.node.data?._dynamicControls)
  return [...defined, ...own.filter((c) => !ids.has(c.id))]
})

/** The window its code is written in, for the nodes that have one. */
const editor = computed(() => {
  if (props.definition?.id === 'shader') return { label: 'Open Shader Editor', open: () => ui.openShaderEditor(props.node.id) }
  if (props.definition?.id === 'function') return { label: 'Open Code Editor', open: () => ui.openCodeEditor(props.node.id) }
  return null
})
</script>

<template>
  <div class="node-properties">
    <NodeHeading
      :node="node"
      :definition="definition"
    />

    <template v-if="definition">
      <PanelSection
        v-if="definition.outputs.some((o) => o.type === 'texture')"
        title="Preview"
      >
        <TexturePreview
          class="preview"
          :node-id="node.id"
          :width="280"
          :height="180"
        />
      </PanelSection>

      <div
        v-if="editor"
        class="editor-section"
      >
        <button
          class="editor-btn"
          @click="editor.open()"
        >
          <Code :size="16" />
          <span>{{ editor.label }}</span>
          <ChevronRight :size="16" />
        </button>
      </div>

      <PanelSection
        v-if="controls.length"
        title="Controls"
      >
        <NodeControls
          :node="node"
          :definition="definition"
          :controls="controls"
        />
      </PanelSection>

      <!-- This type's saved control values in this flow -->
      <PanelSection
        v-if="presets.canPreset(node.id)"
        title="Presets"
      >
        <NodePresetsMenu
          :node-id="node.id"
          :definition="definition"
        />
      </PanelSection>

      <NodePorts
        :node-id="node.id"
        :definition="definition"
      />

      <RunsIn
        v-if="engineInUse === 'rust' && coreTypes.has(definition.id)"
        :definition="definition"
      />
    </template>
  </div>
</template>

<style scoped>
.node-properties {
  flex: 1;
  overflow-y: auto;
}

.preview {
  margin: var(--space-3) auto;
}

.editor-section {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-neutral-100);
}

.editor-btn {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-3);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-primary-600);
  background: var(--color-primary-50);
  border: 1px solid var(--color-primary-200);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.editor-btn:hover {
  background: var(--color-primary-100);
  border-color: var(--color-primary-300);
}

.editor-btn span {
  flex: 1;
  text-align: left;
}
</style>
