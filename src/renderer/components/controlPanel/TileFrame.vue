<script setup lang="ts">
/**
 * One tile on the Control Panel's grid: its place, its name, what's in it (TileWidget) and, while the
 * layout is edited, what moves, sizes, renames and hides it. It says what was done; the panel does it.
 */
import { computed, defineAsyncComponent, nextTick } from 'vue'
import { GripVertical, X } from '@lucide/vue'
import type { PlacedTile } from '@/composables/usePanelTiles'
import TileOutput from './TileOutput.vue'
import TileWidget from './TileWidget.vue'

// The app's alone, and it brings MIDI along.
const MappedBadge = defineAsyncComponent(() => import('./MappedBadge.vue'))

const props = defineProps<{
  tile: PlacedTile
  /** Where it is now, in cells: while it's dragged or sized that's not its layout yet. */
  x: number
  y: number
  w: number
  h: number
  /** A cell, in pixels. */
  cell: number
  moving?: 'dragging' | 'resizing'
  editMode: boolean
  /** The flow plays. */
  running: boolean
  /** No mapping menu: the player, a phone. */
  player: boolean
}>()
const emit = defineEmits<{
  grab: [e: PointerEvent]
  stretch: [e: PointerEvent]
  nudge: [e: KeyboardEvent]
  rename: [name: string]
  hide: []
}>()

const GAP = 16
const PADDING = 8
/** The name's row: 14 px, and a 4 px margin. */
const LABEL_ROW = 18
// A widget drawn bigger than its room squeezed the name to nothing, or spilled out of the tile.
const width = computed(() => Math.max(40, props.tile.layout.w * props.cell - GAP - 2 * PADDING))
const height = computed(() => Math.max(24, props.tile.layout.h * props.cell - GAP - 2 * PADDING - LABEL_ROW))

/** The name in its field: an exposed control's own, without its node's. */
const name = computed(() => (props.tile.exposed ? props.tile.exposed.label || props.tile.control?.label : undefined) ?? props.tile.label)

async function onRename(e: Event): Promise<void> {
  const field = e.target as HTMLInputElement
  emit('rename', field.value)
  await nextTick()
  field.value = name.value // blank isn't a name
}
</script>

<template>
  <!-- The node's type is a `tile-` class: as a bare class it matched the widgets' own (.xy-pad). -->
  <div
    class="control-item"
    :class="[`tile-${tile.control ? 'exposed-control' : tile.nodeType}`, moving, { 'edit-mode-item': editMode }]"
    :style="{
      left: `${x * cell}px`,
      top: `${y * cell}px`,
      width: `${w * cell - GAP}px`,
      height: `${h * cell - GAP}px`,
      '--accent-color': tile.accent,
    }"
    role="group"
    :aria-label="editMode ? `${tile.label} tile, column ${tile.layout.x + 1}, row ${tile.layout.y + 1}, ${tile.layout.w} by ${tile.layout.h}. Arrows move, Shift+arrows resize.` : tile.label"
    :tabindex="editMode ? 0 : undefined"
    @pointerdown="emit('grab', $event)"
    @keydown="emit('nudge', $event)"
  >
    <template v-if="editMode">
      <div
        class="edit-overlay"
        aria-hidden="true"
      >
        <GripVertical :size="20" />
        <span class="edit-hint">Drag to move</span>
      </div>
      <button
        type="button"
        class="tile-hide"
        :aria-label="tile.control ? `Take ${tile.label} off the panel` : `Hide ${tile.label}`"
        :title="tile.control ? 'Take off the panel (Add puts it back)' : 'Hide (Add shows it again)'"
        @pointerdown.stop
        @click="emit('hide')"
      >
        <X :size="12" />
      </button>
    </template>

    <div
      class="control-label"
      @pointerdown.stop
    >
      <input
        v-if="editMode"
        type="text"
        class="label-input"
        :value="name"
        :placeholder="tile.control?.label"
        :aria-label="`Rename ${tile.label}`"
        @change="onRename"
        @pointerdown.stop
      >
      <template v-else>
        <span
          class="label-text"
          :title="tile.label"
        >{{ tile.label }}</span>
        <MappedBadge
          v-if="!player"
          :node-id="tile.node.id"
          :control-id="tile.control?.id"
          :label="tile.label"
        />
      </template>
    </div>

    <!-- Under the cover, it isn't to be reached with Tab either. -->
    <TileWidget
      :tile="tile"
      :width="width"
      :height="height"
      :edit-mode="editMode"
      :inert="editMode || undefined"
      @pointerdown.stop
    />

    <TileOutput
      v-if="running && !editMode && !tile.control && tile.definition?.performance?.output"
      :node-id="tile.node.id"
    />

    <div
      v-if="editMode"
      class="resize-handle"
      aria-hidden="true"
      @pointerdown.stop="emit('stretch', $event)"
    />
  </div>
</template>

<style scoped>
.control-item {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px;
  transition: transform 0.1s ease-out, box-shadow 0.15s;
  border-radius: 4px;
}

.control-item:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}

.control-item.dragging {
  z-index: 100;
  transform: scale(1.02);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.control-item.resizing {
  z-index: 100;
}

/* The whole tile is what's dragged. A drag mustn't scroll or zoom the page. */
.control-item.edit-mode-item {
  cursor: grab;
  touch-action: none;
  border: 1px dashed #444;
  background: rgba(59, 130, 246, 0.05);
}

.control-item.edit-mode-item:hover {
  border-color: #666;
  background: rgba(59, 130, 246, 0.1);
}

.control-item.edit-mode-item.dragging {
  cursor: grabbing;
  border-color: #3b82f6;
}

.edit-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.7);
  border-radius: 4px;
  z-index: 10;
  color: #888;
  cursor: grab;
}

.edit-overlay:active {
  cursor: grabbing;
}

.edit-hint {
  font-family: var(--font-mono);
  font-size: 9px;
  text-transform: uppercase;
  margin-top: 4px;
}

.control-label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex-shrink: 0; /* a tall widget used to squeeze it to nothing */
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
  margin-bottom: 4px;
  text-align: center;
  z-index: 1;
  max-width: 100%;
  white-space: nowrap;
}

/* The name can be typed in: its field is over the overlay, and the row around it still drags the tile. */
.edit-mode-item .control-label {
  z-index: 11;
  pointer-events: none;
}

.edit-mode-item .label-input {
  pointer-events: auto;
}

.label-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.label-input {
  background: #1a1a1a;
  border: 1px solid #333;
  padding: 2px 6px;
  font-family: var(--font-mono);
  font-size: 9px;
  text-transform: uppercase;
  color: #aaa;
  text-align: center;
  width: 100%;
  max-width: 120px;
}

.tile-hide {
  position: absolute;
  top: 4px;
  right: 4px;
  z-index: 21;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  color: #ccc;
  background: #1f1f1f;
  border: 1px solid #444;
  border-radius: 50%;
  cursor: pointer;
}

.tile-hide:hover {
  color: #fff;
  background: #7f1d1d;
  border-color: #ef4444;
}

.tile-hide:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.resize-handle {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 16px;
  height: 16px;
  cursor: se-resize;
  touch-action: none;
  opacity: 0.6;
  background: linear-gradient(135deg, transparent 50%, #3b82f6 50%);
  transition: opacity 0.15s;
  z-index: 20;
}

.resize-handle:hover {
  opacity: 1;
}
</style>
