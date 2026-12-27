<script setup lang="ts">
/** A Visual Gamepad's tile: a pad to play, showing what comes out of the node (a real pad's presses too). */
import { computed } from 'vue'
import GamepadDisplay from '@/components/controls/GamepadDisplay.vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'
import { emptyControllerState, type ControllerState } from '@/services/input/controllerState'
import { useRuntimeStore } from '@/stores/runtime'

const props = defineProps<PanelTileProps>()
const runtime = useRuntimeStore()

const pressed = computed(() => (props.node.data?.interactive as ControllerState | undefined) ?? emptyControllerState())
const shown = computed(() => (runtime.nodeMetrics.get(props.node.id)?.outputValues?.state as ControllerState | undefined) ?? pressed.value)
</script>

<template>
  <GamepadDisplay
    :display-state="shown"
    :interactive-state="pressed"
    @update:interactive-state="set({ interactive: $event })"
  />
</template>
