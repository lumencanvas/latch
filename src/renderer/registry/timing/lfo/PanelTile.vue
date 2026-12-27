<script setup lang="ts">
/** An LFO's tile: its rate and its depth, across the ranges that are playable by hand. */
import RotaryKnob from '@/components/controls/RotaryKnob.vue'
import { tileNumber, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()
</script>

<template>
  <div class="lfo-controls">
    <RotaryKnob
      :data-bind-node="node.id"
      data-bind-control="frequency"
      :model-value="tileNumber(props, 'frequency')"
      :min="0.01"
      :max="10"
      :step="0.01"
      label="FREQ"
      :accent-color="accent"
      size="small"
      :value-format="(v: number) => v.toFixed(1) + 'Hz'"
      @update:model-value="set({ frequency: $event })"
    />
    <RotaryKnob
      :data-bind-node="node.id"
      data-bind-control="amplitude"
      :model-value="tileNumber(props, 'amplitude')"
      :min="0"
      :max="2"
      :step="0.01"
      label="AMP"
      :accent-color="accent"
      size="small"
      @update:model-value="set({ amplitude: $event })"
    />
  </div>
</template>

<style scoped>
.lfo-controls {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
  justify-content: center;
}
</style>
