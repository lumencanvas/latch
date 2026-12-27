<script setup lang="ts">
import { ref } from 'vue'
import { AppWindow as AppIcon } from '@lucide/vue'
import { useDialogA11y } from '@/composables/useDialogA11y'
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

const dialogRef = ref<HTMLElement | null>(null)
const close = () => { if (!busy.value) emit('close') }
const { onKeydown } = useDialogA11y({ isOpen: () => props.flow !== null, container: dialogRef, onClose: close })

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
  <Teleport to="body">
    <div
      v-if="flow"
      class="modal-overlay"
      @click.self="close"
      @keydown="onKeydown"
    >
      <div
        ref="dialogRef"
        class="modal-container"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-app-title"
        aria-describedby="export-app-desc"
      >
        <div class="modal-header">
          <AppIcon :size="18" />
          <h2
            id="export-app-title"
            class="modal-title"
          >
            Export App
          </h2>
        </div>
        <div class="modal-body">
          <p id="export-app-desc">
            Makes “{{ flow.name }}” an app of its own, for computers like this one. It plays the flow’s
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
        </div>
        <div class="modal-actions">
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
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: rgba(0, 0, 0, 0.5);
  /* Under the secrets prompt, which it opens. */
  z-index: 9999;
}

.modal-container {
  width: 100%;
  max-width: 460px;
  max-height: calc(100vh - 2 * var(--space-4));
  display: flex;
  flex-direction: column;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 6px 6px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
}

.modal-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-bottom: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-50);
}

.modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.modal-body {
  overflow-y: auto;
  padding: var(--space-4);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.modal-body p {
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

.modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 2px solid var(--color-neutral-800);
}
</style>
