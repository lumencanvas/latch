<script setup lang="ts">
/**
 * What to try with a "Start here" example (roadmap decision 14: step notes instead of a guided
 * tour). Shown on the canvas of the flow the example went into, until closed or another example
 * replaces it. Not saved: it's a nudge for the first few minutes, not part of the flow.
 */
import { computed } from 'vue'
import { X } from 'lucide-vue-next'
import { useUIStore } from '@/stores/ui'
import { useFlowsStore } from '@/stores/flows'

const ui = useUIStore()
const flows = useFlowsStore()
const shown = computed(() => {
  const s = ui.snippetSteps
  return s && s.flowId === flows.activeFlowId ? s : null
})
</script>

<template>
  <section
    v-if="shown"
    class="snippet-steps"
    :aria-label="`Try this: ${shown.name}`"
    @keydown.stop
    @pointerdown.stop
  >
    <header>
      <span class="title">Try this</span>
      <button
        class="close"
        :aria-label="`Close the steps for ${shown.name}`"
        title="Close"
        @click="ui.dismissSnippetSteps()"
      >
        <X :size="14" />
      </button>
    </header>
    <ol>
      <li
        v-for="(step, i) in shown.steps"
        :key="i"
      >
        {{ step }}
      </li>
    </ol>
  </section>
</template>

<style scoped>
.snippet-steps {
  position: absolute;
  top: calc(var(--space-3) + 40px);
  left: var(--space-3);
  z-index: 5;
  width: min(300px, calc(100% - 2 * var(--space-3)));
  padding: var(--space-2) var(--space-3) var(--space-3);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  line-height: 1.5;
  color: var(--color-neutral-800);
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 4px 4px 0 0 var(--color-neutral-800);
}

header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-1);
}

.title {
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.close {
  display: inline-flex;
  padding: 2px;
  border: 0;
  color: var(--color-neutral-600);
  background: transparent;
  cursor: pointer;
}

.close:hover {
  color: var(--color-neutral-900);
}

.close:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 1px;
}

ol {
  margin: 0;
  padding-left: 1.4em;
  list-style: decimal; /* the base styles reset lists */
}

li + li {
  margin-top: var(--space-1);
}
</style>
