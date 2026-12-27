<script setup lang="ts">
/** The top of the Properties tab: what the node is, its name to change, and deleting it. */
import { computed } from 'vue'
import type { Node } from '@vue-flow/core'
import { Pencil, Trash2 } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import { categoryMeta, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useGraphEdits } from '@/composables/useGraphEdits'
import { useLabelEditing } from '@/composables/useLabelEditing'

const props = defineProps<{ node: Node; definition: NodeDefinition | null }>()

const flows = useFlowsStore()
const ui = useUIStore()
const graphEdits = useGraphEdits()
const { withHistory } = useFlowHistory()

const category = computed(() => props.definition && categoryMeta[props.definition.category])
const label = computed(() => (props.node.data?.label as string) || props.definition?.name || 'Node')

// A rename is its own undo step, not part of a burst of control edits.
const { isEditingLabel, editedLabel, startEditingLabel, saveLabel, onLabelKeydown } = useLabelEditing(label, (name) => {
  withHistory(`Rename to ${name}`, () => flows.updateNodeData(props.node.id, { label: name }))
})

function deleteNode(): void {
  // One undo step. Its exposed controls and tile stay, as for a canvas delete, so undo brings them
  // back; the Control Panel prunes those of nodes gone when it mounts.
  graphEdits.deleteSelection([props.node.id], [])
  ui.clearSelection()
  ui.setInspectedNode(null)
}
</script>

<template>
  <div class="node-info">
    <div class="node-info-top">
      <div
        class="node-category-badge"
        :style="{ background: category?.color ?? 'var(--color-neutral-400)' }"
      >
        {{ category?.label ?? 'Unknown' }}
      </div>
      <button
        class="delete-node-btn"
        title="Delete node"
        aria-label="Delete node"
        @click="deleteNode"
      >
        <Trash2 :size="14" />
      </button>
    </div>
    <div class="node-name-row">
      <input
        v-if="isEditingLabel"
        ref="labelInputRef"
        v-model="editedLabel"
        type="text"
        class="node-name-input"
        aria-label="Node name"
        @blur="saveLabel"
        @keydown="onLabelKeydown"
      >
      <template v-else>
        <h3
          class="node-name"
          title="Click to edit label"
          @click="startEditingLabel"
        >
          {{ label }}
        </h3>
        <button
          class="edit-label-btn"
          title="Edit label"
          aria-label="Edit label"
          @click="startEditingLabel"
        >
          <Pencil :size="12" />
        </button>
      </template>
    </div>
    <p class="node-description">
      {{ definition?.description }}
    </p>
  </div>
</template>

<style scoped>
.node-info {
  padding: var(--space-4);
  border-bottom: 1px solid var(--color-neutral-100);
}

.node-info-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-2);
}

.node-category-badge {
  display: inline-block;
  padding: 2px var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: white;
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  border-radius: 2px;
}

.delete-node-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
  color: var(--color-neutral-500);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.delete-node-btn:hover {
  background: var(--color-error);
  border-color: var(--color-error);
  color: white;
}

.node-name-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
}

.node-name {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-900);
  margin: 0;
  cursor: pointer;
  padding: 2px 4px;
  margin: -2px -4px;
  border-radius: var(--radius-xs);
  transition: background var(--transition-fast);
}

.node-name:hover {
  background: var(--color-neutral-100);
}

.node-name-input {
  flex: 1;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-900);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-primary-400);
  border-radius: var(--radius-xs);
  outline: none;
  background: var(--color-neutral-0);
}

.edit-label-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.edit-label-btn:hover {
  background: var(--color-neutral-200);
  color: var(--color-neutral-600);
}

.node-description {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-500);
  margin: 0;
  line-height: var(--line-height-relaxed);
}
</style>
