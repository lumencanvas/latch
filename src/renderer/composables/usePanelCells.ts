/**
 * The Control Panel's grid: how many columns fit its width, and how big a cell is. The cells stretch to
 * fill the width (at least 60 px): a 374 px phone panel is 6 cells of 62 px, not 6 of 60 and an empty
 * strip. Layouts are in cells, so only the sizes change.
 */
import { computed, onMounted, onUnmounted, ref, type Ref } from 'vue'

const MIN_CELL = 60
/** Not 6: 6 × 60 px is wider than a phone's content box, and made it scroll sideways. */
const MIN_COLS = 4
/** The padding of the element that's measured, both sides. */
const PADDING = 32

export function usePanelCells(container: Ref<HTMLElement | null>) {
  const width = ref(1200)
  /** False until the width is the real one: tiles packed for a guess would be packed again. */
  const measured = ref(false)
  const cols = computed(() => Math.max(MIN_COLS, Math.floor(width.value / MIN_CELL)))
  const cellSize = computed(() => Math.max(MIN_CELL, width.value / cols.value))

  let observer: ResizeObserver | null = null
  onMounted(() => {
    if (container.value) {
      width.value = container.value.clientWidth - PADDING
      // contentRect leaves the padding out already.
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) width.value = entry.contentRect.width
      })
      observer.observe(container.value)
    }
    measured.value = true
  })
  onUnmounted(() => observer?.disconnect())

  return { cols, cellSize, measured }
}
