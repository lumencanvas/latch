<script setup lang="ts">
/**
 * A node's name in its header: cut short when it's long, and changed with a double-click. Every
 * node's, whether BaseNode draws it or it has a face of its own. It's in the header's own colour;
 * a small header sets `--node-title-size`.
 */
import { toRef } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { useLabelEditing } from '@/composables/useLabelEditing'

const props = defineProps<{ nodeId: string; label: string }>()

const flows = useFlowsStore()
const { isEditingLabel, editedLabel, startEditingLabel, saveLabel, onLabelKeydown } =
  useLabelEditing(toRef(props, 'label'), (label) => flows.updateNodeData(props.nodeId, { label }))
</script>

<template>
  <input
    v-if="isEditingLabel"
    ref="labelInputRef"
    v-model="editedLabel"
    type="text"
    class="node-title-input"
    aria-label="Node name"
    @blur="saveLabel"
    @keydown="onLabelKeydown"
    @mousedown.stop
    @click.stop
  >
  <span
    v-else
    class="node-title"
    :title="`${label} — double-click to edit label`"
    @dblclick.stop.prevent="startEditingLabel"
  >{{ label }}</span>
</template>

<style scoped>
.node-title,
.node-title-input {
  flex: 1;
  font-family: var(--font-mono);
  font-size: var(--node-title-size, var(--font-size-sm));
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.node-title {
  min-width: 0;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: inherit;
  cursor: text;
  padding: 2px 4px;
  margin: -2px -4px;
  border-radius: 2px;
  transition: background var(--transition-fast);
}

.node-title:hover {
  background: color-mix(in srgb, currentColor 12%, transparent);
}

.node-title-input {
  min-width: 60px;
  width: 0;
  padding: 1px 4px;
  color: var(--color-neutral-800);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-primary-400);
  border-radius: 2px;
  outline: none;
}
</style>
