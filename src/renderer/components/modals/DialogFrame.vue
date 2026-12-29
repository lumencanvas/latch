<script setup lang="ts">
/**
 * A dialog's frame: the page dimmed behind it, its title bar (more buttons in its `tools` slot), its
 * buttons (the `actions` slot), and its keyboard (the focus goes in, stays in and comes back; Escape
 * closes). Attributes go to the dialog itself.
 */
import { ref, useId, type Component } from 'vue'
import { X } from '@lucide/vue'
import { useDialogA11y } from '@/composables/useDialogA11y'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  open: boolean
  title: string
  icon: Component
  /** At most this wide, in pixels. */
  width?: number
  role?: 'dialog' | 'alertdialog'
  /** Show a × in the title bar, named this for a screen reader. */
  closeLabel?: string
  /** A click outside leaves it open: for what needs an answer. */
  persistent?: boolean
  /** Small text, for a question of a few lines. */
  small?: boolean
  /** The content does its own padding and scrolling. */
  bare?: boolean
  /** Over other dialogs: 1 for a question one of them brings up, 2 for a device chooser. */
  layer?: 0 | 1 | 2
}>(), { width: 520, role: 'dialog', closeLabel: undefined, layer: 0 })
const emit = defineEmits<{ close: [] }>()

const titleId = useId()
const dialog = ref<HTMLElement | null>(null)
const { onKeydown, focusFirst } = useDialogA11y({ isOpen: () => props.open, container: dialog, onClose: () => emit('close') })
defineExpose({ focusFirst })
</script>

<template>
  <Teleport to="body">
    <Transition name="dialog">
      <div
        v-if="open"
        class="dialog-overlay"
        :style="{ zIndex: 9999 + layer }"
        @click.self="persistent || emit('close')"
        @keydown="onKeydown"
      >
        <div
          ref="dialog"
          class="dialog"
          :style="{ maxWidth: `${width}px` }"
          :role="role"
          aria-modal="true"
          :aria-labelledby="titleId"
          v-bind="$attrs"
        >
          <header class="dialog-header">
            <component
              :is="icon"
              :size="18"
              aria-hidden="true"
            />
            <h2
              :id="titleId"
              class="dialog-title"
            >
              {{ title }}
            </h2>
            <div class="dialog-tools">
              <slot name="tools" />
              <button
                v-if="closeLabel"
                type="button"
                class="dialog-close"
                :aria-label="closeLabel"
                @click="emit('close')"
              >
                <X :size="16" />
              </button>
            </div>
          </header>
          <div
            class="dialog-body"
            :class="{ small, bare }"
          >
            <slot />
          </div>
          <footer
            v-if="$slots.actions"
            class="dialog-actions"
          >
            <slot name="actions" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dialog-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: rgba(0, 0, 0, 0.5);
  -webkit-app-region: no-drag; /* it lies over the header, which drags the window on the desktop */
}

.dialog {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 100%;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 6px 6px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
}

.dialog-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-bottom: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-50);
}

.dialog-title {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.dialog-tools {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-left: auto;
}

.dialog-close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  background: none;
  border: 1px solid var(--color-neutral-300);
  color: var(--color-neutral-600);
  cursor: pointer;
}

.dialog-close:hover {
  background: var(--color-neutral-200);
  color: var(--color-neutral-800);
}

.dialog-close:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}

.dialog-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-4);
}

.dialog-body.small {
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.dialog-body.bare {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 0;
}

.dialog-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 2px solid var(--color-neutral-800);
}

.dialog-enter-active,
.dialog-leave-active {
  transition: opacity 0.15s ease;
}

.dialog-enter-active .dialog,
.dialog-leave-active .dialog {
  transition: transform 0.15s ease;
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}

.dialog-enter-from .dialog,
.dialog-leave-to .dialog {
  transform: translateY(20px);
}
</style>
