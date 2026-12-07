<script setup lang="ts">
/**
 * Node presets (node parity plan, 2.3) in the Properties panel: save the selected node's values
 * under a name, recall, rename or delete them. Presets belong to the flow and to the node type (for
 * a Subflow node, to its subflow), so every such node in the flow can use them.
 */
import { computed, nextTick, ref } from 'vue'
import { Pencil, X } from '@lucide/vue'
import type { NodeDefinition } from '@/stores/nodes'
import { usePresetsStore } from '@/stores/presets'

const props = defineProps<{ nodeId: string; definition: NodeDefinition }>()
const presets = usePresetsStore()

const key = computed(() => presets.presetKeyOf(props.nodeId) ?? props.definition.id)
const list = computed(() => presets.presetsFor(key.value))
const name = ref('')
const message = ref('')
const renaming = ref<string | null>(null)
const renameText = ref('')
const renameInput = ref<HTMLInputElement[] | null>(null)

function save(): void {
  const clean = name.value.trim()
  if (!clean) return
  const replaced = list.value.some((p) => p.name === clean)
  if (presets.savePreset(props.nodeId, clean)) {
    message.value = replaced ? `Updated "${clean}"` : `Saved "${clean}"`
    name.value = ''
  }
}

function recall(preset: string): void {
  if (presets.recallPreset(props.nodeId, preset)) message.value = `Recalled "${preset}"`
}

async function startRename(preset: string): Promise<void> {
  renaming.value = preset
  renameText.value = preset
  await nextTick()
  renameInput.value?.[0]?.select()
}

function finishRename(): void {
  const from = renaming.value
  renaming.value = null
  if (!from || renameText.value.trim() === from) return
  message.value = presets.renamePreset(key.value, from, renameText.value)
    ? `Renamed to "${renameText.value.trim()}"`
    : 'That name is taken or empty'
}

function remove(preset: string): void {
  presets.deletePreset(key.value, preset)
  message.value = `Deleted "${preset}"`
}
</script>

<template>
  <div class="node-presets">
    <ul
      v-if="list.length"
      class="preset-list"
    >
      <li
        v-for="p in list"
        :key="p.name"
        class="preset-item"
      >
        <input
          v-if="renaming === p.name"
          ref="renameInput"
          v-model="renameText"
          class="preset-rename"
          :aria-label="`New name for preset ${p.name}`"
          @keydown.enter.prevent="finishRename"
          @keydown.escape.prevent="renaming = null"
          @blur="finishRename"
        >
        <button
          v-else
          type="button"
          class="preset-recall"
          :title="`Recall: set this node's controls to ${p.name}`"
          @click="recall(p.name)"
        >
          {{ p.name }}
        </button>
        <button
          type="button"
          class="preset-icon"
          :aria-label="`Rename preset ${p.name}`"
          @click="startRename(p.name)"
        >
          <Pencil :size="12" />
        </button>
        <button
          type="button"
          class="preset-icon"
          :aria-label="`Delete preset ${p.name}`"
          @click="remove(p.name)"
        >
          <X :size="12" />
        </button>
      </li>
    </ul>
    <p
      v-else
      class="preset-empty"
    >
      No presets for {{ definition.name }} in this flow yet.
    </p>
    <form
      class="preset-save"
      @submit.prevent="save"
    >
      <input
        v-model="name"
        class="preset-name"
        placeholder="Preset name"
        aria-label="New preset name"
        maxlength="60"
      >
      <button
        type="submit"
        class="preset-save-btn"
        :disabled="!name.trim()"
      >
        Save
      </button>
    </form>
    <p
      class="preset-message"
      role="status"
    >
      {{ message }}
    </p>
  </div>
</template>

<style scoped>
.node-presets {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
}

.preset-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.preset-item {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.preset-recall,
.preset-rename {
  flex: 1;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  text-align: left;
  color: var(--color-neutral-800);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-300);
}

.preset-recall {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
}

.preset-recall:hover {
  border-color: var(--color-neutral-500);
}

.preset-icon {
  display: inline-flex;
  padding: var(--space-1);
  color: var(--color-neutral-500);
  background: none;
  border: 1px solid transparent;
  cursor: pointer;
}

.preset-icon:hover {
  color: var(--color-neutral-800);
}

.preset-save {
  display: flex;
  gap: var(--space-1);
}

.preset-name {
  flex: 1;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  border: 1px solid var(--color-neutral-300);
}

.preset-save-btn {
  padding: var(--space-1) var(--space-3);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-0);
  background: var(--color-primary-500);
  border: none;
  cursor: pointer;
}

.preset-save-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.preset-recall:focus-visible,
.preset-icon:focus-visible,
.preset-save-btn:focus-visible,
.preset-name:focus-visible,
.preset-rename:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}

.preset-empty,
.preset-message {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.preset-message:empty {
  display: none;
}
</style>
