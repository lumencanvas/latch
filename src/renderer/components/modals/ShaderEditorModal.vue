<script setup lang="ts">
/** Writes a Shader node's GLSL, with a preview, and gives it a port for each uniform it declares. */
import { computed, defineAsyncComponent, ref, useTemplateRef } from 'vue'
import { useNodeCode } from '@/composables/useNodeCode'
import { declaredUniforms, getPresetById, shaderPorts, uniformsOf } from '@/services/visual/ShaderPresets'
import { useUIStore } from '@/stores/ui'
import CodeDialog from '@/components/editors/CodeDialog.vue'

// It draws with three.js, which the page has no need of until this opens.
const ShaderPreview = defineAsyncComponent(() => import('@/components/editors/ShaderPreview.vue'))

const ui = useUIStore()
const { data, name, draft, changed, save, revert } = useNodeCode(() => ui.shaderEditorNodeId)

const preset = computed(() => getPresetById(String(data.value.preset)))
const vertexCode = computed(() => String(data.value.vertexCode ?? ''))
const uniforms = computed(() => uniformsOf(draft.value, preset.value))
const ports = computed(() => declaredUniforms(draft.value, preset.value))

const preview = useTemplateRef('preview')
const error = ref<string | null>(null)

function saveCode(): boolean {
  if (!preview.value?.check()) return false
  save(shaderPorts(draft.value, preset.value))
  return true
}

const GIVEN = [
  ['iTime', 'float', 'Seconds since Play'],
  ['iResolution', 'vec2', 'The picture’s size in pixels'],
  ['iMouse', 'vec4', 'The pointer: where it is (xy), where it was pressed (zw)'],
  ['iFrame', 'int', 'Frames since the start'],
  ['iChannel0', 'sampler2D', 'What’s wired into Channel 0 (and 1 to 3): blank in the preview'],
  ['fragCoord', 'vec2', 'The pixel being drawn'],
]
const KIND: Record<string, string> = { float: 'number', int: 'number', vec3: 'vec3/color', vec4: 'color', sampler2D: 'texture', samplerCube: 'cubemap' }
</script>

<template>
  <CodeDialog
    v-model:code="draft"
    :open="ui.shaderEditorOpen"
    :name="name"
    language="glsl"
    :changed="changed"
    :error="error"
    :save="saveCode"
    @revert="revert"
    @close="ui.closeShaderEditor()"
  >
    <template #help>
      <h3>Inputs of your own</h3>
      <p>
        <code>uniform float u_speed;</code> gives the node an input and a control named Speed. So do
        <code>int</code>, <code>vec2</code>, <code>vec3</code>, <code>vec4</code> and <code>sampler2D</code>.
      </p>
      <h3>What it's given</h3>
      <dl>
        <template
          v-for="[given, type, what] in GIVEN"
          :key="given"
        >
          <dt><code>{{ given }}</code> {{ type }}</dt>
          <dd>{{ what }}</dd>
        </template>
      </dl>
    </template>

    <div class="side">
      <ShaderPreview
        ref="preview"
        v-model:error="error"
        :code="draft"
        :vertex-code="vertexCode"
        :shadertoy="data.shadertoy !== false"
        :uniforms="uniforms"
        :values="data"
      />
      <section class="ports">
        <h3>Its own inputs</h3>
        <ul v-if="ports.length">
          <li
            v-for="u in ports"
            :key="u.name"
            :title="`${u.name}: ${u.type}`"
          >
            {{ u.label }} <span>{{ KIND[u.type] ?? u.type }}</span>
          </li>
        </ul>
        <p v-else>
          Write <code>uniform float u_myParam;</code> to add one.
        </p>
      </section>
    </div>
  </CodeDialog>
</template>

<style scoped>
.side {
  flex: 0 0 360px;
  overflow-y: auto;
  border-left: 2px solid var(--color-neutral-800);
}

.ports {
  padding: var(--space-3);
  font-size: var(--font-size-xs);
}

h3 {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

p {
  margin: 0;
}

ul {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  padding: 2px var(--space-2);
  border: 1px solid var(--color-neutral-300);
}

li span {
  color: var(--color-neutral-500);
}

@media (max-width: 800px) {
  .side {
    flex: none;
    border-top: 2px solid var(--color-neutral-800);
    border-left: none;
  }
}
</style>
