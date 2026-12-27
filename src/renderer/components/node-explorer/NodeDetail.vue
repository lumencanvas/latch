<script setup lang="ts">
/** One node: what it does, its ports and controls, tips, what goes with it, and the examples that have it. */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowLeft, Plus } from '@lucide/vue'
import { flowSnippets } from '@/data/flow-snippets'
import { categoryMeta, dataTypeMeta, useNodesStore, type DataType, type NodeDefinition } from '@/stores/nodes'
import ExampleCard from './ExampleCard.vue'

const props = defineProps<{ definition: NodeDefinition }>()
const emit = defineEmits<{
  back: []
  add: []
  openNode: [nodeType: string]
  insertExample: [id: string]
  openExample: [id: string]
}>()

const nodeTypes = useNodesStore()
const categoryOf = (n: NodeDefinition) => categoryMeta[n.category]

const portsOf = (ports: NodeDefinition['inputs']) => ports.map((p) => {
  const meta = dataTypeMeta[p.type as DataType]
  return { id: p.id, label: p.label, type: meta?.label ?? p.type, color: meta?.color ?? 'var(--color-neutral-400)' }
})
const parts = computed(() => [
  { title: 'Inputs', rows: portsOf(props.definition.inputs) },
  { title: 'Outputs', rows: portsOf(props.definition.outputs) },
  { title: 'Controls', rows: props.definition.controls.map((c) => ({ id: c.id, label: c.label, type: c.type, color: undefined })) },
].filter((p) => p.rows.length))

const pairsWith = computed(() => (props.definition.info?.pairsWith ?? []).map((id) => nodeTypes.getDefinition(id)).filter((d) => d !== undefined))
const examples = computed(() => flowSnippets.filter((s) => s.relatedNodes.includes(props.definition.id)))

/** The keyboard, and a screen reader, go to the node's name when it opens (WCAG 2.4.3). */
const heading = ref<HTMLElement | null>(null)
onMounted(() => heading.value?.focus())
watch(() => props.definition.id, async () => {
  await nextTick()
  heading.value?.focus()
})
</script>

<template>
  <article class="node-detail">
    <header>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        @click="emit('back')"
      >
        <ArrowLeft />
        Back
      </button>
      <span
        class="category"
        :style="{ color: categoryOf(definition)?.color }"
      >{{ categoryOf(definition)?.label ?? definition.category }}</span>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        @click="emit('add')"
      >
        <Plus />
        Add to flow
      </button>
    </header>

    <h2
      ref="heading"
      tabindex="-1"
    >
      {{ definition.name }}
    </h2>
    <p>{{ definition.info?.overview || definition.description }}</p>

    <section
      v-for="part in parts"
      :key="part.title"
    >
      <h3>{{ part.title }}</h3>
      <ul class="rows">
        <li
          v-for="row in part.rows"
          :key="row.id"
        >
          <span
            class="dot"
            :style="{ background: row.color }"
          />
          <span class="row-name">{{ row.label }}</span>
          <span
            class="row-type"
            :style="{ color: row.color }"
          >{{ row.type }}</span>
        </li>
      </ul>
    </section>

    <section v-if="definition.info?.tips?.length">
      <h3>Tips</h3>
      <ul class="tips">
        <li
          v-for="tip in definition.info.tips"
          :key="tip"
        >
          {{ tip }}
        </li>
      </ul>
    </section>

    <section v-if="pairsWith.length">
      <h3>Works well with</h3>
      <div class="pairs">
        <button
          v-for="node in pairsWith"
          :key="node.id"
          type="button"
          class="pair"
          :style="{ borderColor: categoryOf(node)?.color }"
          @click="emit('openNode', node.id)"
        >
          <span
            class="dot"
            :style="{ background: categoryOf(node)?.color }"
          />
          {{ node.name }}
        </button>
      </div>
    </section>

    <section v-if="examples.length">
      <h3>Example flows with it</h3>
      <div class="examples">
        <ExampleCard
          v-for="example in examples"
          :key="example.id"
          :snippet="example"
          @insert="emit('insertExample', $event)"
          @open="emit('openExample', $event)"
        />
      </div>
    </section>
  </article>
</template>

<style scoped>
.node-detail {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: 0 var(--space-4) var(--space-4);
  color: var(--color-neutral-600);
  font-size: 12px;
  line-height: 1.5;
}

/* Adding it is what one comes here for: it stays in reach down a long page. */
header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0 calc(-1 * var(--space-4));
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--color-neutral-200);
  background: var(--color-neutral-0);
}

.category {
  flex: 1;
  font-size: 11px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 1px;
}

h2 {
  margin: 0;
  scroll-margin-top: 60px; /* clear of the header */
  color: var(--color-neutral-800);
  font-size: 18px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

/* It's only ever given the focus by the page, and the page changing shows where it went. */
h2:focus {
  outline: none;
}

p {
  margin: 0;
}

section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

h3 {
  margin: 0;
  padding-bottom: var(--space-1);
  border-bottom: 1px solid var(--color-neutral-200);
  color: var(--color-neutral-500);
  font-size: 10px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 1px;
}

ul {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  font-size: 11px;
}

.rows {
  list-style: none;
}

.rows li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  background: var(--color-neutral-50);
}

.dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  background: var(--color-neutral-400);
}

.row-name {
  flex: 1;
  color: var(--color-neutral-700);
}

.row-type {
  font-size: 10px;
  text-transform: lowercase;
}

.tips {
  gap: var(--space-1);
  padding-left: var(--space-4);
}

.pairs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.pair {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 24px;
  padding: 2px 8px;
  border: 1px solid var(--color-neutral-300);
  background: none;
  color: var(--color-neutral-700);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.pair:hover {
  background: var(--color-neutral-100);
}

.examples {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: var(--space-2);
}
</style>
