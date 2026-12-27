<script setup lang="ts">
import { computed } from 'vue'
import type { NodeProps } from '@vue-flow/core'
import { Gamepad2 } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { emptyControllerState, type ControllerState } from '@/services/input/controllerState'
import GamepadDisplay from '@/components/controls/GamepadDisplay.vue'
import NodePorts from '@/components/nodes/NodePorts.vue'

const props = defineProps<NodeProps>()
const flowsStore = useFlowsStore()
const runtimeStore = useRuntimeStore()

// What to light up: the node's merged output state (input + interactive).
const displayState = computed<ControllerState>(() => {
  const metrics = runtimeStore.nodeMetrics.get(props.id)
  const state = metrics?.outputValues?.state as ControllerState | undefined
  return state ?? interactiveState.value
})

// The interactive (touch/click) state lives in node.data.interactive; the executor
// reads it from controls and merges it with the wired input.
const interactiveState = computed<ControllerState>({
  get: () => (props.data?.interactive as ControllerState) ?? emptyControllerState(),
  set: (value) => flowsStore.updateNodeData(props.id, { interactive: value }),
})

</script>

<template>
  <div
    class="gamepad-visual-node"
    :class="{ selected: props.selected }"
  >
    <NodePorts
      :node-id="props.id"
      node-type="gamepad-visual"
      :selected="props.selected"
      layout="centered"
    />

    <div class="node-content">
      <div class="node-header">
        <Gamepad2
          :size="14"
          class="header-icon"
        />
        <span class="node-title">Visual Gamepad</span>
      </div>
      <div class="node-body nodrag">
        <GamepadDisplay
          v-model:interactive-state="interactiveState"
          :display-state="displayState"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.gamepad-visual-node {
  position: relative;
  width: 220px;
  font-family: var(--font-mono);
}
.node-content {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-default);
  box-shadow: 3px 3px 0 0 var(--color-neutral-300);
  transition: box-shadow var(--transition-fast), border-color var(--transition-fast);
  overflow: hidden;
}
.gamepad-visual-node.selected .node-content {
  border-color: var(--color-primary-400);
  box-shadow: 4px 4px 0 0 var(--color-primary-200);
}
.gamepad-visual-node:hover .node-content {
  box-shadow: 4px 4px 0 0 var(--color-neutral-400);
}
.node-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-200);
  border-left: 3px solid var(--color-primary-400);
}
.header-icon { color: var(--color-neutral-500); }
.node-title {
  flex: 1;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-800);
}
.node-body {
  padding: var(--space-3);
}
</style>
