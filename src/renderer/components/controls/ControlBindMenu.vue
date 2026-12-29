<script setup lang="ts">
/**
 * MIDI learn and key mapping (2.4): right-click a control (or a node's button) anywhere it is shown
 * (canvas, Properties, Control Panel) → Learn MIDI / Learn key / remove a mapping. Controls mark
 * themselves with `data-bind-node` + `data-bind-control` (+ `data-bind-action` for buttons); one
 * listener here serves them all. The keyboard's menu key and Shift+F10 open it too. While learning,
 * a banner says what to do; Escape cancels.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Keyboard, Piano, X, ListTree, Circle, Square, Pause, Play } from '@lucide/vue'
import { useBindingsStore } from '@/stores/bindings'
import { useMotionsStore } from '@/stores/motions'
import { useUIStore } from '@/stores/ui'
import { describeSource, type ControlBinding } from '@/services/input/bindings'
import { atPointer, type MenuItem, type MenuPlace } from '@/components/menus/menu'
import PopupMenu from '@/components/menus/PopupMenu.vue'

const bindings = useBindingsStore()
const motions = useMotionsStore()
const uiStore = useUIStore()

interface MenuTarget { nodeId: string; controlId: string; action: boolean; at: MenuPlace }
const menu = ref<MenuTarget | null>(null)

const existing = computed<ControlBinding[]>(() => (menu.value ? bindings.bindingsFor(menu.value.nodeId, menu.value.controlId) : []))

// Record motion (8.3): numbers and switches, not buttons.
const recordable = computed(() => !!menu.value && !menu.value.action && motions.canRecord(menu.value.nodeId, menu.value.controlId))
const motion = computed(() => (menu.value ? motions.motionFor(menu.value.nodeId, menu.value.controlId) : undefined))
const recordingThis = computed(() => !!menu.value && motions.recording?.nodeId === menu.value.nodeId && motions.recording?.controlId === menu.value.controlId)

const groups = computed<MenuItem[][]>(() => {
  const m = menu.value
  if (!m) return []
  const { nodeId, controlId } = m
  const move = motion.value
  return [
    [
      { label: 'Learn MIDI', icon: Piano, run: () => learn(m, 'midi') },
      { label: 'Learn key', icon: Keyboard, run: () => learn(m, 'key') },
      ...existing.value.map((b) => ({ label: `Remove ${describeSource(b.source)}`, icon: X, run: () => bindings.remove(b.id) })),
    ],
    !recordable.value ? [] : recordingThis.value ? [{ label: 'Stop recording', icon: Square, run: () => motions.stopRecording() }] : [
      { label: move ? 'Record motion again' : 'Record motion', icon: Circle, run: () => motions.record(nodeId, controlId) },
      ...(move ? [
        { label: move.paused ? 'Play motion' : 'Pause motion', icon: move.paused ? Play : Pause, run: () => motions.togglePause(move.id) },
        { label: 'Clear motion', icon: X, run: () => motions.remove(move.id) },
      ] : []),
    ],
    // They're in the editor's sidebar: not while performing, which going there would end.
    uiStore.kiosk || uiStore.performOutputId ? [] : [{ label: 'All mappings…', icon: ListTree, run: () => uiStore.openSidebarTab('mappings') }],
  ]
})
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
  const { x, y } = atPointer(e, el)
  menu.value = { nodeId, controlId, action, at: { x, y, from: document.activeElement as HTMLElement | null } }
}

function learn({ nodeId, controlId, action }: MenuTarget, kind: 'midi' | 'key'): void {
  // The control doesn't keep the focus: a number field would take the key being learned.
  (document.activeElement as HTMLElement | null)?.blur()
  // In the click: Learn MIDI may have to ask for MIDI access, which needs the gesture.
  bindings.learn({ nodeId, controlId, action: action || undefined, kind })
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
  document.addEventListener('keydown', onRecordingKey)
})
onUnmounted(() => {
  document.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('keydown', onRecordingKey)
})
</script>

<template>
  <PopupMenu
    :at="menu?.at ?? null"
    label="Map this control"
    :groups="groups"
    @close="menu = null"
  />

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
