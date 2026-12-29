<script setup lang="ts">
/** An Envelope's tile: its curve, dragged by its points. */
import { computed } from 'vue'
import EnvelopeEditor from '@/components/controls/EnvelopeEditor.vue'
import { tileNumber, type PanelTileProps } from '@/components/controlPanel/panelTile'

const props = defineProps<PanelTileProps>()

/** The row of values under the curve. */
const VALUES = 22

const envelope = computed(() => ({
  attack: tileNumber(props, 'attack'),
  decay: tileNumber(props, 'decay'),
  sustain: tileNumber(props, 'sustain'),
  release: tileNumber(props, 'release'),
}))
</script>

<template>
  <EnvelopeEditor
    :model-value="envelope"
    :accent-color="accent"
    :width="width"
    :height="Math.max(24, height - VALUES)"
    @update:model-value="({ attack, decay, sustain, release }) => set({ attack, decay, sustain, release })"
  />
</template>
