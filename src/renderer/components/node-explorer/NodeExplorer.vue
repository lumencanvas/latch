<script setup lang="ts">
/** Every node there is and every example flow, to read about and to add. It's there while its dialog is open. */
import { nextTick, ref } from 'vue'
import { Search } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import CategoryNav from './CategoryNav.vue'
import ExampleCard from './ExampleCard.vue'
import FilterChip from './FilterChip.vue'
import NodeCard from './NodeCard.vue'
import NodeDetail from './NodeDetail.vue'
import PortLegend from './PortLegend.vue'
import { useNodeExplorer, type ExplorerTab } from './useNodeExplorer'

const props = defineProps<{ openOn: ExplorerTab }>()
const emit = defineEmits<{ close: [] }>()

const ui = useUIStore()
const {
  tab, query, category, counts, total, setQuery, setCategory,
  nodes, tagChips, tags, toggleTag, clearTags, openNodeId, openNode,
  examples, interests, interest, setInterest, exampleCount,
} = useNodeExplorer(props.openOn)

const TABS: ReadonlyArray<{ id: ExplorerTab; label: string }> = [{ id: 'nodes', label: 'Nodes' }, { id: 'snippets', label: 'Example flows' }]

function onTabKeydown(event: KeyboardEvent, index: number): void {
  const to = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  const next = TABS[(to + TABS.length) % TABS.length]
  tab.value = next.id
  document.getElementById(`explorer-tab-${next.id}`)?.focus()
}

/** The keyboard goes back to the card the node was opened from, not out of the dialog (WCAG 2.4.3). */
const grid = ref<HTMLElement | null>(null)
async function back(): Promise<void> {
  const from = openNodeId.value
  openNodeId.value = null
  await nextTick()
  if (from) grid.value?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(from)}"]`)?.focus()
}
function openFirst(): void {
  if (tab.value === 'nodes') openNodeId.value = nodes.value[0]?.id ?? null
}

/** The editor takes what's asked for: it comes to the front if the Control Panel was. */
function add(nodeType: string): void {
  ui.requestNodeAdd(nodeType)
  emit('close')
}
/** An outline of it follows the pointer until a click puts it down. */
function insert(exampleId: string): void {
  ui.beginSnippetPlacement(exampleId)
  emit('close')
}
function openAsNew(exampleId: string): void {
  ui.requestOpenSnippet(exampleId)
  emit('close')
}
</script>

<template>
  <div class="node-explorer">
    <aside class="explorer-sidebar">
      <CategoryNav
        :selected="category"
        :counts="counts"
        :total="total"
        @select="setCategory"
      />
      <PortLegend class="explorer-legend" />
    </aside>

    <div class="explorer-content">
      <!-- Only the tab that's open is drawn, so neither names its panel (`aria-controls`): it may not be there. -->
      <div
        class="explorer-tabs"
        role="tablist"
        aria-label="What to explore"
      >
        <button
          v-for="(t, i) in TABS"
          :id="`explorer-tab-${t.id}`"
          :key="t.id"
          type="button"
          class="explorer-tab"
          :class="{ active: tab === t.id }"
          role="tab"
          :aria-selected="tab === t.id"
          :tabindex="tab === t.id ? 0 : -1"
          @click="tab = t.id"
          @keydown="onTabKeydown($event, i)"
        >
          {{ t.label }}
          <span
            v-if="t.id === 'snippets'"
            class="tab-count"
          >{{ exampleCount }}</span>
        </button>
      </div>

      <label class="search-bar">
        <Search
          :size="14"
          aria-hidden="true"
        />
        <input
          type="search"
          class="search-input"
          :placeholder="tab === 'nodes' ? 'Search nodes...' : 'Search examples...'"
          :aria-label="tab === 'nodes' ? 'Search nodes' : 'Search examples'"
          data-autofocus
          :value="query"
          @input="setQuery(($event.target as HTMLInputElement).value)"
          @keydown.enter="openFirst"
        >
      </label>

      <div
        class="explorer-panel"
        role="tabpanel"
        :aria-labelledby="`explorer-tab-${tab}`"
      >
        <NodeDetail
          v-if="tab === 'nodes' && openNode"
          :definition="openNode"
          @back="back"
          @add="add(openNode.id)"
          @open-node="openNodeId = $event"
          @insert-example="insert"
          @open-example="openAsNew"
        />

        <template v-else-if="tab === 'nodes'">
          <div
            v-if="tagChips.length"
            class="chips"
            role="group"
            aria-label="Filter by tag"
          >
            <FilterChip
              v-for="tag in tagChips"
              :key="tag"
              :on="tags.includes(tag)"
              @click="toggleTag(tag)"
            >
              {{ tag }}
            </FilterChip>
            <button
              v-if="tags.length"
              type="button"
              class="clear-tags"
              @click="clearTags"
            >
              Clear
            </button>
          </div>
          <div
            ref="grid"
            class="node-grid"
          >
            <NodeCard
              v-for="node in nodes"
              :key="node.id"
              :data-node-id="node.id"
              :definition="node"
              @select="openNodeId = $event"
            />
          </div>
          <p
            v-if="!nodes.length"
            class="nothing"
          >
            No node has “{{ query }}” in its name or in what it does.
          </p>
        </template>

        <template v-else>
          <div
            v-if="interests.length > 1"
            class="chips"
            role="group"
            aria-label="Filter examples by interest"
          >
            <FilterChip
              :on="!interest"
              :count="interests.reduce((n, g) => n + g.snippets.length, 0)"
              @click="setInterest(null)"
            >
              All
            </FilterChip>
            <FilterChip
              v-for="group in interests"
              :key="group.persona"
              :on="interest === group.persona"
              :count="group.snippets.length"
              @click="setInterest(interest === group.persona ? null : group.persona)"
            >
              {{ group.persona }}
            </FilterChip>
          </div>
          <section
            v-for="group in examples"
            :key="group.persona"
            :aria-label="group.persona"
          >
            <h3 class="group-title">
              {{ group.persona }}
            </h3>
            <div class="example-grid">
              <ExampleCard
                v-for="example in group.snippets"
                :key="example.id"
                :snippet="example"
                @insert="insert"
                @open="openAsNew"
              />
            </div>
          </section>
          <p
            v-if="!examples.length"
            class="nothing"
          >
            No example has “{{ query }}” in it.
          </p>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.node-explorer {
  display: flex;
  height: 100%;
  font-family: var(--font-mono);
}

.explorer-sidebar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: 180px;
  border-right: 2px solid var(--color-neutral-200);
}

.explorer-sidebar :deep(.category-nav) {
  flex: 1;
  min-height: 0;
}

.explorer-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.explorer-tabs {
  display: flex;
  flex-shrink: 0;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3) 0;
  border-bottom: 2px solid var(--color-neutral-200);
}

.explorer-tab {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: -2px;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--color-neutral-500);
  font-family: inherit;
  font-size: 11px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 1px;
  cursor: pointer;
  transition: color 0.1s, border-color 0.1s;
}

.explorer-tab:hover {
  color: var(--color-neutral-800);
}

.explorer-tab.active {
  border-bottom-color: var(--color-primary-500);
  color: var(--color-neutral-900);
}

.explorer-tab:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.tab-count {
  min-width: 16px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  background: var(--color-neutral-200);
  color: var(--color-neutral-600);
  font-size: 9px;
  line-height: 16px;
  text-align: center;
}

.search-bar {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--space-2);
  padding: var(--space-3);
  border-bottom: 2px solid var(--color-neutral-200);
  color: var(--color-neutral-400);
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--color-neutral-800);
  font-family: inherit;
  font-size: 12px;
}

.search-input::placeholder {
  color: var(--color-neutral-500);
}

/* The field has no border of its own: the bar shows that it has the focus (WCAG 2.4.7). */
.search-bar:focus-within {
  border-bottom-color: var(--color-primary-500);
  color: var(--color-primary-600);
}

.explorer-panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-neutral-200);
}

.clear-tags {
  padding: 4px var(--space-2);
  border: none;
  background: none;
  color: var(--color-neutral-600);
  font-family: inherit;
  font-size: 10px;
  text-decoration: underline;
  cursor: pointer;
}

.node-grid,
.example-grid {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3);
}

.node-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr));
}

.example-grid {
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: var(--space-2);
  padding-top: 0;
}

.group-title {
  margin: 0;
  padding: var(--space-3) var(--space-3) var(--space-2);
  color: var(--color-neutral-600);
  font-size: 11px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.nothing {
  margin: 0;
  padding: var(--space-8) var(--space-4);
  color: var(--color-neutral-500);
  font-size: 12px;
  text-align: center;
}

/* A phone: the categories are a strip over the list, and there's no room for the ports. */
@media (max-width: 640px) {
  .node-explorer {
    flex-direction: column;
  }

  .explorer-sidebar {
    width: auto;
    border-right: none;
    border-bottom: 1px solid var(--color-neutral-200);
  }

  .explorer-sidebar :deep(.category-nav) {
    flex-direction: row;
    overflow-x: auto;
  }

  .explorer-legend {
    display: none;
  }

  .chips {
    flex-wrap: nowrap;
    overflow-x: auto;
  }

  .chips > * {
    flex-shrink: 0;
  }
}
</style>
