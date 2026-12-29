<script setup lang="ts">
/**
 * A shader as it's being written, drawn with what the node's controls hold. It compiles the code a
 * moment after it changes and says what's wrong with it. What's wired in isn't here: textures are blank.
 */
import { onBeforeUnmount, onMounted, useTemplateRef, ref, watch } from 'vue'
import { Pause, Play, RotateCcw } from '@lucide/vue'
import { plainUniform, type UniformDefinition } from '@/services/visual/ShaderPresets'
import { getThreeShaderRenderer, type CompiledShaderMaterial } from '@/services/visual/ThreeShaderRenderer'

const props = defineProps<{
  code: string
  vertexCode?: string
  shadertoy: boolean
  uniforms: UniformDefinition[]
  /** The controls' values, by uniform. */
  values: Record<string, unknown>
}>()
const error = defineModel<string | null>('error', { required: true })

const WIDTH = 400
const HEIGHT = 300
const TYPING_PAUSE = 300

const canvas = useTemplateRef('canvas')
const playing = ref(true)
let shader: CompiledShaderMaterial | null = null
let waiting: ReturnType<typeof setTimeout> | undefined
let frame = 0
let time = 0
let last = 0

/** Compiles what's written now: false when it can't be. */
function compile(): boolean {
  clearTimeout(waiting)
  waiting = undefined
  shader?.material.dispose()
  shader = null
  const result = getThreeShaderRenderer().compileShader(props.code, props.vertexCode?.trim() || undefined, props.shadertoy, props.uniforms)
  if ('error' in result) {
    error.value = result.error
    return false
  }
  error.value = null
  shader = result
  return true
}
/** Whether what's written now compiles; it may have changed since the last look. */
const check = (): boolean => (waiting ? compile() : !!shader)
defineExpose({ check })

watch(() => [props.code, props.vertexCode, props.shadertoy], () => {
  clearTimeout(waiting)
  waiting = setTimeout(compile, TYPING_PAUSE)
})

function draw(now: number): void {
  frame = requestAnimationFrame(draw)
  if (playing.value) time += (now - last) / 1000
  last = now
  const renderer = getThreeShaderRenderer()
  const to = canvas.value?.getContext('2d')
  if (!to || !shader || renderer.isContextLost()) return
  renderer.setTime(time)
  const uniforms = props.uniforms.flatMap((u) => plainUniform(u, props.values[u.name] ?? u.default) ?? [])
  renderer.renderToScreen(shader, uniforms, WIDTH, HEIGHT)
  to.drawImage(renderer.getCanvas(), 0, 0, WIDTH, HEIGHT)
}

onMounted(() => {
  compile()
  last = performance.now()
  frame = requestAnimationFrame(draw)
})
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  clearTimeout(waiting)
  shader?.material.dispose()
})
</script>

<template>
  <div class="shader-preview">
    <div class="bar">
      <h3>Preview</h3>
      <button
        type="button"
        class="btn btn-ghost btn-icon btn-sm"
        :aria-label="playing ? 'Pause' : 'Play'"
        @click="playing = !playing"
      >
        <Pause v-if="playing" />
        <Play v-else />
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-icon btn-sm"
        aria-label="Start again from zero"
        @click="time = 0"
      >
        <RotateCcw />
      </button>
    </div>
    <canvas
      ref="canvas"
      :width="WIDTH"
      :height="HEIGHT"
      role="img"
      aria-label="What the shader draws"
    />
  </div>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
}

h3 {
  margin: 0 auto 0 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

canvas {
  display: block;
  width: 100%;
  background: #000;
}
</style>
