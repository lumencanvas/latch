<script setup lang="ts">
/**
 * MIDI learn and key mapping (2.4): right-click a control (or a node's button) anywhere it is shown
 * (canvas, Properties, Control Panel) → Learn MIDI / Learn key / remove a mapping. Controls mark
 * themselves with `data-bind-node` + `data-bind-control` (+ `data-bind-action` for buttons); one
 * listener here serves them all. The keyboard's menu key and Shift+F10 open it too. While learning,
 * a banner says what to do; Escape cancels.
 */
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Keyboard, Piano, X, ListTree } from 'lucide-vue-next'
import { useBindingsStore } from '@/stores/bindings'
import { useUIStore } from '@/stores/ui'
import { describeSource, type ControlBinding } from '@/services/input/bindings'

const bindings = useBindingsStore()
const uiStore = useUIStore()

interface MenuTarget { nodeId: string; controlId: string; action: boolean; x: number; y: number }
const menu = ref<MenuTarget | null>(null)
const menuEl = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null

const existing = computed<ControlBinding[]>(() => (menu.value ? bindings.bindingsFor(menu.value.nodeId, menu.value.controlId) : []))

function onContextMenu(e: MouseEvent): void {
  const el = (e.target as HTMLElement | null)?.closest?.('[data-bind-control]') as HTMLElement | null
  const nodeId = el?.dataset.bindNode
  const controlId = el?.dataset.bindControl
  if (!el || !nodeId || !controlId) return
  const action = el.dataset.bindAction !== undefined
  if (action ? !bindings.canBindAction(nodeId, controlId) : !bindings.canBind(nodeId, controlId)) return
  e.preventDefault()
  e.stopPropagation()
  returnFocus = document.activeElement as HTMLElement | null
  // From the keyboard (menu key, Shift+F10) there's no pointer: open at the control.
  let x = e.clientX
  let y = e.clientY
  if (!x && !y) {
    const r = el.getBoundingClientRect()
    x = r.left + 8
    y = r.bottom
  }
  menu.value = { nodeId, controlId, action, x: Math.min(x, window.innerWidth - 240), y: Math.min(y, window.innerHeight - 200) }
  void nextTick(() => menuEl.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus())
}

function close(restore = true): void {
  menu.value = null
  if (restore) returnFocus?.focus?.()
  returnFocus = null
}

function learn(kind: 'midi' | 'key'): void {
  const m = menu.value
  if (!m) return
  // Focus isn't handed back to the control: a number field would take the key being learned.
  close(false)
  // In the click: Learn MIDI may have to ask for MIDI access, which needs the gesture.
  bindings.learn({ nodeId: m.nodeId, controlId: m.controlId, action: m.action || undefined, kind })
}

function removeBinding(id: string): void {
  bindings.remove(id)
  close()
}

function showAll(): void {
  close(false)
  uiStore.openSidebarTab('mappings')
}

function onMenuKey(e: KeyboardEvent): void {
  const items = [...(menuEl.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  const i = items.indexOf(document.activeElement as HTMLElement)
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus() }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus() }
  else if (e.key === 'Tab') close(false)
}

function onPointerDown(e: PointerEvent): void {
  if (menu.value && !menuEl.value?.contains(e.target as Node)) close(false)
}

const learningText = computed(() => {
  const l = bindings.learning
  if (!l) return ''
  return l.kind === 'midi'
    ? 'Move a knob or fader, or hit a pad or key, on your MIDI controller…'
    : 'Press a key to map it…'
})

onMounted(() => {
  document.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('pointerdown', onPointerDown, true)
})
onUnmounted(() => {
  document.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('pointerdown', onPointerDown, true)
})
</script>

<template>
  <div
    v-if="menu"
    ref="menuEl"
    class="bind-menu"
    role="menu"
    aria-label="Map this control"
    :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
    @keydown="onMenuKey"
  >
    <button
      type="button"
      role="menuitem"
      class="bind-item"
      @click="learn('midi')"
    >
      <Piano :size="14" />
      <span>Learn MIDI</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="bind-item"
      @click="learn('key')"
    >
      <Keyboard :size="14" />
      <span>Learn key</span>
    </button>
    <button
      v-for="b in existing"
      :key="b.id"
      type="button"
      role="menuitem"
      class="bind-item"
      @click="removeBinding(b.id)"
    >
      <X :size="14" />
      <span>Remove {{ describeSource(b.source) }}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="bind-item"
      @click="showAll"
    >
      <ListTree :size="14" />
      <span>All mappings…</span>
    </button>
  </div>

  <div
    v-if="bindings.learning"
    class="learn-banner"
    role="status"
    aria-live="polite"
  >
    <span>{{ learningText }}</span>
    <span
      v-if="bindings.learnError"
      class="learn-error"
    >{{ bindings.learnError }}</span>
    <button
      type="button"
      class="learn-cancel"
      @click="bindings.cancelLearn()"
    >
      Cancel (Esc)
    </button>
  </div>
</template>

<style scoped>
.bind-menu {
  position: fixed;
  z-index: 10000;
  min-width: 200px;
  padding: var(--space-1);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
}

.bind-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-2);
  color: var(--color-neutral-800);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.bind-item:hover,
.bind-item:focus-visible {
  background: var(--color-neutral-100);
  outline: none;
}

.bind-item:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary-400);
}

.learn-banner {
  position: fixed;
  left: 50%;
  bottom: calc(var(--statusbar-height) + var(--space-4));
  z-index: 10000;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: min(640px, 90vw);
  padding: var(--space-2) var(--space-3);
  transform: translateX(-50%);
  color: var(--color-neutral-0);
  background: var(--color-neutral-900);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
}

.learn-error {
  color: var(--color-warning);
}

.learn-cancel {
  padding: 2px var(--space-2);
  color: inherit;
  background: none;
  border: 1px solid var(--color-neutral-600);
  border-radius: var(--radius-sm);
  font: inherit;
  cursor: pointer;
}

.learn-cancel:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}
</style>
