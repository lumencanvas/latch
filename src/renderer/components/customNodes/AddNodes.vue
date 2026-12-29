<script setup lang="ts">
/**
 * Where custom nodes are brought in, in the browser app: a folder, a zip or the two files, picked or
 * dropped. Or, where the browser can, a folder to be read again as it's saved.
 */
import { ref } from 'vue'
import { FileUp, FolderSync, FolderUp } from '@lucide/vue'
import { canLink } from '@/services/customNodes/linkedFolders'
import type { PickedFile } from '@/services/customNodes/packages'
import { fromDrop, fromInput } from '@/utils/pickedFiles'

const emit = defineEmits<{ picked: [files: PickedFile[]]; link: [] }>()

const folder = ref<HTMLInputElement | null>(null)
const files = ref<HTMLInputElement | null>(null)
const over = ref(false)

function take(e: Event): void {
  const input = e.target as HTMLInputElement
  if (input.files?.length) emit('picked', fromInput(input.files))
  input.value = '' // the same one again, once it's been changed
}
async function drop(e: DragEvent): Promise<void> {
  over.value = false
  if (e.dataTransfer) emit('picked', await fromDrop(e.dataTransfer))
}
</script>

<template>
  <div
    class="add"
    :class="{ over }"
    @dragover.prevent="over = true"
    @dragleave="over = false"
    @drop.prevent="drop"
  >
    <p>Drop a node's folder or a .zip here, or</p>
    <div class="buttons">
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        @click="folder?.click()"
      >
        <FolderUp :size="14" /> Choose a folder
      </button>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        @click="files?.click()"
      >
        <FileUp :size="14" /> Choose files
      </button>
      <button
        v-if="canLink()"
        type="button"
        class="btn btn-secondary btn-sm"
        aria-describedby="link-folder-note"
        @click="emit('link')"
      >
        <FolderSync :size="14" /> Link a folder
      </button>
    </div>
    <p
      v-if="canLink()"
      id="link-folder-note"
      class="note"
    >
      Writing one? Link its folder, and LATCH reads it again whenever you save.
    </p>
    <input
      ref="folder"
      type="file"
      webkitdirectory
      hidden
      aria-label="A custom node's folder"
      @change="take"
    >
    <input
      ref="files"
      type="file"
      multiple
      accept=".zip,.json,.js,.ts,.wasm"
      hidden
      aria-label="A custom node's files"
      @change="take"
    >
  </div>
</template>

<style scoped>
.add {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px dashed var(--color-neutral-300);
  text-align: center;
}

.add.over {
  border-color: var(--color-primary-500);
  background: var(--color-primary-50);
}

.add p {
  margin: 0;
}

.add .note {
  color: var(--color-neutral-500);
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2);
}
</style>
