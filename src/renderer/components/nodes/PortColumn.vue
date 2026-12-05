<script setup lang="ts">
/**
 * One side's ports of a node with its own face (the MediaPipe nodes): every input or output its
 * definition declares, so a port added to the node can be wired at once. Hand-drawn handles here
 * fell behind their definitions: Face's yaw, pitch and roll, Pose's joints and the Audio
 * Classifier's scores could not be wired by hand.
 */
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useNodesStore, dataTypeMeta } from '@/stores/nodes'

const props = defineProps<{ nodeType: string; side: 'left' | 'right' }>()

const ports = computed(() => {
  const def = useNodesStore().getDefinition(props.nodeType)
  return (props.side === 'left' ? def?.inputs : def?.outputs) ?? []
})
const color = (type: string) => dataTypeMeta[type as keyof typeof dataTypeMeta]?.color ?? 'var(--color-neutral-400)'
</script>

<template>
  <div
    class="handles-column"
    :class="side === 'left' ? 'handles-left' : 'handles-right'"
  >
    <div
      v-for="port in ports"
      :key="port.id"
      class="handle-slot"
    >
      <Handle
        :id="port.id"
        :type="side === 'left' ? 'target' : 'source'"
        :position="side === 'left' ? Position.Left : Position.Right"
        :style="{ background: color(port.type) }"
        :title="port.description ?? port.label"
        class="port-handle"
      />
      <span
        class="port-label"
        :class="side === 'left' ? 'port-label-left' : 'port-label-right'"
      >{{ port.label }}</span>
    </div>
  </div>
</template>

<style scoped>
/* Handle columns - positioned at node edges */
.handles-column {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 2px;
  z-index: 10;
  padding-top: 50px;
}

.handles-left {
  left: 0;
}

.handles-right {
  right: 0;
}

.handle-slot {
  position: relative;
  height: 20px;
  display: flex;
  align-items: center;
}

.port-label {
  position: absolute;
  font-size: 9px;
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-500);
  text-transform: uppercase;
  white-space: nowrap;
  top: 50%;
  transform: translateY(-50%);
}

/* Left side labels extend outside (to the left) */
.port-label-left {
  right: 12px;
}

/* Right side labels extend outside (to the right) */
.port-label-right {
  left: 12px;
}

:deep(.port-handle) {
  width: var(--node-port-size, 10px) !important;
  height: var(--node-port-size, 10px) !important;
  border: 2px solid var(--color-neutral-900) !important;
  border-radius: 50% !important;
  position: absolute !important;
}

:deep(.port-handle:hover) {
  box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.1);
}

:deep(.vue-flow__handle-left) {
  left: calc(var(--node-port-size, 10px) / -2) !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
}

:deep(.vue-flow__handle-right) {
  right: calc(var(--node-port-size, 10px) / -2) !important;
  top: 50% !important;
  transform: translateY(-50%) !important;
}
</style>
