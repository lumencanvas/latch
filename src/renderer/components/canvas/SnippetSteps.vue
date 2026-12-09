<script setup lang="ts">
/**
 * What to try with a "Start here" example (roadmap decision 14: step notes instead of a guided
 * tour). Shown on the canvas of the flow the example went into, until closed or another example
 * replaces it. Not saved: it's a nudge for the first few minutes, not part of the flow.
 * A step with a check (`utils/snippetSteps.ts`) ticks itself off when the flow shows it's done; one
 * the flow can't show (closing your eyes, recording a take) has a Done button for the person.
 */
import { computed, watch } from 'vue'
import { X, Check } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { stepCheck, stepCheckMet, stepText } from '@/utils/snippetSteps'

const ui = useUIStore()
const flows = useFlowsStore()
const runtime = useRuntimeStore()
const shown = computed(() => {
  const s = ui.snippetSteps
  return s && s.flowId === flows.activeFlowId ? s : null
})

// Which not-yet-ticked checks pass now. Read reactively, so a 100 ms Trigger pulse is caught.
const passing = computed(() => {
  const s = ui.snippetSteps
  if (!s?.tracking) return []
  const flow = flows.flows.find((f) => f.id === s.flowId)
  if (!flow) return []
  // Play counts only in the card's own flow: the runtime plays whichever flow is open.
  const ctx = { running: runtime.isRunning && flows.activeFlowId === s.flowId, flow, tracking: s.tracking }
  return s.steps.map((step, i) => {
    const check = stepCheck(step)
    return !s.done[i] && !!check && stepCheckMet(check, ctx)
  })
})
watch(passing, (now) => now.forEach((p, i) => { if (p) ui.markSnippetStepDone(i) }))

const items = computed(() =>
  (shown.value?.steps ?? []).map((step, i) => ({
    text: stepText(step),
    checked: !!stepCheck(step),
    done: !!shown.value?.done[i],
  })),
)
const doneCount = computed(() => items.value.filter((i) => i.done).length)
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
        v-for="(item, i) in items"
        :key="i"
        :class="{ done: item.done }"
      >
        <Check
          v-if="item.done"
          class="tick"
          :size="12"
          aria-hidden="true"
        />
        {{ item.text }}<span
          v-if="item.done"
          class="sr-only"
        > (done)</span>
        <button
          v-if="!item.checked && !item.done"
          class="mark"
          :aria-label="`Mark step ${i + 1} done`"
          @click="ui.markSnippetStepDone(i)"
        >
          Done
        </button>
      </li>
    </ol>
    <p
      v-if="items.length > 0"
      class="steps-progress"
      role="status"
    >
      {{ doneCount === items.length ? 'All done. Keep exploring!' : `${doneCount} of ${items.length} done` }}
    </p>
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

li {
  position: relative;
}

li.done {
  color: var(--color-neutral-500);
  list-style: none; /* the tick takes the number's place */
}

.tick {
  position: absolute;
  left: -1.3em;
  top: 0.25em;
  color: var(--color-success-700);
}

.mark {
  margin-left: var(--space-1);
  padding: 0 var(--space-1);
  font: inherit;
  color: var(--color-neutral-700);
  background: var(--color-neutral-100);
  border: 1px solid var(--color-neutral-400);
  cursor: pointer;
}

.mark:hover {
  color: var(--color-neutral-900);
  border-color: var(--color-neutral-800);
}

.mark:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: 1px;
}

.steps-progress {
  margin: var(--space-2) 0 0;
  color: var(--color-neutral-600);
}
</style>
