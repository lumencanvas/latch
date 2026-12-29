<script setup lang="ts">
/**
 * A port's dot on its node's edge, that wires are drawn from and to: in its type's colour, told by
 * more than the colour (WCAG 1.4.1), named for a screen reader, and glowing at either end of a wire
 * being made with the keyboard. For a node with a face of its own that puts its ports in its own
 * places; the others use NodePorts. The nearest positioned element is what it sits on the edge of.
 *
 * A face sets `--port-border` (the ring round the dot) where it is dark, and `--port-inset` where the
 * element is that far inside the node.
 */
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useUIStore } from '@/stores/ui'
import { portHandleStyle, portLineClass, portSemanticLabel } from '@/utils/portMeta'

const props = defineProps<{ nodeId: string; port: { id: string; type: string; label: string }; side: 'input' | 'output' }>()

const ui = useUIStore()
const type = computed(() => (props.side === 'input' ? 'target' : 'source'))
/** The wire being made starts here, or would end here. */
const wiring = computed(() => {
  const wire = ui.wireDraft
  if (!wire) return false
  return props.side === 'input'
    ? wire.targetId === props.nodeId && wire.targetHandle === props.port.id
    : wire.sourceId === props.nodeId && wire.sourceHandle === props.port.id
})
</script>

<template>
  <Handle
    :id="port.id"
    :type="type"
    :position="side === 'input' ? Position.Left : Position.Right"
    :style="portHandleStyle(port.type)"
    class="port-handle"
    :class="[portLineClass(port.type), { [`wire-${type}-handle`]: wiring }]"
    :aria-label="`${port.label} ${side} (${portSemanticLabel(port.id, port.type)})`"
  />
</template>

<style scoped>
/* Over Vue Flow's own handle styles, whichever loads last. */
.port-handle {
  position: absolute !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
  width: var(--node-port-size, 10px) !important;
  height: var(--node-port-size, 10px) !important;
  border: 2px solid var(--port-border, var(--color-neutral-0)) !important;
  border-radius: 50% !important;
}

.port-handle.vue-flow__handle-left {
  left: calc(var(--node-port-size, 10px) / -2 - var(--port-inset, 0px)) !important;
}

.port-handle.vue-flow__handle-right {
  right: calc(var(--node-port-size, 10px) / -2 - var(--port-inset, 0px)) !important;
}

.port-handle:hover {
  box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.1);
}

/* Dotted and dashed types are a ring in the type's colour, not a filled dot. */
.port-handle.port-line-dotted,
.port-handle.port-line-dashed {
  background: var(--port-border, var(--color-neutral-0)) !important;
  border-color: var(--port-color, var(--color-neutral-400)) !important;
}

.port-handle.port-line-dotted {
  border-style: dotted !important;
}

.port-handle.port-line-dashed {
  border-style: dashed !important;
}

.port-handle.wire-source-handle,
.port-handle.wire-target-handle {
  border-color: var(--color-primary-400) !important;
  box-shadow: 0 0 0 3px var(--color-primary-400), 0 0 10px 3px var(--color-primary-400) !important;
  z-index: 20 !important;
}
</style>
