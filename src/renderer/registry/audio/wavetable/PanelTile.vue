<script setup lang="ts">
/** A Wavetable's tile: its waveform, drawn by hand or taken from a preset. */
import { computed } from 'vue'
import WaveformEditor from '@/components/controls/WaveformEditor.vue'
import { tileValue, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()

/** The row of presets under the waveform. */
const PRESETS = 28

const wave = computed(() => {
  const drawn = props.node.data?.waveform as number[] | undefined
  return {
    samples: drawn?.length ? drawn : ((props.definition?.controls.find((c) => c.id === 'waveform')?.default as number[] | undefined) ?? []),
    preset: tileValue(props, 'preset') as 'sine' | 'square' | 'sawtooth' | 'triangle' | 'custom',
  }
})
</script>

<template>
  <WaveformEditor
    :model-value="wave"
    :accent-color="accent"
    :width="width"
    :height="Math.max(24, height - PRESETS)"
    @update:model-value="({ samples, preset }) => set({ waveform: samples, preset })"
  />
</template>
