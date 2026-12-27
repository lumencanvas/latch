<script setup lang="ts">
/** The sidebar's Nodes tab: every node there is to add, by category, with a search. */
import { Download, Puzzle, Search } from '@lucide/vue'
import FlowPreview from '@/components/preview/FlowPreview.vue'
import { usePaletteDrag, type PaletteEntry } from '@/composables/usePaletteDrag'
import { usePaletteSections, type PaletteSectionData } from '@/composables/usePaletteSections'
import { useServiceState } from '@/composables/useServiceState'
import { aiInference } from '@/services/ai/AIInference'
import type { FlowState } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { nodeTypeColor } from '@/utils/nodeColor'
import CategoryFilter from './CategoryFilter.vue'
import PaletteItem from './PaletteItem.vue'
import PaletteSection from './PaletteSection.vue'

/** `open`: the sections that are, by category. The sidebar keeps them, so another tab doesn't fold them. */
const props = defineProps<{ open: ReadonlySet<string> }>()
const emit = defineEmits<{ toggle: [category: string] }>()

const ui = useUIStore()
const nodes = useNodesStore()
const { sections, counts, searching } = usePaletteSections()
const hasLoadedModels = useServiceState(aiInference, () => aiInference.listModelInfo().some(([, m]) => m.state === 'ready'))

/** A search opens every section: a match mustn't hide in a folded one. */
const isOpen = (id: string): boolean => searching.value || props.open.has(id)

const { drag, press, endsDrag } = usePaletteDrag((entry, x, y) => ui.requestNodeDrop(entry.nodeType, x, y, entry.data))
function add(entry: PaletteEntry): void {
  if (!endsDrag()) ui.requestNodeAdd(entry.nodeType, entry.data)
}

const entryOf = (section: PaletteSectionData, node: { id: string; name: string }): PaletteEntry =>
  ({ nodeType: node.id, name: node.name, color: section.color })
/** Your own subflow: a Subflow node that runs it already. */
const subflowEntry = (section: PaletteSectionData, flow: FlowState): PaletteEntry =>
  ({ nodeType: 'subflow', name: flow.name, color: section.color, data: { subflowId: flow.id, label: flow.name } })

const inside = (flow: FlowState): string => {
  const n = flow.nodes.length
  return `${flow.subflowInputs.length} in, ${flow.subflowOutputs.length} out · ${n} ${n === 1 ? 'node' : 'nodes'} inside`
}
const previewNodes = (flow: FlowState) => flow.nodes.map((n) => ({ id: n.id, type: String(n.data?.nodeType ?? n.type), position: n.position }))
const previewColor = (type: string) => nodeTypeColor(type, (t) => nodes.getDefinition(t)?.category)
</script>

<template>
  <div class="palette">
    <div class="search-wrapper">
      <Search class="search-icon" />
      <input
        type="text"
        class="search-input"
        placeholder="Search nodes..."
        aria-label="Search nodes"
        :value="nodes.searchQuery"
        @input="nodes.setSearchQuery(($event.target as HTMLInputElement).value)"
      >
    </div>

    <CategoryFilter
      :counts="counts"
      :searching="searching"
    />

    <div class="node-list">
      <PaletteSection
        v-for="s in sections"
        :id="s.id"
        :key="s.id"
        :label="s.label"
        :color="s.color"
        :count="s.nodes.length"
        :open="isOpen(s.id)"
        @toggle="emit('toggle', s.id)"
      >
        <template
          v-if="s.id === 'ai' && !hasLoadedModels"
          #action
        >
          <button
            type="button"
            class="ai-load-btn"
            title="Load Local AI Models"
            @click="ui.openAIModelManager()"
          >
            <Download :size="12" />
            <span>Load Models</span>
          </button>
        </template>

        <PaletteItem
          v-for="node in s.nodes"
          :key="node.id"
          :name="node.name"
          :about="node.description"
          :color="s.color"
          :essential="s.essentials.includes(node.id)"
          @press="press($event, entryOf(s, node))"
          @add="add(entryOf(s, node))"
        />
        <template v-if="s.subflows.length">
          <div class="own-subflows-head">
            Your subflows
          </div>
          <PaletteItem
            v-for="flow in s.subflows"
            :key="flow.id"
            :name="flow.name"
            :about="inside(flow)"
            :color="s.color"
            :aria-label="`Add a Subflow node running ${flow.name}`"
            title="Drag onto the canvas, or tap to add: a Subflow node running this subflow"
            @press="press($event, subflowEntry(s, flow))"
            @add="add(subflowEntry(s, flow))"
          >
            <FlowPreview
              class="subflow-thumb"
              :nodes="previewNodes(flow)"
              :edges="flow.edges"
              :get-color="previewColor"
            />
          </PaletteItem>
        </template>
      </PaletteSection>
      <div
        v-if="!sections.length"
        class="no-results"
      >
        No nodes found
      </div>
      <button
        type="button"
        class="own-nodes"
        @click="ui.customNodesOpen = true"
      >
        <Puzzle :size="14" /> Custom nodes…
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="drag"
        class="node-drag-ghost"
        :class="{ 'is-over-canvas': drag.overCanvas }"
        :style="{ transform: `translate(${drag.x + 12}px, ${drag.y + 8}px)`, borderLeftColor: drag.color }"
        aria-hidden="true"
      >
        {{ drag.name }}
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.palette {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.search-wrapper {
  position: relative;
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-neutral-100);
}

.search-icon {
  position: absolute;
  left: calc(var(--space-3) + var(--space-2));
  top: 50%;
  transform: translateY(-50%);
  width: 14px;
  height: 14px;
  color: var(--color-neutral-400);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding: var(--space-2) var(--space-3) var(--space-2) calc(var(--space-3) + 20px);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
}

.search-input:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
}

/* The keyboard's focus keeps its ring (WCAG 2.4.7). */
.search-input:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.node-list {
  flex: 1;
  overflow-y: auto;
}

.own-nodes {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-3);
  border: none;
  background: none;
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  cursor: pointer;
}

.own-nodes:hover {
  background: var(--color-neutral-50);
  color: var(--color-neutral-800);
}

.ai-load-btn {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 4px var(--space-2);
  margin-right: var(--space-2);
  background: #A855F7;
  border: none;
  border-radius: var(--radius-xs);
  color: white;
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: all var(--transition-fast);
  white-space: nowrap;
}

.ai-load-btn:hover {
  background: #9333EA;
}

.own-subflows-head {
  margin: var(--space-2) 0 var(--space-1);
  padding: 0 var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.subflow-thumb {
  flex: 0 0 auto;
  width: 56px;
  height: 36px;
  border-radius: var(--radius-xs);
  background: var(--color-neutral-100);
}

.no-results {
  padding: var(--space-4);
  text-align: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
}

.node-drag-ghost {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 10000;
  pointer-events: none;
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-left: 3px solid;
  border-radius: var(--radius-xs);
  box-shadow: 0 4px 12px rgb(0 0 0 / 0.15);
  opacity: 0.6;
  white-space: nowrap;
}

.node-drag-ghost.is-over-canvas {
  opacity: 0.95;
}
</style>

<style>
/* The whole page, while something is dragged out of the palette (usePaletteDrag). */
body.latch-node-dragging,
body.latch-node-dragging * {
  cursor: grabbing !important;
  user-select: none !important;
}
</style>
