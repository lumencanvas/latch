<script setup lang="ts">
/**
 * The Control Panel: the open flow's tiles on a grid, to play it. In the app it's under the app's header
 * and has a bar of its own; the player, a phone's page and kiosk mode show the same panel, locked.
 */
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import LiveBadge from '@/components/controlPanel/LiveBadge.vue'
import PanelAddMenu from '@/components/controlPanel/PanelAddMenu.vue'
import PanelBar from '@/components/controlPanel/PanelBar.vue'
import PanelEmpty from '@/components/controlPanel/PanelEmpty.vue'
import PanelFooter from '@/components/controlPanel/PanelFooter.vue'
import PerformPane from '@/components/controlPanel/PerformPane.vue'
import TileFrame from '@/components/controlPanel/TileFrame.vue'
import ScenesBar from '@/components/presets/ScenesBar.vue'
import { usePanelCells } from '@/composables/usePanelCells'
import { usePanelTiles } from '@/composables/usePanelTiles'
import { useTileLayout } from '@/composables/useTileLayout'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'

// The app's alone, and it brings MIDI along.
const MapLayer = defineAsyncComponent(() => import('@/components/controlPanel/MapLayer.vue'))

/** `player`: without the editor (the player, a phone): no layout editing, and no way to an editor. */
const props = withDefaults(defineProps<{ player?: boolean }>(), { player: false })

const ui = useUIStore()
const flows = useFlowsStore()
const runtime = useRuntimeStore()

/** Kiosk mode locks the panel as the player does. */
const player = computed(() => props.player || ui.kiosk)
/** Perform mode: this output is shown large beside the panel. */
const performId = computed(() => ui.performOutputId)
/** The app's header is above the panel. */
const hasAppHeader = computed(() => !player.value && !performId.value)

const spoken = ref('')
const announce = (text: string): void => { spoken.value = text }

const container = ref<HTMLElement | null>(null)
const grid = ref<HTMLElement | null>(null)
const { cols, cellSize, measured } = usePanelCells(container)
const { tiles, hidden, keys, layouts, isReflowed, addable, autoLayout, hide, show, expose, rename } = usePanelTiles({ cols, measured, announce })
const { editMode, toggleEditMode, startDrag, startResize, onTileKeydown, boxOf, movingOf } =
  useTileLayout({ cellSize, cols, layouts, isReflowed, keys, announce })

/** Map mode: a control is pressed to be mapped, not played. Not while the layout is edited. */
const mapping = ref(false)
watch(editMode, (on) => { if (on) mapping.value = false })

/** Two rows below the lowest tile, to drag one there. */
const gridHeight = computed(() => {
  const bottom = Math.max(0, ...tiles.value.map((t) => t.layout.y + boxOf(t.key, t.layout).h))
  return Math.max(400, tiles.value.length ? (bottom + 2) * cellSize.value : 0)
})

// The views are routes: the view mode alone doesn't go there.
const router = props.player ? null : useRouter()
function goToEditor(): void {
  if (!router || player.value) return
  ui.setViewMode('editor')
  void router.push({ name: 'editor' })
}
</script>

<template>
  <div
    class="control-panel-view"
    :class="{ perform: !!performId, kiosk: ui.kiosk && !!performId }"
  >
    <PerformPane
      v-if="performId"
      :output-id="performId"
      :player="player"
      :kiosk="ui.kiosk"
      @leave="goToEditor"
    />

    <PanelBar
      v-if="hasAppHeader"
      v-model:mapping="mapping"
      :edit-mode="editMode"
      :reflowed="isReflowed"
      :can-map="tiles.length > 0"
      @edit="toggleEditMode"
      @auto-layout="autoLayout"
    >
      <PanelAddMenu
        v-if="editMode"
        :hidden="hidden"
        :nodes="addable"
        @show="show"
        @expose="expose"
      />
    </PanelBar>
    <header
      v-else-if="!performId"
      class="control-panel-header"
    >
      <h1>{{ flows.activeFlow?.name ?? 'Control Panel' }}</h1>
      <LiveBadge />
    </header>

    <!-- The panel: the right column in perform mode, and in a kiosk's not there at all -->
    <div
      v-show="!(ui.kiosk && performId)"
      class="cp-body"
    >
      <ScenesBar
        v-if="!hasAppHeader && (!player || flows.activeFlow?.scenes?.length)"
        :player="player"
      />
      <main
        ref="container"
        class="control-panel-content"
        :class="{ 'edit-mode': editMode }"
      >
        <div
          ref="grid"
          class="control-grid"
          :style="{
            '--grid-cols': cols,
            '--cell-size': `${cellSize}px`,
            minHeight: `${gridHeight}px`,
          }"
        >
          <div class="grid-dots" />
          <span
            class="sr-only"
            aria-live="polite"
          >{{ spoken }}</span>

          <TileFrame
            v-for="t in tiles"
            :key="t.key"
            :tile="t"
            v-bind="boxOf(t.key, t.layout)"
            :cell="cellSize"
            :moving="movingOf(t.key)"
            :edit-mode="editMode"
            :running="runtime.isRunning"
            :player="player"
            @grab="startDrag($event, t.key, t.layout)"
            @stretch="startResize($event, t.key, t.layout)"
            @nudge="onTileKeydown($event, t.key, t.label, t.layout)"
            @rename="rename(t, $event)"
            @hide="hide(t)"
          />

          <MapLayer
            v-if="mapping && grid"
            :grid="grid"
            :tiles="tiles"
            @done="mapping = false"
          />
        </div>

        <PanelEmpty
          v-if="!tiles.length"
          :all-hidden="hidden.length > 0"
          :player="player"
          @editor="goToEditor"
        />
      </main>

      <!-- Not in kiosk mode: a visitor can't stop the piece. -->
      <PanelFooter
        v-if="!ui.kiosk && !hasAppHeader"
        :count="tiles.length"
        :reflowed="isReflowed"
      />
    </div>
  </div>
</template>

<style scoped>
.control-panel-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: #0a0a0a;
  color: #e5e5e5;
}

.cp-body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.control-panel-view.perform {
  flex-direction: row;
}

.control-panel-view.perform .cp-body {
  flex: 0 0 clamp(320px, 30vw, 560px);
  border-left: 1px solid #1f1f1f;
}

.control-panel-view.kiosk {
  cursor: none;
}

.control-panel-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: #111;
  border-bottom: 1px solid #222;
  flex-shrink: 0;
}

h1 {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin: 0;
  color: #888;
}

@media (max-width: 768px) {
  h1 {
    font-size: 12px;
  }
}

.control-panel-content {
  flex: 1;
  overflow: auto;
  padding: 16px;
}

.control-grid {
  position: relative;
  width: 100%;
  min-height: 100%;
}

/* Where the cells are, to line things up by. */
.grid-dots {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(circle, #1a1a1a 1px, transparent 1px);
  background-size: var(--cell-size) var(--cell-size);
  pointer-events: none;
}

.edit-mode .grid-dots {
  background-image: radial-gradient(circle, #333 1px, transparent 1px);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
