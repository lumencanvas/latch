<script setup lang="ts">
/** A Monitor's tile: the value it's given. */
import { computed } from 'vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'
import { useRuntimeStore } from '@/stores/runtime'

const props = defineProps<PanelTileProps>()
const runtime = useRuntimeStore()

const shown = computed(() => {
  const out = runtime.nodeMetrics.get(props.node.id)?.outputValues
  const value = out?.display ?? out?.value
  if (value === undefined || value === null) return '—'
  if (typeof value === 'number') return value.toFixed(4)
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value)
})
</script>

<template>
  <div class="monitor-display">
    {{ shown }}
  </div>
</template>

<style scoped>
.monitor-display {
  font-family: var(--font-mono, 'SF Mono', Monaco, monospace);
  font-size: 24px;
  font-weight: 500;
  color: var(--accent-color, #22c55e);
  text-align: center;
  background: #050505;
  padding: 12px 16px;
  border: 1px solid #222;
  border-radius: 4px;
  min-width: 120px;
}
</style>
