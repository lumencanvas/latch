<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { KeyRound } from 'lucide-vue-next'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { resetSecretsAsker, setSecretsAsker, type SecretsAsk, type SecretsChoice } from '@/services/security/exportSecrets'

/**
 * Asked before your own Copy flow / Export writes a flow holding secrets (passwords, tokens, API
 * keys). Leaving them out is focused by default; Escape cancels.
 */
const ask = ref<SecretsAsk | null>(null)
let pending: ((c: SecretsChoice) => void) | null = null

const isOpen = computed(() => ask.value !== null)
const dialogRef = ref<HTMLElement | null>(null)
const { onKeydown } = useDialogA11y({ isOpen: () => isOpen.value, container: dialogRef, onClose: () => decide('cancel') })

const verb = computed(() => (ask.value?.action === 'copy' ? 'Copy' : 'Export'))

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
            This flow holds secrets
          </h2>
        </div>
        <div class="modal-body">
          <p id="export-secrets-desc">
            {{ ask.action === 'export-all' ? ask.flowName : `“${ask.flowName}”` }} {{ ask.action === 'export-all' ? 'have' : 'has' }} {{ ask.count }} password{{ ask.count === 1 ? '' : 's' }}, token{{ ask.count === 1 ? '' : 's' }} or
            key{{ ask.count === 1 ? '' : 's' }} typed into its nodes. Anyone who gets the {{ ask.action === 'copy' ? 'text' : 'file' }}
            can read {{ ask.count === 1 ? 'it' : 'them' }}.
          </p>
          <p class="hint">
            Left out, those fields are empty in the copy: whoever opens it types their own. Include them only for your own
            backup or someone you'd give the keys to.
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
            class="btn btn-secondary"
            @click="decide('keep')"
          >
            {{ verb }} with secrets
          </button>
          <button
            class="btn btn-primary"
            data-autofocus
            @click="decide('remove')"
          >
            {{ verb }} without secrets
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
  max-width: 480px;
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
  padding: var(--space-4);
  font-size: var(--font-size-xs);
  line-height: 1.5;
}

.modal-body p {
  margin: 0 0 var(--space-3) 0;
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
