<script setup lang="ts">
/** The sidebar: five tabs, each a panel of its own. The open one is in the UI store, so a menu can open it. */
import { computed, ref } from 'vue'
import { Blocks, FolderOpen, PanelLeft, PanelLeftClose, Plug, SlidersHorizontal, Workflow } from '@lucide/vue'
import AssetBrowser from '@/components/assets/AssetBrowser.vue'
import ConnectionSidebar from '@/components/connections/ConnectionSidebar.vue'
import MappingsPanel from '@/components/controls/MappingsPanel.vue'
import FlowLibrary from '@/components/flows/FlowLibrary.vue'
import NodePalette from '@/components/palette/NodePalette.vue'
import { useConnectionsStore } from '@/stores/connections'
import { useUIStore } from '@/stores/ui'

const ui = useUIStore()
const connections = useConnectionsStore()

const TABS = [
  { id: 'nodes', label: 'Nodes', icon: Blocks },
  { id: 'flows', label: 'Flows', icon: Workflow },
  { id: 'assets', label: 'Assets', icon: FolderOpen },
  { id: 'connections', label: 'Links', icon: Plug },
  { id: 'mappings', label: 'Mappings', icon: SlidersHorizontal },
] as const

/** The palette's open sections, here so they stay open while another tab is looked at. */
const openSections = ref(new Set<string>())
function toggleSection(category: string): void {
  if (!openSections.value.delete(category)) openSections.value.add(category)
}

const width = computed(() => {
  if (!ui.sidebarOpen) return '0px'
  return ui.isMobile ? 'min(86vw, 300px)' : `${ui.sidebarWidth}px`
})

function openConnection(id: string): void {
  connections.selectConnection(id)
  connections.openModal()
}
</script>

<template>
  <aside
    class="app-sidebar"
    :class="{ 'panel-overlay': ui.isMobile && ui.sidebarOpen }"
    :style="{ width }"
  >
    <div
      v-if="ui.sidebarOpen"
      class="sidebar-content"
    >
      <div class="sidebar-header">
        <div
          class="sidebar-tabs"
          role="tablist"
        >
          <!-- Only the open tab shows its name, so five fit. -->
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            class="sidebar-tab"
            role="tab"
            :aria-selected="ui.sidebarTab === t.id"
            :class="{ active: ui.sidebarTab === t.id }"
            :title="t.label"
            :aria-label="t.label"
            @click="ui.sidebarTab = t.id"
          >
            <component
              :is="t.icon"
              :size="14"
            />
            <span v-if="ui.sidebarTab === t.id">{{ t.label }}</span>
          </button>
        </div>
        <button
          type="button"
          class="collapse-btn"
          title="Collapse sidebar"
          @click="ui.toggleSidebar"
        >
          <PanelLeftClose :size="16" />
        </button>
      </div>

      <FlowLibrary v-if="ui.sidebarTab === 'flows'" />
      <AssetBrowser v-else-if="ui.sidebarTab === 'assets'" />
      <MappingsPanel v-else-if="ui.sidebarTab === 'mappings'" />
      <ConnectionSidebar
        v-else-if="ui.sidebarTab === 'connections'"
        @open-manager="connections.startCreate()"
        @select-connection="openConnection"
      />
      <NodePalette
        v-else
        :open="openSections"
        @toggle="toggleSection"
      />
    </div>

    <button
      v-else
      type="button"
      class="expand-btn"
      title="Expand sidebar"
      @click="ui.toggleSidebar"
    >
      <PanelLeft :size="18" />
    </button>
  </aside>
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
</style>
