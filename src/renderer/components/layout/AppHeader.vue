<script setup lang="ts">
/** The bar over both views: the open flow, playing it, the view to see it in, and the rest of the app. */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { PanelLeft, PanelLeftClose, PanelRight, PanelRightClose } from '@lucide/vue'
import LatchLogo from '@/components/branding/LatchLogo.vue'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { isElectron } from '@/utils/platform'
import HeaderActions from './HeaderActions.vue'
import HeaderPlayback from './HeaderPlayback.vue'
import HeaderViews from './HeaderViews.vue'

const route = useRoute()
const flows = useFlowsStore()
const ui = useUIStore()

const inEditor = computed(() => route.name === 'editor')
/** A Mac's window buttons lie over the left end of it. */
const underWindowButtons = isElectron() && window.electronAPI?.platform === 'darwin'
</script>

<template>
  <header
    class="app-header"
    :class="{ 'mac-electron': underWindowButtons }"
  >
    <div class="header-left">
      <button
        v-if="inEditor"
        type="button"
        class="btn btn-icon btn-ghost panel-toggle"
        :title="ui.sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'"
        :aria-label="ui.sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'"
        @click="ui.toggleSidebar()"
      >
        <PanelLeftClose v-if="ui.sidebarOpen" />
        <PanelLeft v-else />
      </button>

      <div class="brand">
        <LatchLogo
          :size="24"
          variant="dark"
          class="brand-icon"
        />
        <span class="brand-title">LATCH</span>
      </div>

      <span class="header-divider" />

      <span
        class="flow-name"
        :title="flows.activeFlow?.name"
      >
        {{ flows.activeFlow?.name ?? 'No Flow' }}
        <span
          v-if="flows.hasUnsavedChanges"
          class="unsaved"
          title="Not saved yet"
        >*</span>
      </span>
    </div>

    <div class="header-center">
      <HeaderPlayback />
      <span class="header-divider" />
      <HeaderViews />
    </div>

    <div class="header-right">
      <template v-if="inEditor">
        <button
          type="button"
          class="btn btn-icon btn-ghost panel-toggle"
          :title="ui.propertiesPanelOpen ? 'Hide properties' : 'Show properties'"
          :aria-label="ui.propertiesPanelOpen ? 'Hide properties' : 'Show properties'"
          @click="ui.togglePropertiesPanel()"
        >
          <PanelRightClose v-if="ui.propertiesPanelOpen" />
          <PanelRight v-else />
        </button>
        <span class="header-divider" />
      </template>
      <HeaderActions :editor="inEditor" />
    </div>
  </header>
</template>

<style scoped>
.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: var(--space-4);
  height: var(--header-height);
  padding: 0 var(--space-4);
  background: var(--color-neutral-800);
  color: var(--color-neutral-0);
  -webkit-app-region: drag;
}

.app-header :deep(button),
.app-header :deep(a),
.app-header :deep(input),
.app-header :deep(select) {
  -webkit-app-region: no-drag;
}

.app-header.mac-electron {
  padding-left: 80px;
}

.header-left,
.header-center,
.header-right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

/* A long flow name is cut short; it doesn't push the right side off the screen. */
.header-left {
  flex: 1;
  min-width: 0;
}

.header-right {
  flex: 1;
  justify-content: flex-end;
}

.app-header :deep(.header-divider) {
  width: 1px;
  height: 20px;
  margin: 0 var(--space-2);
  background: var(--color-neutral-600);
}

.panel-toggle {
  color: var(--color-neutral-400);
}

.panel-toggle:hover {
  background: var(--color-neutral-700);
  color: var(--color-neutral-0);
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.brand-icon {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
}

.brand-title {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.flow-name {
  min-width: 0;
  max-width: 220px;
  overflow: hidden;
  color: var(--color-neutral-300);
  font-size: var(--font-size-sm);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.unsaved {
  margin-left: var(--space-1);
  color: var(--color-warning);
}

/* As it narrows, the version and the labels go first, then the brand's name and the flow's; on a phone
   the icons fold into More, then undo and redo go. Play, Stop, the views and Examples always stay. Each
   part has its own rules for this.
   They measure the header, not the window: on a Mac the desktop app has 80px less room in the same
   window, and by the window its right end ran off the screen. */
.app-header {
  container: app-header / inline-size;
}

@container app-header (max-width: 1360px) {
  .flow-name { max-width: 140px; }
}

@container app-header (max-width: 1108px) {
  .brand-title,
  .flow-name,
  .header-left .header-divider { display: none; }
}

@container app-header (max-width: 868px) {
  .header-center :deep(.header-divider),
  .header-right :deep(.header-divider) { display: none; }
}

@container app-header (max-width: 624px) {
  .header-left,
  .header-right { flex: 0 1 auto; }
}

@container app-header (max-width: 392px) {
  .header-left,
  .header-center,
  .header-right { gap: 2px; }
}

/* A container's own spacing can't go by its own size: these go by the window (a phone's, which the
   desktop app never is). */
@media (max-width: 900px) {
  .app-header { gap: var(--space-2); }
}

@media (max-width: 640px) {
  .app-header { padding: 0 var(--space-2); }
}

@media (max-width: 400px) {
  .app-header { gap: var(--space-1); padding: 0 var(--space-1); }
}
</style>
