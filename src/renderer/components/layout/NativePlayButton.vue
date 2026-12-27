<script setup lang="ts">
import { computed } from 'vue'
import { MonitorPlay, MonitorX } from '@lucide/vue'
import { useNativePlayer } from '@/composables/useNativePlayer'

/** Play natively (desktop only): plays the open flow in its own window, without the editor. */
const props = defineProps<{ canPlay: boolean; stopEditor: () => unknown }>()

const { available, playing, fps, play, stop } = useNativePlayer(() => props.stopEditor())
const label = computed(() => (playing.value ? 'Stop playing natively' : 'Play natively'))
const title = computed(() => {
  if (!playing.value) return props.canPlay ? 'Play natively: in its own window, without the editor' : 'Add nodes to run'
  return fps.value === null ? `${label.value} (starting)` : `${label.value} (${Math.round(fps.value)} fps)`
})
</script>

<template>
  <button
    v-if="available"
    class="btn btn-icon"
    :class="playing ? 'btn-primary' : 'btn-secondary'"
    :disabled="!playing && !canPlay"
    :title="title"
    :aria-label="label"
    :aria-pressed="playing"
    @click="playing ? stop() : play()"
  >
    <MonitorX v-if="playing" />
    <MonitorPlay v-else />
  </button>
</template>
