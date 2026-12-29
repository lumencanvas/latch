<script setup lang="ts">
/**
 * Asked over a code editor that's closing with changes. It goes inside the editor's dialog, so that
 * dialog keeps the focus; Escape there is the host's to take as "Keep editing".
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{
  /** Why it can't be saved as it is. */
  error?: string | null
}>()
defineEmits<{ save: []; discard: []; stay: [] }>()

const root = ref<HTMLElement | null>(null)
const stayButton = ref<HTMLButtonElement | null>(null)
let before: HTMLElement | null = null
onMounted(() => {
  before = document.activeElement as HTMLElement | null
  stayButton.value?.focus()
})
// Back to the code, unless the editor closed and the focus has already gone to what opened it.
onBeforeUnmount(() => {
  if (root.value?.contains(document.activeElement)) before?.focus()
})
</script>

<template>
  <div
    ref="root"
    class="unsaved"
    @click.self="$emit('stay')"
  >
    <div
      class="unsaved-box"
      role="alertdialog"
      aria-labelledby="unsaved-code-title"
      aria-describedby="unsaved-code-text"
    >
      <h3 id="unsaved-code-title">
        Save your changes?
      </h3>
      <p id="unsaved-code-text">
        {{ error ? "This code has an error, so it can't be saved as it is." : 'Closing without saving loses them.' }}
      </p>
      <div class="unsaved-actions">
        <button
          type="button"
          class="btn btn-ghost"
          @click="$emit('discard')"
        >
          Discard
        </button>
        <button
          ref="stayButton"
          type="button"
          class="btn btn-secondary"
          @click="$emit('stay')"
        >
          Keep editing
        </button>
        <button
          type="button"
          class="btn btn-primary"
          :disabled="!!error"
          @click="$emit('save')"
        >
          Save
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.unsaved {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}

.unsaved-box {
  width: min(400px, 90%);
  padding: var(--space-4);
  background: var(--color-neutral-0);
  color: var(--color-neutral-900);
}

.unsaved-box h3 {
  margin: 0 0 var(--space-2);
}

.unsaved-box p {
  margin: 0 0 var(--space-4);
}

.unsaved-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
