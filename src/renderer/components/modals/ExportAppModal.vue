<script setup lang="ts">
import { ref } from 'vue'
import { AppWindow as AppIcon } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import { exportApp, type AppWindow } from '@/composables/useExportApp'

/** Export App, open while it has a flow: how its window shows, then where it goes (the system's own dialog). */
const props = defineProps<{ flow: { id: string; name: string } | null }>()
const emit = defineEmits<{ close: [] }>()

const WINDOWS: { id: AppWindow; label: string; what: string }[] = [
  { id: 'window', label: 'In a window', what: 'F or a double click fills the screen.' },
  { id: 'fullscreen', label: 'Full screen', what: 'Escape leaves full screen.' },
  { id: 'kiosk', label: 'Kiosk', what: 'Full screen, and visitors can’t close it. Hold Ctrl+Shift+Q (⌘⇧Q on a Mac) for two seconds to leave.' },
]
const shown = ref<AppWindow>('window')
const busy = ref(false)

const close = () => { if (!busy.value) emit('close') }

async function start() {
  if (!props.flow) return
  busy.value = true
  try {
    if (await exportApp(props.flow.id, shown.value)) emit('close')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <DialogFrame
    :open="flow !== null"
    title="Export App"
    :icon="AppIcon"
    :width="460"
    aria-describedby="export-app-desc"
    small
    @close="close"
  >
    <p id="export-app-desc">
      Makes “{{ flow?.name }}” an app of its own, for computers like this one. It plays the flow’s
      Main Output with nothing else installed, and takes along the files, custom nodes and
      connections the flow uses.
    </p>
    <fieldset class="windows">
      <legend>Show it</legend>
      <label
        v-for="w in WINDOWS"
        :key="w.id"
      >
        <input
          v-model="shown"
          type="radio"
          name="export-app-window"
          :value="w.id"
        >
        <span>
          {{ w.label }}
          <span class="what">{{ w.what }}</span>
        </span>
      </label>
    </fieldset>
    <p class="what">
      AI models aren’t in it: it downloads the ones it uses the first time it needs them.
    </p>
    <template #actions>
      <button
        class="btn btn-ghost"
        :disabled="busy"
        @click="close"
      >
        Cancel
      </button>
      <button
        class="btn btn-primary"
        data-autofocus
        :disabled="busy"
        @click="start"
      >
        {{ busy ? 'Exporting…' : 'Choose where…' }}
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
p {
  margin: 0;
}

.windows {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: var(--space-3) 0;
  padding: var(--space-3);
  border: 1px solid var(--color-neutral-300);
}

.windows legend {
  padding: 0 var(--space-1);
  font-weight: var(--font-weight-bold);
}

.windows label {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  cursor: pointer;
}

.windows input {
  flex: none;
  margin: 2px 0 0 0;
}

.what {
  color: var(--color-neutral-600);
}

.windows .what {
  display: block;
}
</style>
