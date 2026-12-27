<script setup lang="ts">
/**
 * MIDI learn and key mapping (2.4): right-click a control (or a node's button) anywhere it is shown
 * (canvas, Properties, Control Panel) → Learn MIDI / Learn key / remove a mapping. Controls mark
 * themselves with `data-bind-node` + `data-bind-control` (+ `data-bind-action` for buttons); one
 * listener here serves them all. The keyboard's menu key and Shift+F10 open it too. While learning,
 * a banner says what to do; Escape cancels.
 */
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Keyboard, Piano, X, ListTree, Circle, Square, Pause, Play } from '@lucide/vue'
import { useBindingsStore } from '@/stores/bindings'
import { useMotionsStore } from '@/stores/motions'
import { useUIStore } from '@/stores/ui'
import { describeSource, type ControlBinding } from '@/services/input/bindings'

const bindings = useBindingsStore()
const motions = useMotionsStore()
const uiStore = useUIStore()

interface MenuTarget { nodeId: string; controlId: string; action: boolean; x: number; y: number }
const menu = ref<MenuTarget | null>(null)
const menuEl = ref<HTMLElement | null>(null)
let returnFocus: HTMLElement | null = null

const existing = computed<ControlBinding[]>(() => (menu.value ? bindings.bindingsFor(menu.value.nodeId, menu.value.controlId) : []))

// Record motion (8.3): numbers and switches, not buttons.
const recordable = computed(() => !!menu.value && !menu.value.action && motions.canRecord(menu.value.nodeId, menu.value.controlId))
const motion = computed(() => (menu.value ? motions.motionFor(menu.value.nodeId, menu.value.controlId) : undefined))
const recordingThis = computed(() => !!menu.value && motions.recording?.nodeId === menu.value.nodeId && motions.recording?.controlId === menu.value.controlId)
function record(): void {
  const m = menu.value
  if (!m) return
  close()
  motions.record(m.nodeId, m.controlId)
}
function stopRecording(): void {
  close()
  motions.stopRecording()
}
function togglePause(): void {
  if (motion.value) motions.togglePause(motion.value.id)
  close()
}
function clearMotion(): void {
  if (motion.value) motions.remove(motion.value.id)
  close()
}
const recordingText = computed(() => {
  const r = motions.recording
  if (!r) return ''
  const label = motions.controlLabel(r.nodeId, r.controlId)
  return motions.recordingStarted ? `Recording ${label}… press Stop to loop it` : `Record motion: move ${label} (from the panel, the node or a mapped knob)`
})
function onRecordingKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && motions.recording && !menu.value) {
    e.preventDefault()
    motions.cancelRecording()
  }
}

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
  if (l.kind === 'midi') return 'Move a knob or fader, or hit a pad or key, on your MIDI controller…'
  if (l.kind === 'key') return 'Press a key to map it…'
  const { node, control } = bindings.namesOf(l)
  return `${node} · ${control}: move something on your MIDI controller, or press a key…`
})

onMounted(() => {
  document.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('keydown', onRecordingKey)
})
onUnmounted(() => {
  document.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('keydown', onRecordingKey)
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
    <template v-if="recordable">
      <button
        v-if="recordingThis"
        type="button"
        role="menuitem"
        class="bind-item"
        @click="stopRecording"
      >
        <Square :size="14" />
        <span>Stop recording</span>
      </button>
      <template v-else>
        <button
          type="button"
          role="menuitem"
          class="bind-item"
          @click="record"
        >
          <Circle :size="14" />
          <span>{{ motion ? 'Record motion again' : 'Record motion' }}</span>
        </button>
        <template v-if="motion">
          <button
            type="button"
            role="menuitem"
            class="bind-item"
            @click="togglePause"
          >
            <Play
              v-if="motion.paused"
              :size="14"
            />
            <Pause
              v-else
              :size="14"
            />
            <span>{{ motion.paused ? 'Play motion' : 'Pause motion' }}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="bind-item"
            @click="clearMotion"
          >
            <X :size="14" />
            <span>Clear motion</span>
          </button>
        </template>
      </template>
    </template>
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
  <div
    v-if="motions.recording"
    class="learn-banner recording"
    role="status"
    aria-live="polite"
  >
    <span
      class="rec-dot"
      :class="{ live: motions.recordingStarted }"
      aria-hidden="true"
    />
    <span>{{ recordingText }}</span>
    <button
      type="button"
      class="learn-cancel"
      :disabled="!motions.recordingStarted"
      @click="motions.stopRecording()"
    >
      Stop
    </button>
    <button
      type="button"
      class="learn-cancel"
      @click="motions.cancelRecording()"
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
.rec-dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: var(--radius-full);
  border: 2px solid var(--color-error-500);
}
.rec-dot.live {
  background: var(--color-error-500);
}
.learn-cancel:disabled {
  opacity: 0.5;
  cursor: default;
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
