<script setup lang="ts">
/** The panel on the right: the inspected node's properties and what it's for, and the debugger. */
import { computed, ref, watch, type Component } from 'vue'
import { Bug, Info, Settings, X } from '@lucide/vue'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import DebugPanel from '@/components/debug/DebugPanel.vue'
import NodeInfo from '@/components/properties/NodeInfo.vue'
import NodeProperties from '@/components/properties/NodeProperties.vue'

const uiStore = useUIStore()
const flowsStore = useFlowsStore()
const nodesStore = useNodesStore()

type PanelTab = 'properties' | 'info' | 'debug'
const TABS: ReadonlyArray<{ id: PanelTab; label: string; icon: Component }> = [
  { id: 'properties', label: 'Properties', icon: Settings },
  { id: 'info', label: 'Info', icon: Info },
  { id: 'debug', label: 'Debug', icon: Bug },
]
const activeTab = ref<PanelTab>('properties')

const node = computed(() => flowsStore.activeFlow?.nodes.find((n) => n.id === uiStore.inspectedNode) ?? null)
const definition = computed(() => (node.value && nodesStore.getDefinition(node.value.data?.nodeType as string)) ?? null)

/** The very first node a person inspects opens on Info, so they find it's there; the rest on Properties. */
const INFO_TAB_SEEN_KEY = 'latch_info_tab_seen'
function firstEver(): boolean {
  try {
    if (localStorage.getItem(INFO_TAB_SEEN_KEY)) return false
    localStorage.setItem(INFO_TAB_SEEN_KEY, 'true')
    return true
  } catch {
    return false // it couldn't be remembered (Safari's private mode), so it would be every time
  }
}

/** The palette is searching for a node that Info named: it stops once no node is inspected. */
const searching = ref(false)
function find(type: string): void {
  const name = nodesStore.getDefinition(type)?.name
  if (!name) return
  nodesStore.setSearchQuery(name)
  searching.value = true
}

watch(() => uiStore.inspectedNode, (id) => {
  if (id) {
    activeTab.value = firstEver() ? 'info' : 'properties'
  } else if (searching.value) {
    nodesStore.setSearchQuery('')
    searching.value = false
  }
})

const panelStyle = computed(() => ({
  width: !uiStore.propertiesPanelOpen
    ? '0px'
    : uiStore.isMobile
      ? 'min(92vw, 360px)'
      : `${uiStore.propertiesPanelWidth}px`,
}))
</script>

<template>
  <aside
    class="properties-panel"
    :class="{ 'panel-overlay': uiStore.isMobile && uiStore.propertiesPanelOpen }"
    :style="panelStyle"
  >
    <div
      v-if="uiStore.propertiesPanelOpen"
      class="panel-content"
    >
      <div class="panel-header">
        <div class="panel-tabs">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            class="panel-tab"
            :class="{ active: activeTab === tab.id }"
            :aria-pressed="activeTab === tab.id"
            @click="activeTab = tab.id"
          >
            <component
              :is="tab.icon"
              :size="14"
            />
            <span>{{ tab.label }}</span>
          </button>
        </div>
        <button
          class="close-btn"
          aria-label="Close the panel"
          @click="uiStore.closePropertiesPanel"
        >
          <X :size="16" />
        </button>
      </div>

      <DebugPanel v-if="activeTab === 'debug'" />
      <p
        v-else-if="!node || (activeTab === 'info' && !definition)"
        class="empty-state"
      >
        Select a node to view {{ activeTab }}
      </p>
      <NodeProperties
        v-else-if="activeTab === 'properties'"
        :key="node.id"
        :node="node"
        :definition="definition"
      />
      <NodeInfo
        v-else-if="definition?.info"
        :info="definition.info"
        @find="find"
      />
      <p
        v-else
        class="empty-state"
      >
        No additional info available for this node.
      </p>
    </div>
  </aside>
</template>

<style scoped>
.properties-panel {
  background: var(--color-neutral-50);
  border-left: 1px solid var(--color-neutral-200);
  overflow: hidden;
  transition: width var(--transition-default);
  flex-shrink: 0;
  position: relative;
}

.properties-panel.panel-overlay {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  z-index: 50;
  box-shadow: -4px 0 12px rgba(0, 0, 0, 0.25);
}

.panel-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--color-neutral-0);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2) var(--space-3);
  background: var(--color-neutral-50);
  border-bottom: 1px solid var(--color-neutral-200);
  gap: var(--space-2);
}

.panel-tabs {
  display: flex;
  gap: var(--space-1);
}

.panel-tab {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.panel-tab:hover {
  color: var(--color-neutral-700);
  background: var(--color-neutral-100);
}

.panel-tab.active {
  color: var(--color-primary-600);
  background: var(--color-primary-50);
}

.close-btn {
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

.close-btn:hover {
  color: var(--color-neutral-700);
}

.empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-neutral-400);
  font-size: var(--font-size-sm);
  padding: var(--space-4);
  text-align: center;
}
</style>
