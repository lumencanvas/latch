<script setup lang="ts">
/** The latest calls agents made, with a way to the nodes each one changed. */
import { computed } from 'vue'
import { useAgentStore } from '@/stores/agent'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

const agent = useAgentStore()
const flows = useFlowsStore()
const ui = useUIStore()
const recent = computed(() => agent.audit.slice(-8).reverse())

/** The nodes a call made or changed that are still in the open flow (Show pans to the first). */
function shownNodes(e: { nodeIds?: string[]; flowId?: string }): string[] {
  if (!e.nodeIds?.length || e.flowId !== flows.activeFlowId) return []
  const here = new Set(flows.activeFlow?.nodes.map((n) => n.id) ?? [])
  return e.nodeIds.filter((id) => here.has(id))
}
function show(ids: string[]) {
  ui.requestFocusNode(ids[0])
  agent.markTouched(ids)
}
function time(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
</script>

<template>
  <p
    v-if="recent.length === 0"
    class="agent-empty"
  >
    No agent activity yet.
  </p>
  <ol
    v-else
    class="agent-log"
    aria-live="polite"
  >
    <li
      v-for="e in recent"
      :key="e.id"
      :class="{ failed: !e.ok }"
    >
      <span class="agent-log-time">{{ time(e.ts) }}</span>
      <span class="agent-log-title">{{ e.title }}</span>
      <span
        v-if="e.transport === 'relay'"
        class="agent-log-via"
        title="Called by a desktop agent through the relay"
      >desktop</span>
      <button
        v-if="shownNodes(e).length"
        class="agent-log-show"
        :title="`Show the ${shownNodes(e).length === 1 ? 'node' : `${shownNodes(e).length} nodes`} this changed`"
        @click="show(shownNodes(e))"
      >
        Show
      </button>
      <span
        v-if="!e.ok"
        class="agent-log-error"
        :title="e.error"
      >{{ e.error }}</span>
    </li>
  </ol>
</template>

<style scoped>
.agent-empty { color: var(--color-neutral-500); }

.agent-log {
  margin: 0;
  padding: 0;
  max-height: 200px;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--color-neutral-200);
}

.agent-log li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  padding: 3px var(--space-2);
  border-left: 3px solid var(--color-primary-500);
}

.agent-log li:nth-child(even) { background: var(--color-neutral-50); }

.agent-log-time {
  color: var(--color-neutral-500);
  font-variant-numeric: tabular-nums;
}

.agent-log-title { color: var(--color-neutral-800); }

.agent-log-via {
  padding: 0 4px;
  border: 1px solid var(--color-neutral-300);
  font-size: 10px;
  text-transform: uppercase;
  color: var(--color-neutral-500);
}

.agent-log li.failed { border-left-color: var(--color-error); }
.agent-log li.failed .agent-log-title { color: var(--color-error); }

.agent-log-show {
  margin-left: auto;
  padding: 0 var(--space-1);
  font: inherit;
  font-size: var(--font-size-xs);
  color: var(--color-primary-500);
  background: none;
  border: 1px solid currentColor;
  border-radius: var(--radius-xs);
  cursor: pointer;
}

.agent-log-error {
  flex-basis: 100%;
  color: var(--color-neutral-500);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
