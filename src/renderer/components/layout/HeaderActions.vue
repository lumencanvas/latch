<script setup lang="ts">
/**
 * The header's right side: the AI models, your flows, the examples and an agent's access, then the rest
 * of what the app has. Where the rest doesn't fit it's in the More menu, from the same list.
 */
import { computed, ref, type Component } from 'vue'
import { Bluetooth, Boxes, Brain, GraduationCap, HelpCircle, MoreHorizontal, Plug, Save, Workflow } from '@lucide/vue'
import AgentAccessMenu from '@/components/agent/AgentAccessMenu.vue'
import { underButton, type MenuItem, type MenuPlace } from '@/components/menus/menu'
import PopupMenu from '@/components/menus/PopupMenu.vue'
import { useSaveAll } from '@/composables/useSaveAll'
import { useServiceState } from '@/composables/useServiceState'
import { aiInference } from '@/services/ai/AIInference'
import { useConnectionsStore } from '@/stores/connections'
import { useUIStore } from '@/stores/ui'
import { Github } from '@/utils/githubIcon'
import { shortcut } from '@/utils/platform'
import { APP_VERSION } from '@/version'

/** `editor`: the editor is the view that's open, and the sidebar with it. */
const props = defineProps<{ editor: boolean }>()

const ui = useUIStore()
const connections = useConnectionsStore()
const { saveAll } = useSaveAll()
const modelsLoaded = useServiceState(aiInference, () => aiInference.listModelInfo().some(([, m]) => m.state === 'ready'))

const flowsShown = computed(() => props.editor && ui.sidebarOpen && ui.sidebarTab === 'flows')
/** Shows the library, or closes the sidebar when that's what it shows. */
function toggleFlows(): void {
  if (flowsShown.value) ui.toggleSidebar()
  else ui.openSidebarTab('flows')
}

interface Action { label: string; title?: string; icon: Component; run: () => unknown }
/** In two groups, with a line between them. */
const actions: Action[][] = [
  [
    { label: 'Connection Manager', icon: Plug, run: () => connections.openModal() },
    { label: 'Bluetooth devices', icon: Bluetooth, run: () => ui.openBluetoothDeviceManager() },
  ],
  [
    { label: 'Save all flows', title: `Save all flows (${shortcut('S')})`, icon: Save, run: saveAll },
    { label: 'Node Explorer', icon: Boxes, run: () => ui.openNodeExplorer('nodes') },
    { label: 'Help and shortcuts', title: 'Help and shortcuts (?)', icon: HelpCircle, run: () => ui.openHelp() },
    { label: 'LATCH on GitHub', icon: Github, run: () => window.open('https://github.com/lumencanvas/latch', '_blank') },
  ],
]

const more = ref<MenuPlace | null>(null)
/** The narrowest header has no room for the first two either. */
const moreItems: MenuItem[][] = [
  [
    { label: 'AI models', icon: Brain, run: () => ui.openAIModelManager() },
    { label: 'Your flows', icon: Workflow, run: () => ui.openSidebarTab('flows') },
  ],
  ...actions.map((group) => group.map(({ label, icon, run }) => ({ label, icon, run }))),
]
</script>

<template>
  <button
    type="button"
    class="btn models"
    :class="modelsLoaded ? 'btn-icon loaded' : 'load'"
    :title="modelsLoaded ? 'AI models' : 'Load AI models that run on this computer'"
    :aria-label="modelsLoaded ? 'AI models' : undefined"
    @click="ui.openAIModelManager()"
  >
    <Brain :size="modelsLoaded ? undefined : 16" />
    <span
      v-if="!modelsLoaded"
      class="load-label"
    >Load Local AI</span>
  </button>

  <button
    type="button"
    class="btn btn-ghost labelled flows"
    :class="{ active: flowsShown }"
    :aria-pressed="flowsShown"
    title="Your flows: open, import, export, share or paste a flow"
    aria-label="Your flows"
    @click="toggleFlows"
  >
    <Workflow />
    <span class="label">Flows</span>
  </button>
  <button
    type="button"
    class="btn btn-ghost labelled"
    title="Example flows: ready-made patches to open and remix"
    aria-label="Example flows"
    @click="ui.openNodeExplorer('snippets')"
  >
    <GraduationCap />
    <span class="label">Examples</span>
  </button>

  <AgentAccessMenu />

  <div class="rest">
    <template
      v-for="(group, i) in actions"
      :key="i"
    >
      <span
        v-if="i"
        class="header-divider"
      />
      <button
        v-for="action in group"
        :key="action.label"
        type="button"
        class="btn btn-icon btn-ghost"
        :class="{ connected: action.icon === Plug && connections.connections.length > 0 }"
        :title="action.title ?? action.label"
        :aria-label="action.label"
        @click="action.run()"
      >
        <component :is="action.icon" />
      </button>
    </template>
    <span class="version">v{{ APP_VERSION }}</span>
  </div>

  <div class="more">
    <button
      type="button"
      class="btn btn-icon btn-ghost"
      title="More"
      aria-label="More actions"
      aria-haspopup="menu"
      :aria-expanded="!!more"
      @click="more = more ? null : underButton($event)"
    >
      <MoreHorizontal />
    </button>
    <PopupMenu
      :at="more"
      label="More actions"
      :groups="moreItems"
      @close="more = null"
    >
      <template #footer>
        <p class="more-version">
          LATCH v{{ APP_VERSION }}
        </p>
      </template>
    </PopupMenu>
  </div>
</template>

<style scoped>
.btn-ghost {
  color: var(--color-neutral-400);
}

.btn-ghost:hover {
  background: var(--color-neutral-700);
  color: var(--color-neutral-0);
}

.labelled {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-1) var(--space-2);
  font-size: var(--font-size-xs);
  letter-spacing: var(--letter-spacing-wide);
  text-transform: uppercase;
}

.labelled svg {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
}

.flows.active {
  background: var(--color-primary-100);
  color: var(--color-primary-700);
}

.load {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: #A855F7;
  color: white;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.load:hover {
  background: #9333EA;
}

.loaded {
  color: #A855F7;
}

.loaded:hover {
  background: var(--color-neutral-700);
  color: #C084FC;
}

.rest {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.rest .connected {
  color: #818CF8;
}

.version {
  margin-left: var(--space-1);
  color: var(--color-neutral-300);
  font-size: var(--font-size-xs);
}

.more {
  display: none;
}

.more-version {
  margin: var(--space-1) 0 0;
  padding: var(--space-2) var(--space-3) var(--space-1);
  border-top: 1px solid var(--color-neutral-200);
  color: var(--color-neutral-500);
}

/* What goes first as the header narrows is in AppHeader's comment. */
@container app-header (max-width: 1408px) {
  .version,
  .rest .header-divider { display: none; }
  .rest { gap: var(--space-1); }
}

@container app-header (max-width: 1360px) {
  .load-label { display: none; }
}

@container app-header (max-width: 1108px) {
  .label { display: none; }
}

@container app-header (max-width: 736px) {
  .rest { display: none; }
  .more { display: block; }
}

/* Both are in the More menu. */
@container app-header (max-width: 464px) {
  .models,
  .flows { display: none; }
}
</style>
