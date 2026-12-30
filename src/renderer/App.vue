<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PanelLeft, PanelRight } from '@lucide/vue'
import { useUIStore } from './stores/ui'
import { usePresetsStore } from '@/stores/presets'
import { useBindingsStore } from '@/stores/bindings'
import { useMotionsStore } from '@/stores/motions'
import { useRemoteStore } from '@/stores/remote'
import { useFlowsStore } from './stores/flows'
import { isElectron } from './utils/platform'
import AppHeader from './components/layout/AppHeader.vue'
import FlowTabs from './components/layout/FlowTabs.vue'
import AppSidebar from './components/layout/AppSidebar.vue'
import PropertiesPanel from './components/layout/PropertiesPanel.vue'
import StatusBar from './components/layout/StatusBar.vue'
import ShaderEditorModal from './components/modals/ShaderEditorModal.vue'
import CodeEditorModal from './components/modals/CodeEditorModal.vue'
import AIModelManagerModal from './components/modals/AIModelManagerModal.vue'
import ConnectionManagerModal from './components/connections/ConnectionManagerModal.vue'
import NodeExplorerModal from './components/modals/NodeExplorerModal.vue'
import BluetoothDeviceManagerModal from './components/modals/BluetoothDeviceManagerModal.vue'
import HelpModal from './components/modals/HelpModal.vue'
import CustomNodes from './components/customNodes/CustomNodes.vue'
import ImportTrustModal from './components/modals/ImportTrustModal.vue'
import ExportSecretsModal from './components/modals/ExportSecretsModal.vue'
import AgentConsentModal from './components/agent/AgentConsentModal.vue'
import AskModal from './components/modals/AskModal.vue'
import RuntimeStatus from './components/layout/RuntimeStatus.vue'
import ElectronDeviceChooser from './components/modals/ElectronDeviceChooser.vue'
import LoadingScreen from './components/branding/LoadingScreen.vue'
import NotificationToasts from './components/layout/NotificationToasts.vue'
import ControlBindMenu from './components/controls/ControlBindMenu.vue'
import PhoneAsks from './components/controlPanel/PhoneAsks.vue'
import { provideExecutionControls } from './composables/useExecutionControls'
import { usePersistence } from './composables/usePersistence'
import { openLinkedExample } from '@/composables/exampleLink'
import { useSaveAll } from './composables/useSaveAll'
import { onAppChunkFailure } from './services/appUpdate'
import { watchDesktopUpdates, type UpdateWatch } from './services/desktopUpdates'
import { watchKiosk } from './services/kiosk'
import { useRuntimeStore } from './stores/runtime'
import { useExecutionEngine } from './composables/useExecutionEngine'
import { playRequestFor } from './composables/useNativePlayer'
import { installAgentTools } from './services/agentTools'
import { initializeNodeRegistry } from './registry'
import { getCustomNodeLoader } from './services/customNodes'
import { aiInference } from './services/ai/AIInference'

const route = useRoute()
const router = useRouter()
const uiStore = useUIStore()
// Scenes for the Scene Morph node, which can't reach the stores itself (2.3).
usePresetsStore().connect()
// MIDI and key mappings (2.4): applied in every view, for the active flow.
onUnmounted(useBindingsStore().start())
onUnmounted(useMotionsStore().start())
const flowsStore = useFlowsStore()
// Subflow instances carry their subflow's ports; keep them in step however the ports change
// (editing the subflow, a load, an import, another tab), and say so when wires had to go.
watch(() => flowsStore.subflowPortsSignature, () => {
  const { pruned } = flowsStore.syncSubflowInstances()
  if (pruned) uiStore.notify(`${pruned} wire${pruned > 1 ? 's' : ''} to a subflow port that no longer exists ${pruned > 1 ? 'were' : 'was'} removed.`, 'warning')
}, { immediate: true })
const { initialize, isLoading, saveDirtyFlows } = usePersistence()
const { onKeydown: onSaveKey } = useSaveAll()

// Guard against losing unsaved edits on reload/close/crash. Autosave is debounced
// 2s, so recent edits may not have reached IndexedDB yet. Fire a best-effort flush
// (async — may not finish) and prompt the user; the prompt is the real protection.
function handleBeforeUnload(e: BeforeUnloadEvent) {
  // Web only: in Electron, cancelling unload can prevent the window from ever
  // closing (there are almost always unsaved changes). Desktop relies on autosave
  // + the explicit Save instead.
  if (isElectron() || !flowsStore.hasUnsavedChanges) return
  void saveDirtyFlows()
  e.preventDefault()
  e.returnValue = ''
}

/** The update notice's Reload: save first. If saving fails, the unload check above still asks. */
async function reloadAfterSaving(): Promise<void> {
  await saveDirtyFlows().catch(() => false)
  window.location.reload()
}

let stopWatchingUpdates: (() => void) | null = null
let desktopUpdates: UpdateWatch | null = null
let stopWatchingPerform: (() => void) | null = null
let stopKiosk: (() => void) | null = null

// Initialize execution engine at app level so controls are available to all components
const executionEngine = useExecutionEngine()

// Provide execution controls to all child components
provideExecutionControls(executionEngine)

// Someone playing from a phone isn't looking at this window: hidden, it plays on while they're in.
const remote = useRemoteStore()
let releaseForPhones: (() => void) | null = null
watch(() => remote.phones.some((p) => p.state === 'in'), (playing) => {
  releaseForPhones?.()
  releaseForPhones = playing ? executionEngine.engine.keepAwake('phone remote') : null
})
onUnmounted(() => releaseForPhones?.())

// Node catalog first: the Controls view and agent tools need it even on a direct /controls load.
initializeNodeRegistry()

// AI agent tools (WebMCP), on every route: registered only while the person has agent access on.
const uninstallAgentTools = installAgentTools({ execution: executionEngine })
onUnmounted(uninstallAgentTools)

// A node to add or an example to open, asked for from the Control Panel: only the editor can.
watch(() => uiStore.editorAsks, () => { if (route.name !== 'editor') void router.push({ name: 'editor' }) })

const isInitialized = ref(false)
const isRouterReady = ref(false)

// Check if we're in the editor view
// Default to true when route is not yet resolved (since '/' is the editor route)
const isEditorView = computed(() => {
  if (!isRouterReady.value) return true // Default to editor view before router resolves
  return route.name === 'editor' || route.name === undefined || route.name === null
})

const appClasses = computed(() => ({
  'app': true,
  'sidebar-collapsed': !uiStore.sidebarOpen,
  'control-panel-mode': route.name === 'controls',
  'is-mobile': uiStore.isMobile,
}))

// Mobile breakpoint: below this, panels become overlay drawers and default closed.
let breakpointMql: MediaQueryList | null = null
function onBreakpointChange() {
  uiStore.setIsMobile(breakpointMql ? breakpointMql.matches : false)
}

function closePanels() {
  uiStore.sidebarOpen = false
  uiStore.propertiesPanelOpen = false
}

onMounted(async () => {
  // Set up the responsive breakpoint immediately (before the async router wait).
  if (typeof window !== 'undefined' && window.matchMedia) {
    breakpointMql = window.matchMedia('(max-width: 768px)')
    onBreakpointChange()
    breakpointMql.addEventListener('change', onBreakpointChange)
  }

  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('keydown', onSaveKey)

  // LATCH was deployed while this tab was open: parts it hasn't loaded yet are gone. Say so, with
  // Reload; never reload by itself, since the tab may hold work.
  stopWatchingUpdates = onAppChunkFailure((kind) => {
    const reload = { label: 'Reload', run: reloadAfterSaving }
    if (kind === 'updated') uiStore.notify('LATCH was updated. Reload to use the new version; your changes are saved first.', 'info', 0, reload)
    else uiStore.notify("Part of LATCH didn't load. Check your connection, then reload.", 'warning', 0, reload)
  })

  // Desktop: a newer release. macOS restarts into it once downloaded, only if saving worked;
  // Windows and Linux open its page. Never by itself, and not over a performance (it waits).
  desktopUpdates = watchDesktopUpdates((notice, run) => uiStore.notify(notice.message, 'info', 0, { label: notice.label, run }), {
    busy: () => uiStore.performOutputId !== null,
    save: saveDirtyFlows,
    unsaved: () => uiStore.notify("Your changes couldn't be saved, so LATCH didn't restart. Save your flows, then try again.", 'warning', 0),
  })
  stopWatchingPerform = watch(
    () => uiStore.performOutputId,
    (id) => {
      if (id === null) desktopUpdates?.idle()
    },
  )

  // Wait for router to be ready before rendering route-dependent content
  await router.isReady()
  isRouterReady.value = true

  // Before the flows, which may use them, and whatever view opens first.
  await getCustomNodeLoader().initialize().catch((error) => console.error('Failed to load custom nodes:', error))

  try {
    await initialize()
  } catch (error) {
    console.error('Failed to initialize persistence:', error)
  } finally {
    isInitialized.value = true
  }
  await openLinkedExample(router)

  // Desktop kiosk mode: play the kiosk flow with its output alone (main runs the window and the
  // watchdog). After the library has loaded, so the flow can be found by id or name.
  const runtimeStore = useRuntimeStore()
  stopKiosk = watchKiosk({
    flows: () => flowsStore.flows,
    open: (id) => flowsStore.openFlow(id),
    play: () => executionEngine.start(),
    request: playRequestFor,
    frameCount: () => runtimeStore.frameCount,
    perform: (outputId) => {
      uiStore.kiosk = true
      if (outputId) uiStore.startPerform(outputId)
      void router.push('/controls')
    },
    leave: (why) => {
      uiStore.kiosk = false
      if (uiStore.performOutputId) uiStore.endPerform()
      void router.push('/')
      if (why) uiStore.notify(why, 'warning', 0)
    },
  })

  // Load AI settings and auto-load any configured models
  // This runs in the background and doesn't block app initialization
  aiInference.loadSettingsFromStorage().then(() => {
    aiInference.autoLoadModels(() => {
      // progress callback (silent)
    }).catch(error => {
      console.error('[AI Auto-load] Failed:', error)
    })
  })
})

onUnmounted(() => {
  breakpointMql?.removeEventListener('change', onBreakpointChange)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.removeEventListener('keydown', onSaveKey)
  stopWatchingUpdates?.()
  desktopUpdates?.stop()
  stopWatchingPerform?.()
  stopKiosk?.()
})
</script>

<template>
  <div :class="appClasses">
    <!-- Animated loading screen on app launch -->
    <LoadingScreen />

    <!-- Transient toast notifications (import results, etc.) -->
    <NotificationToasts />
    <ControlBindMenu />
    <PhoneAsks />

    <!-- Electron-only Web Bluetooth / Web Serial device picker -->
    <ElectronDeviceChooser />

    <!-- Old loading overlay for data loading -->
    <div
      v-if="!isInitialized || isLoading"
      class="loading-overlay"
    >
      <div class="loading-spinner" />
      <span>Loading data...</span>
    </div>

    <template v-else>
      <!-- Perform mode (2.2) hides the app's chrome: just the output and the Control Panel. -->
      <AppHeader v-if="!uiStore.performOutputId && !uiStore.kiosk" />
      <FlowTabs v-if="isEditorView" />
      <div class="app-body">
        <AppSidebar v-if="isEditorView" />

        <!-- Reopen rail (left) — restores a collapsed sidebar from the edge -->
        <button
          v-if="isEditorView && !uiStore.sidebarOpen"
          class="panel-rail panel-rail-left"
          title="Open node palette"
          aria-label="Open node palette"
          @click="uiStore.toggleSidebar()"
        >
          <PanelLeft :size="16" />
        </button>

        <main class="app-main">
          <!-- Keep the editor (and any running Emulator node) alive when switching
               to Controls/Settings, so it isn't torn down and re-created. -->
          <router-view v-slot="{ Component }">
            <KeepAlive :include="['EditorView']">
              <component :is="Component" />
            </KeepAlive>
          </router-view>
        </main>

        <!-- Reopen rail (right) — restores a collapsed properties panel -->
        <button
          v-if="isEditorView && !uiStore.propertiesPanelOpen"
          class="panel-rail panel-rail-right"
          title="Open properties"
          aria-label="Open properties"
          @click="uiStore.openPropertiesPanel()"
        >
          <PanelRight :size="16" />
        </button>

        <PropertiesPanel v-if="isEditorView" />

        <!-- Mobile: tapping the backdrop dismisses an open overlay panel -->
        <div
          v-if="isEditorView && uiStore.isMobile && (uiStore.sidebarOpen || uiStore.propertiesPanelOpen)"
          class="panel-backdrop"
          @click="closePanels"
        />
      </div>
      <StatusBar v-if="isEditorView" />

      <!-- Modals -->
      <ShaderEditorModal v-if="isEditorView" />
      <CodeEditorModal v-if="isEditorView" />
      <AIModelManagerModal />
      <ConnectionManagerModal />
      <NodeExplorerModal />
      <BluetoothDeviceManagerModal />
      <HelpModal />
      <CustomNodes />
      <ImportTrustModal />
      <ExportSecretsModal />
      <AgentConsentModal />
      <AskModal />
      <RuntimeStatus v-if="isEditorView" />
    </template>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100vw;
  overflow: hidden;
  background: var(--color-neutral-100);
}

.app-body {
  display: flex;
  flex: 1;
  overflow: hidden;
  position: relative;
}

.app-main {
  flex: 1;
  overflow: hidden;
  position: relative;
}

/* Edge rails: a persistent, touch-sized way to reopen a collapsed panel. */
.panel-rail {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 64px;
  padding: 0;
  color: var(--color-neutral-600);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  cursor: pointer;
  box-shadow: 2px 2px 0 0 var(--color-neutral-300);
}

.panel-rail:hover {
  color: var(--color-primary-500);
  border-color: var(--color-primary-400);
}

.panel-rail-left {
  left: 0;
  border-left: 0;
  border-radius: 0 var(--radius-md) var(--radius-md) 0;
}

.panel-rail-right {
  right: 0;
  border-right: 0;
  border-radius: var(--radius-md) 0 0 var(--radius-md);
}

/* Mobile: panels overlay the canvas; a backdrop sits between them. */
.panel-backdrop {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: rgba(0, 0, 0, 0.35);
}

/* Bigger touch targets for the reopen rails on coarse pointers. */
@media (pointer: coarse) {
  .panel-rail {
    width: 36px;
    height: 88px;
  }
}

.loading-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  background: var(--color-neutral-100);
  z-index: 1000;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-500);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.loading-spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--color-neutral-200);
  border-top-color: var(--color-primary-400);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
