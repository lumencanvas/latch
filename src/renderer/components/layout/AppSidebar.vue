<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useUIStore } from '@/stores/ui'
import { useNodesStore, categoryMeta, paletteCategoriesOf, withEssentialsFirst, type NodeDefinition } from '@/stores/nodes'
import { Search, PanelLeftClose, PanelLeft, ChevronDown, ChevronRight, Brain, Download, Blocks, FolderOpen, Plug, Workflow, Star, SlidersHorizontal } from '@lucide/vue'
import { getCategoryIcon } from '@/utils/categoryIcons'
import { aiInference } from '@/services/ai/AIInference'
import AssetBrowser from '@/components/assets/AssetBrowser.vue'
import FlowLibrary from '@/components/flows/FlowLibrary.vue'
import ConnectionSidebar from '@/components/connections/ConnectionSidebar.vue'
import MappingsPanel from '@/components/controls/MappingsPanel.vue'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import FlowPreview from '@/components/preview/FlowPreview.vue'
import { subflowContainsAny } from '@/utils/subflowContains'
import { nodeTypeColor } from '@/utils/nodeColor'

const uiStore = useUIStore()
const nodesStore = useNodesStore()
const connectionsStore = useConnectionsStore()
const flowsStore = useFlowsStore()

/**
 * Your subflows, listed under Subflows (SUBFLOW_REBUILD_SPEC §6): each with a thumbnail of what's
 * inside; dropping or tapping one adds a Subflow node already running it. Not the one open now, nor
 * one it's inside of (a subflow can't hold itself).
 */
const ownSubflows = computed(() => {
  const q = nodesStore.searchQuery.trim().toLowerCase()
  const open = new Set([flowsStore.activeFlowId, ...flowsStore.editPath].filter((id): id is string => !!id))
  return flowsStore.subflows.filter((f) => !open.has(f.id) && !subflowContainsAny(f, open, (id) => flowsStore.getFlowById(id)) && (!q || f.name.toLowerCase().includes(q)))
})

const previewNodes = (f: FlowState) => f.nodes.map((n) => ({ id: n.id, type: String(n.data?.nodeType ?? n.type), position: n.position }))
const previewColor = (t: string) => nodeTypeColor(t, (x) => nodesStore.getDefinition(x)?.category)
const subflowData = (f: FlowState) => ({ subflowId: f.id, label: f.name })

// Tab state
// The active panel lives in the UI store so other parts of the app (header, menus) can open one.
const activeTab = computed({
  get: () => uiStore.sidebarTab,
  set: (t) => { uiStore.sidebarTab = t },
})
const SIDEBAR_TABS = [
  { id: 'nodes', label: 'Nodes', icon: Blocks },
  { id: 'flows', label: 'Flows', icon: Workflow },
  { id: 'assets', label: 'Assets', icon: FolderOpen },
  { id: 'connections', label: 'Links', icon: Plug },
  { id: 'mappings', label: 'Mappings', icon: SlidersHorizontal },
] as const

// All categories collapsed by default
function getAllCategoriesCollapsed(): Set<string> {
  return new Set(Object.keys(categoryMeta))
}

// Track collapsed categories (stored locally, could be persisted)
const collapsedCategories = ref<Set<string>>(getAllCategoriesCollapsed())

// Track dropdown open state
const dropdownOpen = ref(false)

// Track if any AI models are loaded
const hasLoadedModels = ref(false)
let aiUnsubscribe: (() => void) | null = null

onMounted(() => {
  updateAIModelStatus()
  aiUnsubscribe = aiInference.subscribe(() => {
    updateAIModelStatus()
  })
  // Close dropdown on outside click
  document.addEventListener('click', handleClickOutside)
})

function handleClickOutside(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (!target.closest('.custom-select')) {
    dropdownOpen.value = false
  }
}

onUnmounted(() => {
  aiUnsubscribe?.()
  document.removeEventListener('click', handleClickOutside)
  cancelNodeDrag()
})

function updateAIModelStatus() {
  const state = aiInference.getState()
  hasLoadedModels.value = state.loadedModels.size > 0
}

const sidebarStyle = computed(() => ({
  width: !uiStore.sidebarOpen
    ? '0px'
    : uiStore.isMobile
      ? 'min(86vw, 300px)'
      : `${uiStore.sidebarWidth}px`,
}))

// Get all categories with their metadata
const categories = computed(() => {
  return Object.entries(categoryMeta)
})

// Get node counts per category
const categoryCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const def of nodesStore.definitions.values()) {
    for (const cat of paletteCategoriesOf(def)) counts[cat] = (counts[cat] ?? 0) + 1
  }
  return counts
})

// Group nodes by category (considering search and filter)
const nodesByCategory = computed(() => {
  const groups = new Map<string, NodeDefinition[]>()

  // Initialize all categories
  for (const [id] of categories.value) {
    groups.set(id, [])
  }

  // Get filtered definitions (respects search and category filter)
  const filtered = nodesStore.filteredDefinitions

  // Group by category. Browsing lists a node in every section it belongs to (`alsoIn`); a search
  // shows each match once, in its home section.
  const searching = !!nodesStore.searchQuery.trim()
  for (const def of filtered) {
    for (const cat of searching ? [def.category] : paletteCategoriesOf(def)) {
      const categoryNodes = groups.get(cat) ?? []
      categoryNodes.push(def)
      groups.set(cat, categoryNodes)
    }
  }
  // While searching, each section keeps the search's best-first order; browsing leads with essentials.
  if (!searching) for (const [cat, list] of groups) groups.set(cat, withEssentialsFirst(list, categoryMeta[cat]?.essentials))

  return groups
})

/**
 * While searching, the sections come in the order of their best match, so the node you typed the
 * name of is at the top ("agent" used to list Inputs, Outputs and Timing above AI). Browsing keeps
 * the category order.
 */
const searchRank = computed(() => {
  if (!nodesStore.searchQuery.trim()) return null
  const rank = new Map<string, number>()
  nodesStore.filteredDefinitions.forEach((d, i) => { if (!rank.has(d.category)) rank.set(d.category, i) })
  return rank
})

/** Is this node one of its section's essentials (listed first and marked)? */
function isEssential(categoryId: string, nodeId: string): boolean {
  return !!categoryMeta[categoryId]?.essentials?.includes(nodeId)
}

// Categories that have nodes to show
const visibleCategories = computed(() => {
  const visible = categories.value.filter(([id]) => {
    const nodes = nodesByCategory.value.get(id)
    return (nodes && nodes.length > 0) || (id === 'subflows' && ownSubflows.value.length > 0)
  })
  const rank = searchRank.value
  if (!rank) return visible
  return [...visible].sort(([a], [b]) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity))
})

// Note: Category filter dropdown is handled inline in template, keeping this for reference
// function onCategoryFilterChange(event: Event) {
//   const value = (event.target as HTMLSelectElement).value
//   nodesStore.setCategoryFilter(value === 'all' ? null : value)
// }

// Toggle custom dropdown
function toggleDropdown() {
  dropdownOpen.value = !dropdownOpen.value
}

// Select category from custom dropdown
function selectCategory(categoryId: string | null) {
  nodesStore.setCategoryFilter(categoryId)
  dropdownOpen.value = false
}

// Toggle category collapse
function toggleCategory(categoryId: string) {
  if (collapsedCategories.value.has(categoryId)) {
    collapsedCategories.value.delete(categoryId)
  } else {
    collapsedCategories.value.add(categoryId)
  }
}

// Check if a category is collapsed
function isCategoryCollapsed(categoryId: string): boolean {
  // Categories all start collapsed, so during an active search force every section
  // open — otherwise cross-category matches stay hidden inside collapsed groups.
  // Non-destructive: browse-time collapse state is restored when the query clears.
  if (nodesStore.searchQuery.trim()) return false
  return collapsedCategories.value.has(categoryId)
}

// Drag a node onto the canvas with pointer events, not HTML5 drag and drop: a native drag session
// could get stuck in Chrome (grab cursor, every click swallowed until reload), and HTML5 drag never
// worked for touch. A press that moves past DRAG_THRESHOLD becomes a drag with a ghost label;
// releasing over the canvas adds the node there. A press without movement stays a click (tap-to-add).
const DRAG_THRESHOLD = 6
interface NodeDrag { nodeId: string; name: string; color: string; x: number; y: number; started: boolean; overCanvas: boolean; data?: Record<string, unknown> }
const nodeDrag = ref<NodeDrag | null>(null)
let pressStart = { x: 0, y: 0 }
let suppressNextClick = false

function isOverCanvas(x: number, y: number): boolean {
  const el = document.elementFromPoint(x, y)
  return !!el?.closest('.flow-canvas, .canvas-empty-state') && !el.closest('.vue-flow__panel')
}

function onItemPointerDown(event: PointerEvent, node: Pick<NodeDefinition, 'id' | 'name'>, color: string, data?: Record<string, unknown>) {
  // Touch keeps the list scrollable and uses tap-to-add.
  if (event.button !== 0 || event.pointerType === 'touch') return
  pressStart = { x: event.clientX, y: event.clientY }
  nodeDrag.value = { nodeId: node.id, name: node.name, color, x: event.clientX, y: event.clientY, started: false, overCanvas: false, data }
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', onDragEnd)
  window.addEventListener('pointercancel', cancelNodeDrag)
  window.addEventListener('keydown', onDragKey)
  window.addEventListener('blur', cancelNodeDrag)
}

function onDragMove(event: PointerEvent) {
  const d = nodeDrag.value
  if (!d) return
  if (!d.started) {
    if (Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) < DRAG_THRESHOLD) return
    d.started = true
    document.body.classList.add('latch-node-dragging')
    window.getSelection()?.removeAllRanges()
  }
  event.preventDefault()
  d.x = event.clientX
  d.y = event.clientY
  d.overCanvas = isOverCanvas(d.x, d.y)
}

function onDragEnd(event: PointerEvent) {
  const d = nodeDrag.value
  if (d?.started) {
    suppressNextClick = true
    setTimeout(() => { suppressNextClick = false }, 0)
    if (isOverCanvas(event.clientX, event.clientY)) uiStore.requestNodeDrop(d.nodeId, event.clientX, event.clientY, d.data)
  }
  cancelNodeDrag()
}

function onDragKey(event: KeyboardEvent) {
  if (event.key === 'Escape') cancelNodeDrag()
}

function cancelNodeDrag() {
  nodeDrag.value = null
  document.body.classList.remove('latch-node-dragging')
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', onDragEnd)
  window.removeEventListener('pointercancel', cancelNodeDrag)
  window.removeEventListener('keydown', onDragKey)
  window.removeEventListener('blur', cancelNodeDrag)
}

function onItemClick(nodeId: string, data?: Record<string, unknown>) {
  if (suppressNextClick) return
  uiStore.requestNodeAdd(nodeId, data)
}

// Open AI model manager
function openAIModelManager() {
  uiStore.openAIModelManager()
}

// Open the connection manager for a connection selected in the Connections tab.
function onSelectConnection(connectionId: string) {
  connectionsStore.selectConnection(connectionId)
  connectionsStore.openModal()
}
</script>

<template>
  <aside
    class="app-sidebar"
    :class="{ 'panel-overlay': uiStore.isMobile && uiStore.sidebarOpen }"
    :style="sidebarStyle"
  >
    <div
      v-if="uiStore.sidebarOpen"
      class="sidebar-content"
    >
      <!-- Header with tabs -->
      <div class="sidebar-header">
        <div
          class="sidebar-tabs"
          role="tablist"
        >
          <!-- Only the active tab shows its label, so five fit in a narrow sidebar. -->
          <button
            v-for="t in SIDEBAR_TABS"
            :key="t.id"
            class="sidebar-tab"
            role="tab"
            :aria-selected="activeTab === t.id"
            :class="{ active: activeTab === t.id }"
            :title="t.label"
            :aria-label="t.label"
            @click="activeTab = t.id"
          >
            <component
              :is="t.icon"
              :size="14"
            />
            <span v-if="activeTab === t.id">{{ t.label }}</span>
          </button>
        </div>
        <button
          class="collapse-btn"
          title="Collapse sidebar"
          @click="uiStore.toggleSidebar"
        >
          <PanelLeftClose :size="16" />
        </button>
      </div>

      <!-- Flows Tab -->
      <FlowLibrary v-if="activeTab === 'flows'" />

      <!-- Assets Tab -->
      <AssetBrowser v-else-if="activeTab === 'assets'" />

      <!-- Mappings Tab (MIDI learn / key mapping) -->
      <MappingsPanel v-else-if="activeTab === 'mappings'" />

      <!-- Connections Tab -->
      <ConnectionSidebar
        v-else-if="activeTab === 'connections'"
        @open-manager="connectionsStore.openModal()"
        @select-connection="onSelectConnection"
      />

      <!-- Nodes Tab -->
      <template v-else>
        <!-- Search -->
        <div class="search-wrapper">
          <Search class="search-icon" />
          <input
            type="text"
            class="search-input"
            placeholder="Search nodes..."
            aria-label="Search nodes"
            :value="nodesStore.searchQuery"
            @input="nodesStore.setSearchQuery(($event.target as HTMLInputElement).value)"
          >
        </div>

        <!-- Category Filter Dropdown -->
        <div class="filter-wrapper">
          <label class="filter-label">Filter by category</label>
          <div
            class="custom-select"
            @keydown.escape="dropdownOpen = false"
          >
            <button
              type="button"
              class="select-display"
              aria-haspopup="listbox"
              :aria-expanded="dropdownOpen"
              @click="toggleDropdown"
            >
              <span
                v-if="nodesStore.categoryFilter && !nodesStore.searchQuery.trim()"
                class="select-color"
                :style="{ background: categoryMeta[nodesStore.categoryFilter]?.color }"
              />
              <span class="select-text">
                <template v-if="nodesStore.searchQuery.trim()">Searching all categories</template>
                <template v-else>
                  {{ nodesStore.categoryFilter ? categoryMeta[nodesStore.categoryFilter]?.label : 'All Categories' }}
                  ({{ nodesStore.categoryFilter ? (categoryCounts[nodesStore.categoryFilter] ?? 0) : nodesStore.definitions.size }})
                </template>
              </span>
              <ChevronDown
                :size="14"
                class="select-arrow"
              />
            </button>
            <div
              v-if="dropdownOpen"
              class="select-options"
              role="listbox"
              aria-label="Filter by category"
            >
              <button
                type="button"
                class="select-option"
                role="option"
                :aria-selected="!nodesStore.categoryFilter"
                :class="{ active: !nodesStore.categoryFilter }"
                @click="selectCategory(null)"
              >
                <span class="option-color all-color" />
                <span>All Categories ({{ nodesStore.definitions.size }})</span>
              </button>
              <button
                v-for="[id, meta] in categories"
                :key="id"
                type="button"
                class="select-option"
                role="option"
                :aria-selected="nodesStore.categoryFilter === id"
                :class="{ active: nodesStore.categoryFilter === id }"
                @click="selectCategory(id)"
              >
                <span
                  class="option-color"
                  :style="{ background: meta.color }"
                />
                <span>{{ meta.label }} ({{ categoryCounts[id] ?? 0 }})</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Node List with Collapsible Sections -->
        <div class="node-list">
          <template v-if="visibleCategories.length > 0">
            <div
              v-for="[categoryId, meta] in visibleCategories"
              :key="categoryId"
              class="category-section"
            >
              <!-- Category Header -->
              <div
                class="category-header-row"
                :class="{ 'is-ai': categoryId === 'ai' }"
              >
                <button
                  class="category-header"
                  :style="{ '--category-color': meta.color }"
                  @click="toggleCategory(categoryId)"
                >
                  <span class="category-expand">
                    <ChevronRight
                      v-if="isCategoryCollapsed(categoryId)"
                      :size="14"
                    />
                    <ChevronDown
                      v-else
                      :size="14"
                    />
                  </span>
                  <span
                    v-if="categoryId === 'ai'"
                    class="category-icon ai-icon"
                  >
                    <Brain :size="12" />
                  </span>
                  <span
                    v-else
                    class="category-icon"
                    :style="{ color: meta.color }"
                  >
                    <component
                      :is="getCategoryIcon(categoryId)"
                      :size="12"
                    />
                  </span>
                  <span class="category-name">{{ meta.label }}</span>
                  <span class="category-count">{{ nodesByCategory.get(categoryId)?.length ?? 0 }}</span>
                </button>

                <!-- AI Load Models Button -->
                <button
                  v-if="categoryId === 'ai' && !hasLoadedModels"
                  class="ai-load-btn"
                  title="Load Local AI Models"
                  @click.stop="openAIModelManager"
                >
                  <Download :size="12" />
                  <span>Load Models</span>
                </button>
              </div>

              <!-- Category Nodes -->
              <div
                v-if="!isCategoryCollapsed(categoryId)"
                class="category-nodes"
              >
                <button
                  v-for="node in nodesByCategory.get(categoryId)"
                  :key="node.id"
                  type="button"
                  class="node-item"
                  :class="{ 'node-item--essential': isEssential(categoryId, node.id) }"
                  :style="isEssential(categoryId, node.id) ? { '--essential-color': meta.color } : undefined"
                  :aria-label="`Add ${node.name} node${isEssential(categoryId, node.id) ? ' (essential)' : ''}`"
                  :title="`Drag onto the canvas, or tap to add`"
                  @pointerdown="(e) => onItemPointerDown(e, node, meta.color)"
                  @dragstart.prevent
                  @click="onItemClick(node.id)"
                >
                  <span
                    class="node-item-color"
                    :style="{ background: meta.color }"
                  />
                  <div class="node-item-info">
                    <span class="node-item-name">
                      {{ node.name }}
                      <Star
                        v-if="isEssential(categoryId, node.id)"
                        class="node-item-star"
                        :size="11"
                        aria-hidden="true"
                      />
                    </span>
                    <span class="node-item-desc">{{ node.description }}</span>
                  </div>
                </button>
                <template v-if="categoryId === 'subflows' && ownSubflows.length">
                  <div class="own-subflows-head">
                    Your subflows
                  </div>
                  <button
                    v-for="sub in ownSubflows"
                    :key="sub.id"
                    type="button"
                    class="node-item subflow-item"
                    :aria-label="`Add a Subflow node running ${sub.name}`"
                    title="Drag onto the canvas, or tap to add: a Subflow node running this subflow"
                    @pointerdown="(e) => onItemPointerDown(e, { id: 'subflow', name: sub.name }, meta.color, subflowData(sub))"
                    @dragstart.prevent
                    @click="onItemClick('subflow', subflowData(sub))"
                  >
                    <FlowPreview
                      class="subflow-thumb"
                      :nodes="previewNodes(sub)"
                      :edges="sub.edges"
                      :get-color="previewColor"
                    />
                    <div class="node-item-info">
                      <span class="node-item-name">{{ sub.name }}</span>
                      <span class="node-item-desc">{{ sub.subflowInputs.length }} in, {{ sub.subflowOutputs.length }} out · {{ sub.nodes.length }} nodes inside</span>
                    </div>
                  </button>
                </template>
              </div>
            </div>
          </template>

          <div
            v-else
            class="no-results"
          >
            No nodes found
          </div>
        </div>
      </template>
    </div>

    <!-- Collapsed state - show expand button -->
    <button
      v-if="!uiStore.sidebarOpen"
      class="expand-btn"
      title="Expand sidebar"
      @click="uiStore.toggleSidebar"
    >
      <PanelLeft :size="18" />
    </button>
  </aside>
  <Teleport to="body">
    <div
      v-if="nodeDrag?.started"
      class="node-drag-ghost"
      :class="{ 'is-over-canvas': nodeDrag.overCanvas }"
      :style="{ transform: `translate(${nodeDrag.x + 12}px, ${nodeDrag.y + 8}px)`, borderLeftColor: nodeDrag.color }"
      aria-hidden="true"
    >
      {{ nodeDrag.name }}
    </div>
  </Teleport>
</template>

<style scoped>
.app-sidebar {
  background: var(--color-neutral-0);
  border-right: 1px solid var(--color-neutral-200);
  overflow: hidden;
  transition: width var(--transition-default);
  flex-shrink: 0;
  position: relative;
}

/* Mobile: float over the canvas instead of taking a fixed column. */
.app-sidebar.panel-overlay {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 50;
  box-shadow: 4px 0 12px rgba(0, 0, 0, 0.25);
}

.sidebar-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-width: 200px;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-200);
}

.sidebar-tabs {
  display: flex;
  gap: 2px;
}

.sidebar-tab {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-500);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.sidebar-tab:hover {
  background: var(--color-neutral-100);
  color: var(--color-neutral-700);
}

.sidebar-tab.active {
  background: var(--color-primary-100);
  color: var(--color-primary-700);
}

.sidebar-title {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-600);
}

.collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: none;
  border: none;
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: color var(--transition-fast);
}

.collapse-btn:hover {
  color: var(--color-neutral-700);
}

.expand-btn {
  position: absolute;
  top: var(--space-3);
  left: var(--space-2);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  color: var(--color-neutral-500);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.expand-btn:hover {
  background: var(--color-neutral-50);
  color: var(--color-neutral-700);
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

/* Keyboard focus keeps a visible ring on top of the border/background shift the
   base `outline: none` would otherwise strip (WCAG 2.4.7). */
.search-input:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

/* Filter Dropdown */
.filter-wrapper {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-neutral-100);
}

.filter-label {
  display: block;
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
  margin-bottom: var(--space-2);
}

.filter-select {
  width: 100%;
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
  cursor: pointer;
  color: var(--color-neutral-700);
}

.filter-select:focus {
  outline: none;
  border-color: var(--color-primary-400);
  background: var(--color-neutral-0);
}

/* Custom Select Dropdown */
.custom-select {
  position: relative;
  cursor: pointer;
}

.select-display {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  color: inherit;
  text-align: left;
  cursor: pointer;
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-50);
  transition: all var(--transition-fast);
}

.select-display:hover {
  border-color: var(--color-neutral-300);
  background: var(--color-neutral-0);
}

.select-display:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 2px;
}

.select-color {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.select-text {
  flex: 1;
  color: var(--color-neutral-700);
}

.select-arrow {
  color: var(--color-neutral-400);
  flex-shrink: 0;
}

.select-options {
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 2px;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-xs);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 100;
  max-height: 240px;
  overflow-y: auto;
}

.select-option {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  font-family: inherit;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.select-option:hover {
  background: var(--color-neutral-100);
}

.select-option:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.select-option.active {
  background: var(--color-primary-50);
  color: var(--color-primary-700);
}

.option-color {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.option-color.all-color {
  background: linear-gradient(135deg, #EF4444 0%, #F59E0B 25%, #10B981 50%, #3B82F6 75%, #8B5CF6 100%);
}

/* Node List with Collapsible Sections */
.node-list {
  flex: 1;
  overflow-y: auto;
}

.category-section {
  border-bottom: 1px solid var(--color-neutral-100);
}

.category-header-row {
  display: flex;
  align-items: center;
  background: var(--color-neutral-50);
}

.category-header-row.is-ai {
  background: linear-gradient(90deg, var(--color-neutral-50) 0%, rgba(168, 85, 247, 0.08) 100%);
}

.category-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1;
  padding: var(--space-2) var(--space-3);
  background: transparent;
  border: none;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.category-header:hover {
  background: var(--color-neutral-100);
}

.category-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  flex-shrink: 0;
}

.ai-icon {
  background: #A855F7;
  color: white;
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

.category-expand {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-neutral-400);
}

.category-name {
  flex: 1;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-700);
  text-align: left;
}

.category-count {
  font-size: 10px;
  color: var(--color-neutral-600); /* WCAG AA: neutral-400 was ~2.3:1 on the neutral-200 pill */
  background: var(--color-neutral-200);
  padding: 1px 6px;
  border-radius: 10px;
}

.category-nodes {
  padding: var(--space-1) var(--space-2);
  background: var(--color-neutral-0);
}

.node-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  font-family: inherit;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  text-align: left;
  background: transparent;
  cursor: grab;
  border-radius: var(--radius-xs);
  transition: all var(--transition-fast);
  border: 1px solid transparent;
  margin: 2px 0;
}

.node-item:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.node-item:hover {
  background: var(--color-neutral-50);
  border-color: var(--color-neutral-200);
}

.node-item:active {
  cursor: grabbing;
  background: var(--color-neutral-100);
}

/* A section's essentials: listed first, tinted with the category colour and starred (the star keeps
   them apart without relying on colour). A gap closes the group off from the rest. */
.node-item--essential {
  background: color-mix(in srgb, var(--essential-color) 10%, transparent);
  border-color: color-mix(in srgb, var(--essential-color) 35%, transparent);
}

.node-item--essential:hover {
  background: color-mix(in srgb, var(--essential-color) 16%, transparent);
  border-color: color-mix(in srgb, var(--essential-color) 55%, transparent);
}

.node-item--essential + .node-item:not(.node-item--essential) {
  margin-top: var(--space-2);
}

.node-item--essential .node-item-name {
  font-weight: var(--font-weight-semibold);
}

.node-item-star {
  display: inline-block;
  vertical-align: -1px;
  margin-left: 2px;
  color: var(--essential-color);
  fill: currentColor;
}

.node-item-color {
  width: 3px;
  height: 100%;
  min-height: 32px;
  border-radius: 1px;
  flex-shrink: 0;
}

.node-item-info {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.node-item-name {
  font-weight: var(--font-weight-medium);
  color: var(--color-neutral-800);
}

.node-item-desc {
  font-size: 10px;
  color: var(--color-neutral-500);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.no-results {
  padding: var(--space-4);
  text-align: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
}
</style>

<style>
/* Global while a sidebar node is being dragged (pointer-driven; see onItemPointerDown). */
body.latch-node-dragging,
body.latch-node-dragging * {
  cursor: grabbing !important;
  user-select: none !important;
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
