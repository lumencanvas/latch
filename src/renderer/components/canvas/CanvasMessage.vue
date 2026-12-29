<script setup lang="ts">
/** A short message over the canvas: why a wire can't go there, or a subflow can't be made. */
defineProps<{ message: string | null }>()
</script>

<template>
  <Transition name="toast">
    <div
      v-if="message"
      class="connection-error"
      role="alert"
    >
      {{ message }}
    </div>
  </Transition>
</template>

<style scoped>
.connection-error {
  position: absolute;
  bottom: var(--space-6);
  left: 50%;
  transform: translateX(-50%);
  background: var(--color-error);
  color: var(--color-neutral-0);
  padding: var(--space-2) var(--space-4);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  box-shadow: var(--shadow-offset);
  z-index: 100;
}

.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(10px);
}
</style>
