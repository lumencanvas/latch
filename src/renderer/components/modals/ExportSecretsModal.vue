<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { KeyRound } from '@lucide/vue'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { resetSecretsAsker, setSecretsAsker, type SecretsAsk, type SecretsChoice } from '@/services/security/exportSecrets'

/**
 * Asked before your own Copy flow / Export writes a flow holding secrets (passwords, tokens, API
 * keys, credentials typed into text). It lists each value holding one, masked, with a box to
 * include it (decision 28); none is ticked, so leaving them all out is the default, and the main
 * button is focused. Escape cancels.
 */
const ask = ref<SecretsAsk | null>(null)
const picked = ref<Set<string>>(new Set())
let pending: ((c: SecretsChoice) => void) | null = null

const isOpen = computed(() => ask.value !== null)
const dialogRef = ref<HTMLElement | null>(null)
const { onKeydown } = useDialogA11y({ isOpen: () => isOpen.value, container: dialogRef, onClose: () => decide('cancel') })

const verb = computed(() => (ask.value?.action === 'copy' ? 'Copy' : 'Export'))
const total = computed(() => ask.value?.items.length ?? 0)
const allPicked = computed(() => total.value > 0 && picked.value.size === total.value)
const somePicked = computed(() => picked.value.size > 0 && !allPicked.value)
/** Name the flow on each row when they come from more than one (subflows, Export all). */
const manyFlows = computed(() => new Set(ask.value?.items.map((i) => i.flowName)).size > 1)
const plural = computed(() => (total.value === 1 ? '' : 's'))
const confirmLabel = computed(() => {
  const n = picked.value.size
  if (!n) return `${verb.value} without them`
  if (n === total.value) return `${verb.value} with ${n === 1 ? 'it' : 'all'}`
  return `${verb.value} with ${n} of ${total.value}`
})

function toggle(key: string) {
  const next = new Set(picked.value)
  if (!next.delete(key)) next.add(key)
  picked.value = next
}
function toggleAll() {
  picked.value = allPicked.value ? new Set() : new Set(ask.value?.items.map((i) => i.key))
}

function decide(c: SecretsChoice) {
  const resolve = pending
  pending = null
  ask.value = null
  resolve?.(c)
}

onMounted(() => {
  setSecretsAsker((a) => new Promise<SecretsChoice>((resolve) => {
    pending?.('cancel')
    pending = resolve
    picked.value = new Set()
    ask.value = a
  }))
})
onUnmounted(() => {
  pending?.('cancel')
  pending = null
  resetSecretsAsker()
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="ask"
      class="modal-overlay"
      @keydown="onKeydown"
    >
      <div
        ref="dialogRef"
        class="modal-container"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="export-secrets-title"
        aria-describedby="export-secrets-desc"
      >
        <div class="modal-header">
          <KeyRound :size="18" />
          <h2
            id="export-secrets-title"
            class="modal-title"
          >
            {{ ask.action === 'export-all' ? 'Your flows hold secrets' : 'This flow holds secrets' }}
          </h2>
        </div>
        <div class="modal-body">
          <p id="export-secrets-desc">
            {{ ask.action === 'export-all' ? ask.flowName : `“${ask.flowName}”` }} {{ ask.action === 'export-all' ? 'have' : 'has' }}
            {{ total }} secret{{ plural }}: password{{ plural }}, token{{ plural }} or key{{ plural }}. Anyone who gets the
            {{ ask.action === 'copy' ? 'text' : 'file' }} can read the ones you include.
          </p>
          <label class="secret-all">
            <input
              type="checkbox"
              :checked="allPicked"
              :indeterminate="somePicked"
              @change="toggleAll"
            >
            Include all
          </label>
          <ul
            class="secret-list"
            aria-label="Secrets to include"
          >
            <li
              v-for="item in ask.items"
              :key="item.key"
            >
              <label class="secret-row">
                <input
                  type="checkbox"
                  :checked="picked.has(item.key)"
                  @change="toggle(item.key)"
                >
                <span class="secret-text">
                  <span class="secret-where">
                    <template v-if="manyFlows">{{ item.flowName }} › </template>{{ item.where }} · {{ item.control }}
                  </span>
                  <span class="secret-detail">
                    <span class="secret-kind">{{ item.kind === 'field' ? 'Password field' : 'In text' }}</span>
                    <code class="secret-preview">{{ item.preview }}</code>
                  </span>
                </span>
              </label>
            </li>
          </ul>
          <p class="hint">
            Left out, a password field is empty in the copy and a key in text is cut out of it, the rest kept:
            whoever opens it types their own. Include one only for your own backup or someone you'd give the keys to.
          </p>
        </div>
        <div class="modal-actions">
          <button
            class="btn btn-ghost"
            @click="decide('cancel')"
          >
            Cancel
          </button>
          <button
            class="btn btn-primary"
            data-autofocus
            @click="decide({ keep: new Set(picked) })"
          >
            {{ confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
  background: rgba(0, 0, 0, 0.5);
  z-index: 10000;
}

.modal-container {
  width: 100%;
  max-width: 520px;
  max-height: calc(100vh - 2 * var(--space-4));
  display: flex;
  flex-direction: column;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 6px 6px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
}

.modal-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-bottom: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-50);
}

.modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.modal-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: var(--space-4);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.modal-body p {
  margin: 0 0 var(--space-3) 0;
}

.secret-all {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  font-weight: var(--font-weight-bold);
  cursor: pointer;
}

.secret-list {
  list-style: none;
  margin: 0 0 var(--space-3) 0;
  padding: 0;
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--color-neutral-300);
}

.secret-list li + li {
  border-top: 1px solid var(--color-neutral-200);
}

.secret-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2);
  cursor: pointer;
}

.secret-row input,
.secret-all input {
  flex: none;
  margin: 2px 0 0 0;
}

.secret-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.secret-where {
  overflow-wrap: anywhere;
}

.secret-detail {
  display: flex;
  gap: var(--space-2);
  min-width: 0;
  color: var(--color-neutral-600);
}

.secret-kind {
  flex: none;
}

.secret-preview {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: inherit;
}

.hint {
  color: var(--color-neutral-600);
}

.modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 2px solid var(--color-neutral-800);
}
</style>
