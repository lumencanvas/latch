<script setup lang="ts">
/**
 * Scenes in the Control Panel (node parity plan, 2.3): save the exposed controls as a named scene,
 * recall one with a click, and morph between two with a slider. The morph shows its values live
 * through the override layer (E12) and writes the flow once, when the slider is let go.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import { usePresetsStore } from '@/stores/presets'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useFlowsStore } from '@/stores/flows'

/** `player`: in the standalone player scenes are recalled and morphed, not made, renamed or deleted. */
defineProps<{ player?: boolean }>()

const presets = usePresetsStore()
const controlPanel = useControlPanelStore()
const flows = useFlowsStore()

const scenes = computed(() => presets.scenes())
const hasExposed = computed(() => {
  const flow = flows.activeFlow
  if (!flow) return false
  const ids = new Set(flow.nodes.map((n) => n.id))
  return controlPanel.exposedIn(flow.id).some((e) => ids.has(e.nodeId))
})
const name = ref('')
const message = ref('')
const a = ref('')
const b = ref('')
const amount = ref(0)
const renaming = ref<string | null>(null)
const renameText = ref('')
const renameInput = ref<HTMLInputElement[] | null>(null)

// Default the morph to the first two scenes, and keep its picks valid as scenes come and go.
watch(scenes, (list) => {
  if (!list.some((s) => s.id === a.value)) a.value = list[0]?.id ?? ''
  if (!list.some((s) => s.id === b.value)) b.value = list[1]?.id ?? list[0]?.id ?? ''
  // Two scenes or more: morph between two different ones (the first save had set both to it).
  if (b.value === a.value && list.length >= 2) b.value = list.find((s) => s.id !== a.value)!.id
}, { immediate: true, deep: true })

function save(): void {
  const s = presets.saveScene(name.value)
  if (s) {
    message.value = `Saved scene "${s.name}"`
    name.value = ''
  }
}

function recall(id: string, label: string): void {
  if (presets.recallScene(id)) {
    message.value = `Recalled "${label}"`
    amount.value = id === b.value ? 1 : id === a.value ? 0 : amount.value
  }
}

function onMorph(): void {
  if (a.value && b.value) presets.morph(a.value, b.value, amount.value)
}

function onRelease(): void {
  presets.releaseMorph(true)
}

async function startRename(id: string, current: string): Promise<void> {
  renaming.value = id
  renameText.value = current
  await nextTick()
  renameInput.value?.[0]?.select()
}

function finishRename(): void {
  const id = renaming.value
  renaming.value = null
  if (id) presets.renameScene(id, renameText.value)
}
</script>

<template>
  <div
    class="scenes-bar"
    role="group"
    aria-label="Scenes"
  >
    <span class="scenes-label">Scenes</span>
    <div
      v-for="s in scenes"
      :key="s.id"
      class="scene"
    >
      <input
        v-if="renaming === s.id"
        ref="renameInput"
        v-model="renameText"
        class="scene-rename"
        :aria-label="`New name for scene ${s.name}`"
        @keydown.enter.prevent="finishRename"
        @keydown.escape.prevent="renaming = null"
        @blur="finishRename"
      >
      <button
        v-else
        type="button"
        class="scene-btn"
        :title="player ? `Recall ${s.name}` : `Recall ${s.name} (double-click to rename)`"
        @click="recall(s.id, s.name)"
        @dblclick="!player && startRename(s.id, s.name)"
      >
        {{ s.name }}
      </button>
      <button
        v-if="!player"
        type="button"
        class="scene-delete"
        :aria-label="`Delete scene ${s.name}`"
        @click="presets.deleteScene(s.id)"
      >
        <X :size="11" />
      </button>
    </div>

    <form
      v-if="!player"
      class="scene-save"
      @submit.prevent="save"
    >
      <input
        v-model="name"
        class="scene-name"
        :placeholder="hasExposed ? 'Scene name' : 'Expose controls first'"
        :disabled="!hasExposed"
        aria-label="New scene name"
        maxlength="40"
      >
      <button
        type="submit"
        class="scene-save-btn"
        :disabled="!hasExposed || !name.trim()"
      >
        Save scene
      </button>
    </form>

    <div
      v-if="scenes.length >= 2"
      class="scene-morph"
    >
      <select
        v-model="a"
        aria-label="Morph from scene"
      >
        <option
          v-for="s in scenes"
          :key="s.id"
          :value="s.id"
        >
          {{ s.name }}
        </option>
      </select>
      <input
        v-model.number="amount"
        type="range"
        min="0"
        max="1"
        step="0.01"
        aria-label="Morph between the two scenes"
        @input="onMorph"
        @change="onRelease"
      >
      <select
        v-model="b"
        aria-label="Morph to scene"
      >
        <option
          v-for="s in scenes"
          :key="s.id"
          :value="s.id"
        >
          {{ s.name }}
        </option>
      </select>
    </div>

    <span
      class="scenes-message"
      role="status"
    >{{ message }}</span>
  </div>
</template>

<style scoped>
.scenes-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 8px 16px;
  font-size: 12px;
  color: #d4d4d4;
  border-bottom: 1px solid #1f1f1f;
}

.scenes-label {
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #8a8a8a;
}

.scene {
  display: inline-flex;
  align-items: center;
}

.scene-btn,
.scene-rename {
  padding: 4px 10px;
  font: inherit;
  color: #e5e5e5;
  background: #1a1a1a;
  border: 1px solid #333;
  border-radius: 3px 0 0 3px;
}

.scene-btn {
  cursor: pointer;
}

.scene-btn:hover {
  border-color: #555;
}

.scene-delete {
  display: inline-flex;
  padding: 5px 5px;
  color: #8a8a8a;
  background: #1a1a1a;
  border: 1px solid #333;
  border-left: none;
  border-radius: 0 3px 3px 0;
  cursor: pointer;
}

.scene-delete:hover {
  color: #e5e5e5;
}

.scene-save {
  display: inline-flex;
  gap: 4px;
}

.scene-name {
  width: 130px;
  padding: 4px 8px;
  font: inherit;
  color: #e5e5e5;
  background: #111;
  border: 1px solid #333;
}

.scene-save-btn {
  padding: 4px 10px;
  font: inherit;
  color: #0a0a0a;
  background: #2aab8a;
  border: none;
  border-radius: 3px;
  cursor: pointer;
}

.scene-save-btn:disabled,
.scene-name:disabled {
  opacity: 0.5;
  cursor: default;
}

.scene-morph {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.scene-morph select {
  max-width: 120px;
  padding: 3px 4px;
  font: inherit;
  color: #e5e5e5;
  background: #111;
  border: 1px solid #333;
}

.scene-morph input[type='range'] {
  width: 140px;
  accent-color: #2aab8a;
}

.scenes-message {
  color: #8a8a8a;
}

.scene-btn:focus-visible,
.scene-delete:focus-visible,
.scene-save-btn:focus-visible,
.scene-name:focus-visible,
.scene-rename:focus-visible,
.scene-morph select:focus-visible,
.scene-morph input:focus-visible {
  outline: 2px solid #2aab8a;
  outline-offset: 1px;
}
</style>
