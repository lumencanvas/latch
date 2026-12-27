<script setup lang="ts">
/**
 * What a tile's node gives, in the tile's corner while the flow plays. It's a component of its own
 * because it changes every frame, and the panel around it needn't be drawn again for that. In the
 * corner, not in the flow of the tile: there it pushed the widget up on Play.
 */
import { computed } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'

const props = defineProps<{ nodeId: string }>()
const runtime = useRuntimeStore()

const shown = computed(() => {
  const out = runtime.nodeMetrics.get(props.nodeId)?.outputValues
  const value = out?.value ?? out?.result ?? out?.trigger
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') return value.toFixed(3)
  if (typeof value === 'boolean') return value ? '1' : '0'
  return String(value)
})
</script>

<template>
  <div
    v-if="shown !== ''"
    class="live-value"
    :title="`Output: ${shown}`"
  >
    {{ shown }}
  </div>
</template>

<style scoped>
.live-value {
  position: absolute;
  top: 6px;
  right: 8px;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 9px;
  line-height: 14px;
  color: var(--accent-color, #3b82f6);
  background: rgba(10, 10, 10, 0.85);
  padding: 0 4px;
  border-radius: 2px;
  z-index: 2;
  pointer-events: none;
}
</style>
