/**
 * Editing the Control Panel's layout: edit mode, dragging a tile to a cell, resizing it, and the
 * keyboard (arrows move a focused tile one cell, Shift+arrows resize it), with the store's
 * collision rules. Drag and resize state is local and committed once on release, so a drag doesn't
 * write storage on every move. Out of ControlPanelView (refactor 3.5).
 */
import { ref, onMounted, onUnmounted, type ComputedRef, type Ref } from 'vue'
import { useControlPanelStore, type ControlLayout } from '@/stores/controlPanel'

export interface TileLayoutDeps {
  /** Grid cell size in px (it stretches with the panel's width). */
  cellSize: ComputedRef<number>
  GRID_COLS: ComputedRef<number>
  /** Each tile's layout as displayed (re-packed on a narrow screen), by tile key. */
  displayLayouts: ComputedRef<Map<string, ControlLayout>>
  /** Whether the display is a re-pack of the saved layout. */
  isReflowed: ComputedRef<boolean>
  /** This panel's tile keys (collisions are checked against these only). */
  tileKeys: ComputedRef<Set<string>>
  /** Screen-reader announcements. */
  liveAnnounce: Ref<string>
}

export function useTileLayout(deps: TileLayoutDeps) {
  const controlPanel = useControlPanelStore()
  const { GRID_COLS, displayLayouts, isReflowed, tileKeys, liveAnnounce } = deps
  const cellSize = deps.cellSize

  // Edit mode
  const editMode = ref(false)

  // Drag / resize state - local (not the store) so a drag doesn't write
  // localStorage on every pointermove; committed once on release.
  const dragging = ref<{
    nodeId: string
    startX: number
    startY: number
    offsetX: number
    offsetY: number
    currentX: number
    currentY: number
  } | null>(null)

  const resizing = ref<{ nodeId: string; startW: number; startH: number; startX: number; startY: number; currentW: number; currentH: number } | null>(null)

  // Entering edit mode on a reflowed (narrower-than-authored) panel adopts the
  // re-packed arrangement as the saved layout for this width, so what you drag
  // is what you see.
  function toggleEditMode() {
    if (!editMode.value && isReflowed.value) {
      controlPanel.replaceControlLayouts([...displayLayouts.value.values()])
    }
    editMode.value = !editMode.value
  }

  // Drag handlers (pointer events: mouse, pen and touch). In edit mode the whole
  // tile is the drag handle.
  function startDrag(e: PointerEvent, nodeId: string, layout: ControlLayout) {
    if (!editMode.value || e.button > 0) return
    e.preventDefault()
    e.stopPropagation()
    dragging.value = {
      nodeId,
      startX: layout.x,
      startY: layout.y,
      offsetX: e.clientX,
      offsetY: e.clientY,
      currentX: layout.x,
      currentY: layout.y,
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (dragging.value) {
      const d = dragging.value
      const layout = displayLayouts.value.get(d.nodeId)
      const w = layout?.w ?? 1
      const dx = Math.round((e.clientX - d.offsetX) / cellSize.value)
      const dy = Math.round((e.clientY - d.offsetY) / cellSize.value)
      d.currentX = Math.max(0, Math.min(GRID_COLS.value - w, d.startX + dx))
      d.currentY = Math.max(0, d.startY + dy)
    }
    if (resizing.value) {
      const r = resizing.value
      const layout = displayLayouts.value.get(r.nodeId)
      const maxW = GRID_COLS.value - (layout?.x ?? 0)
      const dx = Math.round((e.clientX - r.startX) / cellSize.value)
      const dy = Math.round((e.clientY - r.startY) / cellSize.value)
      r.currentW = Math.max(2, Math.min(maxW, r.startW + dx))
      r.currentH = Math.max(2, r.startH + dy)
    }
  }

  function onPointerUp() {
    if (dragging.value) {
      const d = dragging.value
      const layout = displayLayouts.value.get(d.nodeId)
      if (layout && (d.currentX !== layout.x || d.currentY !== layout.y)) {
        // Lands in the nearest free cell instead of stacking on another tile.
        controlPanel.placeControlTile(d.nodeId, { x: d.currentX, y: d.currentY, w: layout.w, h: layout.h }, GRID_COLS.value, tileKeys.value, 'move')
      }
      dragging.value = null
    }
    if (resizing.value) {
      const r = resizing.value
      const layout = displayLayouts.value.get(r.nodeId)
      if (layout && (r.currentW !== layout.w || r.currentH !== layout.h)) {
        // A resize that would overlap a neighbour is rejected (keeps the old size).
        controlPanel.placeControlTile(r.nodeId, { x: layout.x, y: layout.y, w: r.currentW, h: r.currentH }, GRID_COLS.value, tileKeys.value, 'resize')
      }
      resizing.value = null
    }
  }

  function startResize(e: PointerEvent, nodeId: string, layout: ControlLayout) {
    if (!editMode.value) return
    e.preventDefault()
    e.stopPropagation()
    resizing.value = {
      nodeId,
      startW: layout.w,
      startH: layout.h,
      startX: e.clientX,
      startY: e.clientY,
      currentW: layout.w,
      currentH: layout.h,
    }
  }

  // Keyboard layout editing (edit mode): arrows move a focused tile one cell,
  // Shift+arrows resize it. Same collision rules as pointer drag/resize.
  function onTileKeydown(e: KeyboardEvent, key: string, label: string, layout: ControlLayout) {
    if (!editMode.value || e.target !== e.currentTarget) return
    const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    const dir = dirs[e.key]
    if (!dir) return
    e.preventDefault()
    const [dx, dy] = dir
    const placed = e.shiftKey
      ? controlPanel.placeControlTile(key, { x: layout.x, y: layout.y, w: layout.w + dx, h: layout.h + dy }, GRID_COLS.value, tileKeys.value, 'resize')
      : controlPanel.placeControlTile(key, { x: layout.x + dx, y: layout.y + dy, w: layout.w, h: layout.h }, GRID_COLS.value, tileKeys.value, 'move')
    if (placed) {
      liveAnnounce.value = `${label}: column ${placed.x + 1}, row ${placed.y + 1}, ${placed.w} by ${placed.h}`
    }
  }

  // Get the visual position for a control (using local drag state if dragging)
  function getControlPosition(nodeId: string, layout: ControlLayout) {
    if (dragging.value?.nodeId === nodeId) {
      return {
        x: dragging.value.currentX,
        y: dragging.value.currentY,
      }
    }
    return { x: layout.x, y: layout.y }
  }

  // Visual size (live preview while resizing)
  function getControlSize(nodeId: string, layout: ControlLayout) {
    if (resizing.value?.nodeId === nodeId) return { w: resizing.value.currentW, h: resizing.value.currentH }
    return { w: layout.w, h: layout.h }
  }

  onMounted(() => {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  })
  onUnmounted(() => {
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
  })

  return { editMode, dragging, resizing, toggleEditMode, startDrag, startResize, onTileKeydown, getControlPosition, getControlSize }
}
