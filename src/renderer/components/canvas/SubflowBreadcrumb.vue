<script setup lang="ts">
/**
 * Subflow navigation (SUBFLOW_REBUILD_SPEC §5): while a subflow is open on the canvas, the path to
 * it (`Main › Scale › Inner`), each step clickable, and Back. Esc steps out too when the canvas has
 * nothing selected (the canvas lets Esc through then). While open, the subflow runs on its own:
 * its Subflow Inputs give their Default.
 */
import { computed, onMounted, onUnmounted } from 'vue'
import { ChevronRight, CornerLeftUp } from 'lucide-vue-next'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { isTypingTarget } from '@/services/input/bindings'

const flows = useFlowsStore()
const uiStore = useUIStore()

const current = computed(() => (flows.activeFlow?.isSubflow ? flows.activeFlow : null))
const path = computed(() => flows.editPath.map((id, index) => ({ index, id, name: flows.getFlowById(id)?.name ?? 'Flow' })))
const backTo = computed(() => path.value.at(-1)?.name ?? flows.openFlows[0]?.name ?? '')

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented || !current.value || isTypingTarget(e.target)) return
  if (uiStore.selectedNodes.length || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
  // Only Esc meant for the canvas (focus on it, or on nothing): not one closing a header menu or a
  // sidebar drag, which don't all mark it handled.
  const focus = document.activeElement
  if (focus && focus !== document.body && !focus.closest('#flow-canvas-panel')) return
  e.preventDefault()
  flows.exitSubflow()
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <nav
    v-if="current"
    class="subflow-breadcrumb"
    aria-label="Subflow path"
  >
    <template
      v-for="step in path"
      :key="step.id"
    >
      <button
        type="button"
        class="crumb"
        @click="flows.exitSubflow(step.index)"
      >
        {{ step.name }}
      </button>
      <ChevronRight
        :size="12"
        class="sep"
        aria-hidden="true"
      />
    </template>
    <span
      class="crumb current"
      aria-current="page"
    >{{ current.name }}</span>
    <span
      class="note"
      title="While a subflow is open it runs by itself: each Subflow Input gives its Default"
    >runs on its own</span>
    <button
      v-if="backTo"
      type="button"
      class="back"
      :title="`Back to ${backTo} (Esc)`"
      @click="flows.exitSubflow()"
    >
      <CornerLeftUp :size="13" />
      <span>Back to {{ backTo }}</span>
    </button>
  </nav>
</template>

<style scoped>
.subflow-breadcrumb {
  position: absolute;
  top: var(--space-3);
  left: var(--space-3);
  z-index: 5;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: var(--space-1);
  max-width: calc(100% - 2 * var(--space-3) - 220px);
  white-space: nowrap;
  padding: var(--space-1) var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
}

.crumb {
  max-width: 16ch;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 2px var(--space-1);
  font: inherit;
  color: var(--color-primary-700);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.crumb:hover {
  text-decoration: underline;
}

.crumb.current {
  color: var(--color-neutral-900);
  font-weight: var(--font-weight-semibold);
  cursor: default;
}

.sep {
  color: var(--color-neutral-500);
}

.note {
  margin-left: var(--space-2);
  color: var(--color-neutral-600);
}

.back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: var(--space-2);
  padding: 2px var(--space-2);
  font: inherit;
  color: var(--color-neutral-800);
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.crumb:focus-visible,
.back:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 1px;
}
</style>
