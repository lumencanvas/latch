<script setup lang="ts">
/**
 * One side's ports of a node with its own face (the MediaPipe nodes): every input or output its
 * definition declares, so a port added to the node can be wired at once. Hand-drawn handles here
 * fell behind their definitions: Face's yaw, pitch and roll, Pose's joints and the Audio
 * Classifier's scores could not be wired by hand.
 */
import { computed } from 'vue'
import { useNodesStore } from '@/stores/nodes'
import PortHandle from './PortHandle.vue'

const props = defineProps<{ nodeId: string; nodeType: string; side: 'left' | 'right' }>()

const ports = computed(() => {
  const def = useNodesStore().getDefinition(props.nodeType)
  return (props.side === 'left' ? def?.inputs : def?.outputs) ?? []
})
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
      <PortHandle
        :node-id="nodeId"
        :port="port"
        :side="side === 'left' ? 'input' : 'output'"
        :title="port.description ?? port.label"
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
  --port-border: var(--color-neutral-900);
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
</style>
