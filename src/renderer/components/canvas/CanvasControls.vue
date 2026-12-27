<script setup lang="ts">
/** The buttons in the canvas's corner: zoom, fit the flow in view, show values, and tidy up. */
import { computed } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { ControlButton, Controls } from '@vue-flow/controls'
import { Eye, Maximize, Minus, Network, Plus } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'

const emit = defineEmits<{ fit: []; tidy: [] }>()

const ui = useUIStore()
const { viewport, minZoom, maxZoom, zoomIn, zoomOut } = useVueFlow()
const closest = computed(() => viewport.value.zoom >= maxZoom.value)
const farthest = computed(() => viewport.value.zoom <= minZoom.value)
</script>

<template>
  <!-- Its own three buttons have no names, for a screen reader or a pointer. -->
  <Controls
    position="bottom-right"
    :show-zoom="false"
    :show-fit-view="false"
    :show-interactive="false"
  >
    <ControlButton
      title="Zoom in"
      aria-label="Zoom in"
      :disabled="closest"
      @click="zoomIn()"
    >
      <Plus />
    </ControlButton>
    <ControlButton
      title="Zoom out"
      aria-label="Zoom out"
      :disabled="farthest"
      @click="zoomOut()"
    >
      <Minus />
    </ControlButton>
    <ControlButton
      title="Fit the flow in view"
      aria-label="Fit the flow in view"
      @click="emit('fit')"
    >
      <Maximize />
    </ControlButton>
    <ControlButton
      class="port-values-toggle"
      :class="{ 'is-active': ui.showPortValues }"
      title="Show live port values"
      aria-label="Show live port values on output ports"
      :aria-pressed="ui.showPortValues"
      @click="ui.togglePortValues()"
    >
      <Eye />
    </ControlButton>
    <ControlButton
      title="Tidy graph (Shift+Alt+L)"
      aria-label="Tidy graph: auto-arrange the selection, or the whole flow"
      @click="emit('tidy')"
    >
      <Network />
    </ControlButton>
  </Controls>
</template>

<style scoped>
.vue-flow__controls {
  box-shadow: var(--shadow-subtle);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-none);
}

.vue-flow__controls-button {
  background: var(--color-neutral-0);
  border: none;
  border-bottom: 1px solid var(--color-neutral-200);
}

.vue-flow__controls-button:hover {
  background: var(--color-neutral-100);
}

/* Lines, where Vue Flow's own icons are filled shapes. */
.vue-flow__controls-button svg {
  fill: none;
}

.vue-flow__controls-button.is-active {
  background: var(--color-primary-500);
  color: var(--color-neutral-0);
}
</style>
