<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { BookOpen, HelpCircle, MousePointerClick, Cable, Play, ExternalLink, Scale } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { isMac } from '@/utils/platform'
import DialogFrame from '@/components/modals/DialogFrame.vue'

const uiStore = useUIStore()

function close() {
  uiStore.closeHelp()
}

const router = useRouter()

// Settings has no other entry point in the UI, so Help is where people find the notices.
function openLicences() {
  close()
  void router?.push({ name: 'settings', hash: '#licences' })
}

// Show the platform-correct modifier glyph so the cheat sheet matches the real bindings.
const mod = isMac() ? '⌘' : 'Ctrl'

const quickstart = [
  { icon: MousePointerClick, title: 'Add a node', text: 'Drag one from the sidebar, or open the node library (the Boxes icon in the header) and pick.' },
  { icon: Cable, title: 'Wire it up', text: 'Drag from an output port to another node’s input — or focus a node and press W to wire with the keyboard.' },
  { icon: Play, title: 'Press Play', text: 'Hit the ▶ button in the header to run your graph. Stop resets it.' },
]

// Mirrors the real handlers: EditorView.handleKeyDown + useCanvasKeyboard, and Vue Flow's own selection keys.
const groups = computed(() => [
  {
    title: 'Editing',
    rows: [
      { keys: [mod, 'S'], label: 'Save all flows (they save by themselves too)' },
      { keys: [mod, 'Z'], label: 'Undo' },
      { keys: [mod, 'Shift', 'Z'], label: 'Redo' },
      { keys: [mod, 'A'], label: 'Select all' },
      { keys: ['Shift', 'drag'], label: 'Select the nodes in a box' },
      { keys: [mod, 'click'], label: 'Add a node to the selection' },
      { keys: [mod, 'C'], label: 'Copy' },
      { keys: [mod, 'X'], label: 'Cut' },
      { keys: [mod, 'V'], label: 'Paste' },
      { keys: [mod, 'D'], label: 'Duplicate' },
      { keys: ['Del'], label: 'Delete selected' },
      { keys: ['Shift', 'Alt', 'L'], label: 'Tidy graph (selection, or whole flow)' },
    ],
  },
  {
    title: 'Subflows',
    rows: [
      { keys: [mod, 'G'], label: 'Group selection into a subflow' },
      { keys: [mod, 'E'], label: 'Edit the selected subflow (or double-click it)' },
      { keys: ['Esc'], label: 'Back out of the subflow you are editing' },
      { keys: [mod, 'Shift', 'G'], label: 'Unpack the selected subflow' },
    ],
  },
  {
    title: 'Canvas (keyboard)',
    rows: [
      { keys: ['↑', '↓', '←', '→'], label: 'Browse nodes (or move the selected node)' },
      { keys: ['Enter'], label: 'Select focused node (Shift to add)' },
      { keys: ['W'], label: 'Start wiring from the focused node' },
      { keys: ['Esc'], label: 'Clear selection / cancel wiring' },
    ],
  },
])
</script>

<template>
  <DialogFrame
    :open="uiStore.helpOpen"
    title="Help &amp; shortcuts"
    :icon="HelpCircle"
    :width="620"
    close-label="Close help"
    @close="close"
  >
    <a
      class="docs"
      href="https://latch.design/docs/"
      target="_blank"
      rel="noopener noreferrer"
    >
      <BookOpen :size="28" />
      <span class="docs-text">
        <span class="docs-title">Read the docs</span>
        <span>Tutorials for beginners, guides, and what every node does</span>
      </span>
      <ExternalLink :size="18" />
    </a>

    <!-- Quickstart -->
    <section class="qs">
      <h3 class="section-title">
        Quickstart
      </h3>
      <ol class="qs-steps">
        <li
          v-for="(step, i) in quickstart"
          :key="i"
          class="qs-step"
        >
          <span class="qs-num">{{ i + 1 }}</span>
          <component
            :is="step.icon"
            :size="18"
            class="qs-icon"
          />
          <div class="qs-text">
            <p class="qs-step-title">
              {{ step.title }}
            </p>
            <p class="qs-step-desc">
              {{ step.text }}
            </p>
          </div>
        </li>
      </ol>
    </section>

    <!-- Shortcuts -->
    <section
      v-for="group in groups"
      :key="group.title"
      class="shortcuts"
    >
      <h3 class="section-title">
        {{ group.title }}
      </h3>
      <ul class="shortcut-list">
        <li
          v-for="row in group.rows"
          :key="row.label"
          class="shortcut-row"
        >
          <span class="shortcut-keys">
            <kbd
              v-for="k in row.keys"
              :key="k"
            >{{ k }}</kbd>
          </span>
          <span class="shortcut-label">{{ row.label }}</span>
        </li>
      </ul>
    </section>

    <button
      type="button"
      class="licences"
      @click="openLicences"
    >
      <Scale :size="14" />
      <span>Open-source licences</span>
    </button>
  </DialogFrame>
</template>

<style scoped>
.section-title {
  margin: 0 0 var(--space-2) 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
  color: var(--color-neutral-600);
}

/* Docs */
.docs {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-bottom: var(--space-5);
  padding: var(--space-4);
  background: var(--color-primary-700);
  box-shadow: var(--shadow-default);
  color: var(--color-neutral-0);
  font-size: var(--font-size-sm);
  text-decoration: none;
}
.docs > svg { flex: none; }
.docs-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.docs-title {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
}
.docs:hover { background: var(--color-primary-800); }
.docs:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}

/* Quickstart */
.qs { margin-bottom: var(--space-5); }
.qs-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.qs-step {
  display: grid;
  grid-template-columns: auto auto 1fr;
  align-items: start;
  gap: var(--space-2);
}
.qs-num {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  background: var(--color-primary-700); /* darker so the white numeral clears WCAG AA (was primary-500) */
  color: var(--color-neutral-0);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}
.qs-icon {
  color: var(--color-protocol-ble);
  margin-top: 1px;
}
.qs-text { min-width: 0; }
.qs-step-title {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}
.qs-step-desc {
  margin: 2px 0 0 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  line-height: 1.45;
}

/* Shortcuts */
.shortcuts { margin-bottom: var(--space-4); }
.shortcut-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.shortcut-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 3px 0;
}
.shortcut-keys {
  display: flex;
  gap: 4px;
  flex: 0 0 auto;
  min-width: 120px;
}
kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-300);
  border-bottom-width: 2px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--color-neutral-800);
}
.shortcut-label {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
}

.licences {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px dashed var(--color-neutral-300);
  background: none;
  color: var(--color-neutral-700);
  font-family: inherit;
  font-size: var(--font-size-xs);
  cursor: pointer;
}
.licences:hover {
  border-color: var(--color-neutral-400);
  color: var(--color-neutral-900);
}
.licences:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}
</style>
