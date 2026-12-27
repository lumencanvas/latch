<script setup lang="ts">
/** A Parametric EQ's tile: its response curve, dragged by its three bands. */
import { computed } from 'vue'
import EQEditor from '@/components/controls/EQEditor.vue'
import { tileNumber, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()

/** The legend under the curve. */
const LEGEND = 16

const eq = computed(() => ({
  bands: [1, 2, 3].map((n) => ({
    frequency: tileNumber(props, `freq${n}`),
    gain: tileNumber(props, `gain${n}`),
    q: tileNumber(props, `q${n}`),
  })),
}))

function write(bands: ReadonlyArray<{ frequency: number; gain: number; q: number }>) {
  props.set(Object.fromEntries(bands.flatMap((b, i) => [[`freq${i + 1}`, b.frequency], [`gain${i + 1}`, b.gain], [`q${i + 1}`, b.q]])))
}
</script>

<template>
  <EQEditor
    :model-value="eq"
    :accent-color="accent"
    :width="width"
    :height="Math.max(24, height - LEGEND)"
    @update:model-value="write($event.bands)"
  />
</template>
