<script setup lang="ts">
/**
 * A Main Output's tile: the output surface (E9), drawn again whenever it changes, so there's no second
 * render loop and no GPU read-back. It's a pointer surface too: shaders' iMouse follows touches on it (E7).
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import type { PanelTileProps } from '@/components/controlPanel/panelTile'
import { attachPointerSurface } from '@/services/input/pointer'
import { drawOutputSurface, subscribeOutputSurface } from '@/services/output/surface'

const props = defineProps<PanelTileProps>()
const canvas = ref<HTMLCanvasElement | null>(null)
const undo: Array<() => void> = []

function draw() {
  if (canvas.value) drawOutputSurface(props.node.id, canvas.value)
}

onMounted(() => {
  if (canvas.value) undo.push(attachPointerSurface(canvas.value, 'control-panel'))
  undo.push(subscribeOutputSurface(props.node.id, draw))
  draw()
})
watch(() => [props.width, props.height], draw, { flush: 'post' }) // a new size clears it
onUnmounted(() => { for (const u of undo) u() })
</script>

<template>
  <canvas
    ref="canvas"
    class="output-canvas"
    :width="Math.max(40, width - 4)"
    :height="Math.max(24, height - 4)"
  />
</template>

<style scoped>
.output-canvas {
  border: 2px solid var(--accent-color, #3b82f6);
  border-radius: 4px;
  background: #000;
  max-width: 100%;
  box-shadow: 0 0 10px rgba(59, 130, 246, 0.3);
}
</style>
