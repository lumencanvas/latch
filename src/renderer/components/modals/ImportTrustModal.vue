<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { ShieldAlert } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'
import {
  setImportTrustResolver,
  resetImportTrustResolver,
  type FlowTrustSummary,
  type ImportTrustDecision,
} from '@/services/security/flowTrust'

/**
 * Import trust prompt — shown before a flow FILE carrying executable code
 * (Function / Expression nodes) is imported, and in a shorter form (open or cancel) before a file
 * without code that can reach the camera, devices or the network (decision 53). Registers itself as the
 * flowTrust resolver on mount; the safe choice is focused by default ("open with code disabled",
 * or Cancel for a file without code), Escape cancels the import.
 */
/** `play`: shown by the standalone player before a shared flow with code starts (decision 8′b). */
const props = withDefaults(defineProps<{ mode?: 'import' | 'play' }>(), { mode: 'import' })
const playing = computed(() => props.mode === 'play')
/** A file without code that can still reach the camera, devices or the network (decision 53). */
const reachOnly = computed(() => summary.value !== null && summary.value.codeNodes.length === 0)

const summary = ref<FlowTrustSummary | null>(null)
let pending: ((d: ImportTrustDecision) => void) | null = null


const MAX_LISTED = 8
const listed = computed(() => summary.value?.codeNodes.slice(0, MAX_LISTED) ?? [])
const hiddenCount = computed(() => Math.max(0, (summary.value?.codeNodes.length ?? 0) - MAX_LISTED))

function decide(d: ImportTrustDecision) {
  const resolve = pending
  pending = null
  summary.value = null
  resolve?.(d)
}

onMounted(() => {
  setImportTrustResolver((s) => new Promise<ImportTrustDecision>((resolve) => {
    // A second import while one prompt is open: cancel the stale one (fail closed).
    pending?.('cancel')
    pending = resolve
    summary.value = s
  }))
})

onUnmounted(() => {
  pending?.('cancel')
  pending = null
  resetImportTrustResolver()
})
</script>

<template>
  <DialogFrame
    :open="summary !== null"
    :title="reachOnly ? 'This file can reach your devices or the network' : playing ? 'This flow contains code' : 'This file contains code'"
    :icon="ShieldAlert"
    :width="560"
    :layer="1"
    role="alertdialog"
    aria-describedby="import-trust-desc"
    persistent
    small
    @close="decide('cancel')"
  >
    <template v-if="summary && reachOnly">
      <p
        id="import-trust-desc"
        class="lead"
      >
        When it runs, this flow can:
      </p>
      <ul class="cap-list">
        <li
          v-for="c in summary.reach"
          :key="c"
        >
          {{ c }}
        </li>
      </ul>
      <p class="hint">
        Your browser may not ask again for what you have already allowed this site, so open
        files only from people you trust. It doesn't start until you press Play.
      </p>
    </template>
    <template v-else-if="summary">
      <p
        id="import-trust-desc"
        class="lead"
      >
        {{ summary.codeNodes.length }} node{{ summary.codeNodes.length === 1 ? '' : 's' }} in this
        {{ playing ? 'flow' : 'file' }} run JavaScript on your machine. LATCH restricts some browser features for node code,
        but this is not a full sandbox{{ playing ? ': trusted code could read or change the LATCH flows kept in this browser, and what it changes there stays' : '' }}. Only run code from people you trust.
      </p>

      <ul class="code-list">
        <li
          v-for="n in listed"
          :key="n.flowName + n.nodeId"
          class="code-item"
        >
          <span class="code-what"><strong>{{ n.type }}</strong> in “{{ n.flowName }}” {{ n.what }}</span>
          <code
            v-if="n.preview"
            class="code-preview"
          >{{ n.preview }}</code>
        </li>
        <li
          v-if="hiddenCount"
          class="code-more"
        >
          …and {{ hiddenCount }} more
        </li>
      </ul>

      <template v-if="summary.capabilities.length">
        <h3 class="section-title">
          This flow can also
        </h3>
        <ul class="cap-list">
          <li
            v-for="c in summary.capabilities"
            :key="c"
          >
            {{ c }}
          </li>
        </ul>
      </template>

      <p
        v-if="playing"
        class="hint"
      >
        Without code, the flow plays with its code nodes switched off; parts of it may not work.
      </p>
      <p
        v-else
        class="hint"
      >
        With code disabled, the flow opens normally and code nodes stay off until you
        review them and click <em>Enable code</em> (or edit their code).
      </p>
    </template>
    <template #actions>
      <template v-if="reachOnly">
        <button
          class="btn btn-ghost"
          data-autofocus
          @click="decide('cancel')"
        >
          Cancel
        </button>
        <button
          class="btn btn-primary"
          @click="decide('trust')"
        >
          Open
        </button>
      </template>
      <template v-else>
        <button
          class="btn btn-ghost"
          @click="decide('cancel')"
        >
          Cancel
        </button>
        <button
          class="btn btn-secondary"
          @click="decide('trust')"
        >
          Trust and run
        </button>
        <button
          class="btn btn-primary"
          data-autofocus
          @click="decide('disable')"
        >
          {{ playing ? 'Play without code' : 'Open with code disabled' }}
        </button>
      </template>
    </template>
  </DialogFrame>
</template>

<style scoped>
.lead { margin: 0 0 var(--space-3) 0; }

.code-list,
.cap-list {
  margin: 0 0 var(--space-3) 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.code-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  border: 1px solid var(--color-neutral-300);
  background: var(--color-neutral-50);
}

.code-preview {
  display: block;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-size: 11px;
  color: var(--color-neutral-700);
}

.code-more { color: var(--color-neutral-600); }

.cap-list li::before { content: '• '; }

.section-title {
  margin: 0 0 var(--space-2) 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
  color: var(--color-neutral-600);
}

.hint {
  margin: 0;
  color: var(--color-neutral-600);
}
</style>
