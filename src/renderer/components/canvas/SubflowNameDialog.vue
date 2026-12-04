<script setup lang="ts">
/**
 * Name a new subflow: a styled, focus-trapped prompt (replaces window.prompt). Enter or Create
 * confirms, Escape, Cancel or a click outside cancels; a blank name can't be confirmed. Out of
 * EditorView (refactor 3.4); useSubflowActions holds the name and does the work.
 */
import { ref, watch, nextTick } from 'vue'
import { useDialogA11y } from '@/composables/useDialogA11y'

const props = defineProps<{
  open: boolean
  /** Bumped on every request to name a subflow, so asking again while open refocuses the name. */
  request?: number
}>()
const name = defineModel<string>('name', { required: true })
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const input = ref<HTMLInputElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
const { onKeydown } = useDialogA11y({
  isOpen: () => props.open,
  container: dialog,
  onClose: () => emit('cancel'),
})

// Opened, or asked again while open (Ctrl+G once more): the name is ready to type over.
watch([() => props.open, () => props.request], ([open]) => {
  if (!open) return
  nextTick(() => {
    input.value?.focus()
    input.value?.select()
  })
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-overlay"
      @click.self="emit('cancel')"
      @keydown="onKeydown"
    >
      <div
        ref="dialog"
        class="subflow-name-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="subflow-name-title"
      >
        <h3 id="subflow-name-title">
          Name the subflow
        </h3>
        <input
          ref="input"
          v-model="name"
          type="text"
          class="subflow-name-input"
          placeholder="Subflow name"
          aria-label="Subflow name"
          @keydown.enter.prevent="emit('confirm')"
        >
        <div class="modal-actions">
          <button
            class="btn btn-secondary"
            @click="emit('cancel')"
          >
            Cancel
          </button>
          <button
            class="btn btn-primary"
            :disabled="!name.trim()"
            @click="emit('confirm')"
          >
            Create
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* Subflow-name modal (mirrors the FlowTabs rename modal for a consistent styled prompt). */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1001;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
}
.subflow-name-modal {
  width: 320px;
  padding: var(--space-4);
  background: var(--color-neutral-800);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-md);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  font-family: var(--font-mono);
}
.subflow-name-modal h3 {
  margin: 0 0 var(--space-3) 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-100);
}
.subflow-name-input {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-100);
  background: var(--color-neutral-900);
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-4);
}
.subflow-name-input:focus {
  outline: none;
  border-color: var(--color-primary-500);
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
.modal-actions .btn {
  padding: var(--space-2) var(--space-4);
  font-size: var(--font-size-sm);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all 0.15s ease;
}
.modal-actions .btn-secondary {
  background: var(--color-neutral-700);
  border: 1px solid var(--color-neutral-600);
  color: var(--color-neutral-200);
}
.modal-actions .btn-secondary:hover {
  background: var(--color-neutral-600);
}
.modal-actions .btn-primary {
  background: var(--color-primary-500);
  border: 1px solid var(--color-primary-500);
  color: white;
}
.modal-actions .btn-primary:hover:not(:disabled) {
  background: var(--color-primary-600);
}
.modal-actions .btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
