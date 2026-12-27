<script setup lang="ts">
/** A node's outputs, with what each gives now, and its inputs. */
import { computed } from 'vue'
import type { NodeDefinition } from '@/stores/nodes'
import { useRuntimeStore } from '@/stores/runtime'
import PanelSection from './PanelSection.vue'

const props = defineProps<{ nodeId: string; definition: NodeDefinition }>()

const runtime = useRuntimeStore()
const given = computed(() => runtime.nodeMetrics.get(props.nodeId)?.outputValues ?? {})

function short(value: unknown): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(3)
  if (typeof value === 'string') return value.length > 20 ? `${value.slice(0, 20)}...` : value
  if (Array.isArray(value)) return `Array[${value.length}]`
  if (value instanceof WebGLTexture) return 'WebGLTexture'
  return typeof value === 'object' ? 'Object' : String(value)
}
</script>

<template>
  <PanelSection
    v-if="definition.outputs.length"
    title="Outputs"
  >
    <ul class="ports">
      <li
        v-for="output in definition.outputs"
        :key="output.id"
        class="output-item"
      >
        <span class="label">{{ output.label }}</span>
        <span class="type">{{ output.type }}</span>
        <span class="value">{{ short(given[output.id]) }}</span>
      </li>
    </ul>
  </PanelSection>
  <PanelSection
    v-if="definition.inputs.length"
    title="Inputs"
  >
    <ul class="ports">
      <li
        v-for="input in definition.inputs"
        :key="input.id"
        class="input-item"
      >
        <span class="label">{{ input.label }}</span>
        <span class="type">{{ input.type }}</span>
        <span
          v-if="input.required"
          class="required"
        >required</span>
      </li>
    </ul>
  </PanelSection>
</template>

<style scoped>
.ports {
  list-style: none;
  margin: 0;
  padding: var(--space-2) var(--space-4);
}

li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--color-neutral-50);
}

li:last-child {
  border-bottom: none;
}

.label {
  flex: 1;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
}

.type {
  padding: 1px var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-400);
  background: var(--color-neutral-100);
  border-radius: 2px;
}

.value {
  max-width: 80px;
  padding: 2px var(--space-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-primary-500);
  background: var(--color-primary-50);
  border-radius: 2px;
}

.required {
  font-size: var(--font-size-xs);
  font-style: italic;
  color: var(--color-warning);
}
</style>
