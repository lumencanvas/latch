<script setup lang="ts">
/**
 * Map mode: a button over each control on the panel that can be mapped. Press one, then move something
 * on a MIDI controller or press a key; then the next. One that's mapped says what plays it. The banner
 * that waits for the knob or key is ControlBindMenu's, and Escape there gives up that one control.
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useBindingsStore } from '@/stores/bindings'
import { shortSource } from '@/services/input/bindings'

const props = defineProps<{
  /** The panel's grid, which this lies over. */
  grid: HTMLElement
  /** The tiles as they're shown: the buttons are placed again when it changes. */
  tiles: unknown
}>()
const emit = defineEmits<{ done: [] }>()

const bindings = useBindingsStore()

interface Target {
  nodeId: string
  controlId: string
  action: boolean
  style: Record<string, string>
}
const targets = ref<Target[]>([])

/** A finger's size, for a control drawn smaller. */
const MIN = 28

function place(): void {
  const origin = props.grid.getBoundingClientRect()
  const found = new Map<string, Target>()
  for (const el of props.grid.querySelectorAll<HTMLElement>('[data-bind-node][data-bind-control]:not(.mapped)')) {
    const { bindNode: nodeId = '', bindControl: controlId = '', bindAction } = el.dataset
    const action = bindAction !== undefined
    if (found.has(`${nodeId}:${controlId}`) || !(action ? bindings.canBindAction(nodeId, controlId) : bindings.canBind(nodeId, controlId))) continue
    const r = el.getBoundingClientRect()
    const w = Math.max(MIN, r.width)
    const h = Math.max(MIN, r.height)
    found.set(`${nodeId}:${controlId}`, {
      nodeId, controlId, action,
      style: {
        left: `${r.left - origin.left - (w - r.width) / 2}px`, top: `${r.top - origin.top - (h - r.height) / 2}px`,
        width: `${w}px`, height: `${h}px`,
      },
    })
  }
  targets.value = [...found.values()]
}

const waiting = (t: Target): boolean => bindings.learning?.nodeId === t.nodeId && bindings.learning.controlId === t.controlId
const mappedTo = (t: Target): string => bindings.bindingsFor(t.nodeId, t.controlId).map((b) => shortSource(b.source)).join(', ')
function nameOf(t: Target): string {
  const { node, control } = bindings.namesOf(t)
  return `Map ${node}, ${control}${mappedTo(t) ? `. Now ${mappedTo(t)}` : ''}`
}

function choose(t: Target): void {
  if (waiting(t)) bindings.cancelLearn()
  else bindings.learn({ nodeId: t.nodeId, controlId: t.controlId, action: t.action || undefined, kind: 'any' })
}

// While one is waiting, Escape is the bindings store's: it gives that one up.
function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  e.preventDefault()
  emit('done')
}

let sizes: ResizeObserver | null = null
watch(() => props.tiles, place, { flush: 'post' })
onMounted(() => {
  place()
  sizes = new ResizeObserver(place)
  sizes.observe(props.grid)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  sizes?.disconnect()
  window.removeEventListener('keydown', onKeydown)
  if (bindings.learning?.kind === 'any') bindings.cancelLearn()
})
</script>

<template>
  <div
    class="map-layer"
    role="group"
    aria-label="Controls to map"
  >
    <button
      v-for="t in targets"
      :key="`${t.nodeId}:${t.controlId}`"
      type="button"
      class="map-target"
      :class="{ waiting: waiting(t), taken: mappedTo(t) }"
      :style="t.style"
      :aria-label="nameOf(t)"
      :aria-pressed="waiting(t)"
      :title="nameOf(t)"
      @click="choose(t)"
    >
      <span
        v-if="mappedTo(t)"
        class="map-source"
      >{{ mappedTo(t) }}</span>
    </button>
    <p
      v-if="!targets.length"
      class="map-none"
    >
      Nothing on this panel can be mapped.
    </p>
  </div>
</template>

<style scoped>
.map-layer {
  position: absolute;
  inset: 0;
  z-index: 30;
  pointer-events: none;
}

.map-target {
  position: absolute;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0;
  background: rgba(167, 139, 250, 0.08);
  border: 1px dashed #a78bfa;
  border-radius: 4px;
  cursor: pointer;
  pointer-events: auto;
}

.map-target:hover {
  background: rgba(167, 139, 250, 0.2);
}

.map-target.taken {
  border-style: solid;
}

.map-target.waiting {
  background: rgba(245, 158, 11, 0.25);
  border: 2px solid #f59e0b;
}

.map-target:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}

/* It may be wider than a narrow fader. */
.map-source {
  flex-shrink: 0;
  white-space: nowrap;
  padding: 0 3px;
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 13px;
  color: #0a0a0a;
  background: #a78bfa;
  border-radius: 2px 2px 0 0;
}

.map-none {
  padding: 48px 16px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 12px;
  color: #aaa;
}
</style>
