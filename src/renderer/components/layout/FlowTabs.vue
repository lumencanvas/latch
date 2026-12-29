<script setup lang="ts">
/** The open flows, as tabs. A closed one lives on in the library (the sidebar's Flows). */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Plus, Share2, X } from '@lucide/vue'
import { useFlowLibrary } from '@/composables/useFlowLibrary'
import { useFlowsStore } from '@/stores/flows'
import FlowMenu from '@/components/flows/FlowMenu.vue'
import { atPointer, below, underButton, type MenuPlace } from '@/components/menus/menu'
import NameDialog from '@/components/modals/NameDialog.vue'

const flows = useFlowsStore()
const lib = useFlowLibrary()
const openFlows = computed(() => flows.openFlows)

// The one tab Tab reaches: the active flow's, or the first while a subflow, which has none, is edited.
const reachable = computed(() => (openFlows.value.find((f) => f.id === flows.activeFlowId) ?? openFlows.value[0])?.id)

const menu = ref<{ id: string; at: MenuPlace; sharing?: boolean } | null>(null)
function toggleShare(event: MouseEvent): void {
  const id = flows.activeFlowId
  menu.value = menu.value?.sharing || !id ? null : { id, at: underButton(event), sharing: true }
}

const renaming = ref<{ id: string; name: string } | null>(null)
function startRename(id: string): void {
  renaming.value = { id, name: flows.getFlowById(id)?.name ?? '' }
}
function rename(): void {
  if (renaming.value) void lib.renameFlow(renaming.value.id, renaming.value.name)
  renaming.value = null
}

const strip = useTemplateRef('strip')
// A tab that goes takes the focus with it: the one shown now gets it.
watch(() => openFlows.value.length, (now, before) => {
  if (now < before && strip.value?.contains(document.activeElement)) {
    void nextTick(() => strip.value?.querySelector<HTMLElement>('[tabindex="0"]')?.focus())
  }
})

function onKeydown(event: KeyboardEvent, id: string): void {
  const tab = event.currentTarget as HTMLElement
  const go = (to?: Element | null) => {
    if (!(to instanceof HTMLElement)) return
    flows.setActiveFlow(to.dataset.flowId!)
    to.focus()
  }
  const keys: Record<string, () => void> = {
    Enter: () => flows.setActiveFlow(id),
    ' ': () => flows.setActiveFlow(id),
    ArrowRight: () => go(tab.nextElementSibling),
    ArrowLeft: () => go(tab.previousElementSibling),
    Home: () => go(strip.value?.firstElementChild),
    End: () => go(strip.value?.lastElementChild),
    F2: () => startRename(id),
    Delete: () => void lib.closeFlow(id),
    Backspace: () => void lib.closeFlow(id),
    ContextMenu: () => { menu.value = { id, at: below(tab) } },
  }
  const action = event.key === 'F10' && event.shiftKey ? keys.ContextMenu : keys[event.key]
  if (!action) return
  event.preventDefault()
  action()
}
</script>

<template>
  <div class="flow-tabs">
    <!-- Each tab controls the canvas (`#flow-canvas-panel`), which isn't a tabpanel: an element has
         one role, and the canvas is an application with a label of its own. -->
    <div
      ref="strip"
      class="tabs-container"
      role="tablist"
      aria-label="Open flows"
    >
      <div
        v-for="flow in openFlows"
        :key="flow.id"
        :data-flow-id="flow.id"
        class="flow-tab"
        :class="{ active: flow.id === flows.activeFlowId }"
        role="tab"
        :aria-selected="flow.id === flows.activeFlowId"
        aria-controls="flow-canvas-panel"
        :tabindex="flow.id === reachable ? 0 : -1"
        @click="flows.setActiveFlow(flow.id)"
        @dblclick="startRename(flow.id)"
        @contextmenu.prevent.stop="menu = { id: flow.id, at: atPointer($event) }"
        @keydown="onKeydown($event, flow.id)"
      >
        <span class="tab-name">
          {{ flow.name }}
          <span
            v-if="flow.dirty"
            class="dirty-dot"
          >*</span>
        </span>
        <button
          class="close-btn"
          tabindex="-1"
          :aria-label="`Close ${flow.name} (it stays in your Flows library)`"
          title="Close tab (the flow stays in your Flows library)"
          @click.stop="lib.closeFlow(flow.id)"
        >
          <X :size="12" />
        </button>
      </div>
    </div>

    <button
      class="new-tab-btn"
      title="New Flow"
      @click="lib.newFlow()"
    >
      <Plus :size="16" />
    </button>

    <button
      v-if="flows.activeFlowId"
      type="button"
      class="share-btn"
      title="Export or share this flow: a file, a link, or an app of its own"
      aria-haspopup="menu"
      :aria-expanded="!!menu?.sharing"
      @click="toggleShare"
    >
      <Share2
        :size="14"
        aria-hidden="true"
      />
      Share
    </button>

    <FlowMenu
      :flow-id="menu?.id ?? null"
      :at="menu?.at ?? null"
      :sharing="menu?.sharing"
      @close="menu = null"
      @rename="startRename"
    />
    <NameDialog
      :open="!!renaming"
      title="Rename flow"
      label="Flow name"
      action="Rename"
      :name="renaming?.name ?? ''"
      @update:name="renaming && (renaming.name = $event)"
      @confirm="rename"
      @cancel="renaming = null"
    />
  </div>
</template>

<style scoped>
.flow-tabs {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: 32px;
  padding: 0 var(--space-2);
  background: var(--color-neutral-900);
  border-bottom: 1px solid var(--color-neutral-700);
}

.tabs-container {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  /* Size to the tabs so the new-tab button sits right after them, not at the far
     end of the row; still shrinks + scrolls when the tabs overflow. */
  flex: 0 1 auto;
  min-width: 0;
  scrollbar-width: none;
}

.tabs-container::-webkit-scrollbar {
  display: none;
}

.flow-tab {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-400);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
  max-width: 160px;
}

.flow-tab:hover {
  color: var(--color-neutral-200);
  background: var(--color-neutral-800);
}

.flow-tab.active {
  color: var(--color-neutral-0);
  background: var(--color-neutral-700);
}

.flow-tab:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: -2px;
}

.tab-name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dirty-dot {
  color: var(--color-warning);
  margin-left: 2px;
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-xs);
  color: var(--color-neutral-500);
  cursor: pointer;
  opacity: 0;
  transition: all 0.1s ease;
}

.flow-tab:hover .close-btn,
.flow-tab:focus-within .close-btn {
  opacity: 1;
}

.close-btn:hover {
  background: var(--color-neutral-600);
  color: var(--color-neutral-200);
}

.share-btn {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: var(--space-1);
  height: 24px;
  margin-left: auto;
  padding: 0 var(--space-2);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-neutral-300);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.share-btn:hover,
.share-btn[aria-expanded='true'] {
  background: var(--color-neutral-700);
  color: var(--color-neutral-0);
}

.new-tab-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-neutral-400);
  cursor: pointer;
  transition: all 0.15s ease;
}

.new-tab-btn:hover {
  background: var(--color-neutral-700);
  color: var(--color-neutral-200);
}
</style>
