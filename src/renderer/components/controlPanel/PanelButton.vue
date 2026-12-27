<script setup lang="ts">
/**
 * A button of the Control Panel's: an icon and its name. On a phone the icon is enough, so the bar is one
 * short row; one that's pressed in keeps its name, which says how to end it.
 */
import { ref, type Component } from 'vue'

withDefaults(defineProps<{
  label: string
  icon?: Component
  tone?: 'plain' | 'blue' | 'green'
  /** For a button that stays pressed in: whether it is. */
  pressed?: boolean
}>(), { icon: undefined, tone: 'plain', pressed: undefined })

const el = ref<HTMLButtonElement | null>(null)
defineExpose({ focus: () => el.value?.focus() })
</script>

<template>
  <button
    ref="el"
    type="button"
    class="panel-btn"
    :class="[tone, { pressed, 'has-icon': icon }]"
    :aria-pressed="pressed"
  >
    <component
      :is="icon"
      v-if="icon"
      :size="16"
    />
    <span class="btn-text">{{ label }}</span>
    <slot />
  </button>
</template>

<style scoped>
.panel-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  white-space: nowrap;
  border: 1px solid #333;
  background: #1a1a1a;
  color: #888;
  cursor: pointer;
  transition: all 0.15s;
}

.panel-btn:hover {
  background: #222;
  color: #aaa;
  border-color: #444;
}

.panel-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.panel-btn.green,
.panel-btn.green:hover {
  border-color: #22c55e;
  color: #22c55e;
}

.panel-btn.green:hover {
  background: rgba(34, 197, 94, 0.1);
}

.panel-btn.blue,
.panel-btn.blue:hover {
  border-color: #3b82f6;
  color: #93c5fd;
}

.panel-btn.blue:hover,
.panel-btn.blue[aria-expanded='true'] {
  background: rgba(59, 130, 246, 0.15);
}

.panel-btn.pressed,
.panel-btn.pressed:hover {
  background: #3b82f6;
  border-color: #3b82f6;
  color: #fff;
}

@media (max-width: 768px) {
  .panel-btn {
    padding: 6px 8px;
    font-size: 10px;
  }
}

/* The name stays for a screen reader. */
@media (max-width: 520px) {
  .panel-btn.has-icon:not(.pressed) .btn-text {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
