<script setup lang="ts">
/** A Knob's tile. Its value is 0–1, which the node maps to its Min and Max: turned as on the node, read as what comes out. */
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import { tileNumber, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()

function output(v: number): string {
  const min = tileNumber(props, 'min')
  return (min + v * (tileNumber(props, 'max') - min)).toFixed(2)
}
</script>

<template>
  <RotaryKnob
    :data-bind-node="node.id"
    data-bind-control="value"
    :model-value="tileNumber(props, 'value')"
    :min="0"
    :max="1"
    :step="0.01"
    :value-format="output"
    :accent-color="accent"
    size="large"
    @update:model-value="set({ value: $event })"
  />
</template>
