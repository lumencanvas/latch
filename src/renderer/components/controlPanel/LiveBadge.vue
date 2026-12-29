<script setup lang="ts">
/** LIVE, while the flow plays, with its frame rate if asked. Its own component: the rate changes often. */
import { useRuntimeStore } from '@/stores/runtime'

defineProps<{ fps?: boolean }>()
const runtime = useRuntimeStore()
</script>

<template>
  <span
    v-if="runtime.isRunning"
    class="running-indicator"
    :title="`Running at ${runtime.fps} frames a second`"
  >LIVE <span
    v-if="fps"
    class="live-fps"
  >{{ runtime.fps }} fps</span></span>
</template>

<style scoped>
.running-indicator {
  background: #22c55e;
  color: #000;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 2px;
  animation: pulse 1.5s ease-in-out infinite;
}

.live-fps {
  font-weight: 400;
  opacity: 0.75;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.6; }
}
</style>
