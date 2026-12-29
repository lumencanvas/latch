<script setup lang="ts">
/** An on/off switch with its label. */
defineProps<{ on: boolean; disabled?: boolean; small?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <label
    class="model-switch"
    :class="{ small }"
  >
    <input
      type="checkbox"
      :checked="on"
      :disabled="disabled"
      @change="emit('toggle')"
    >
    <span class="track" />
    <slot />
  </label>
</template>

<style scoped>
.model-switch {
  --track: 36px;
  --thumb: 16px;
  --on: #A855F7;

  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
  cursor: pointer;
}

.model-switch.small {
  --track: 28px;
  --thumb: 12px;
  --on: #22C55E;

  font-size: 11px;
  color: var(--color-neutral-500);
}

.model-switch.small:has(input:checked) {
  color: var(--on);
}

/* Hidden to the eye, but still focusable and in the tab order: display:none would leave the switch
   without a keyboard (WCAG 2.1.1). It stays right before .track for the selectors below. */
.model-switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  margin: 0;
}

.track {
  position: relative;
  flex-shrink: 0;
  width: var(--track);
  height: calc(var(--thumb) + 4px);
  background: var(--color-neutral-300);
  border-radius: var(--thumb);
  transition: background var(--transition-fast);
}

.track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: var(--thumb);
  height: var(--thumb);
  background: white;
  border-radius: 50%;
  transition: transform var(--transition-fast);
}

.model-switch input:focus-visible + .track {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.model-switch input:checked + .track {
  background: var(--on);
}

.model-switch input:checked + .track::after {
  transform: translateX(calc(var(--track) - var(--thumb) - 4px));
}
</style>
