<script setup lang="ts">
/** The Local AI Models dialog. What's in it is `components/aiModels/`, fetched when it first opens. */
import { computed, defineAsyncComponent, ref } from 'vue'
import { Brain, X } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { aiInference } from '@/services/ai/AIInference'
import { webLLMService } from '@/services/ai/WebLLMService'
import { useDialogA11y } from '@/composables/useDialogA11y'
import { useServiceState } from '@/composables/useServiceState'

const ModelManager = defineAsyncComponent(() => import('@/components/aiModels/ModelManager.vue'))

const uiStore = useUIStore()
const close = () => uiStore.closeAIModelManager()

const dialogRef = ref<HTMLElement | null>(null)
const { onKeydown } = useDialogA11y({
  isOpen: () => uiStore.aiModelManagerOpen,
  container: dialogRef,
  onClose: close,
})

const tasksLoaded = useServiceState(aiInference, () => [...aiInference.getState().loadedModels.values()].filter((m) => m.state === 'ready').length)
const chatLoaded = useServiceState(webLLMService, () => webLLMService.loadedModels().length)
const loadedCount = computed(() => tasksLoaded.value + chatLoaded.value)
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="uiStore.aiModelManagerOpen"
        class="ai-modal-overlay"
        @click.self="close"
        @keydown="onKeydown"
      >
        <div
          ref="dialogRef"
          class="ai-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-modal-title"
        >
          <div class="modal-header">
            <div class="header-left">
              <Brain
                :size="20"
                class="header-icon"
              />
              <h2
                id="ai-modal-title"
                class="modal-title"
              >
                Local AI Models
              </h2>
              <span class="model-count">{{ loadedCount }} loaded</span>
            </div>
            <button
              class="close-btn"
              aria-label="Close AI model manager"
              @click="close"
            >
              <X :size="20" />
            </button>
          </div>

          <ModelManager />

          <div class="modal-footer">
            <span class="footer-hint">
              Models from <a
                href="https://huggingface.co/models?library=transformers.js"
                target="_blank"
                rel="noopener"
              >Hugging Face Hub</a>
            </span>
            <button
              class="btn btn-secondary"
              @click="close"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ai-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: var(--space-6);
}

.ai-modal {
  width: 100%;
  max-width: 750px;
  max-height: 85vh;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-300);
  box-shadow: 8px 8px 0 0 var(--color-neutral-400);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4);
  background: linear-gradient(135deg, #7C3AED 0%, #A855F7 100%);
  border-bottom: 2px solid #6D28D9;
}

.header-left {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.header-icon {
  color: white;
}

.modal-title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: white;
}

.model-count {
  font-size: var(--font-size-xs);
  color: rgba(255, 255, 255, 0.8);
  padding: 2px var(--space-2);
  background: rgba(255, 255, 255, 0.2);
  border-radius: 2px;
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  background: none;
  border: none;
  color: rgba(255, 255, 255, 0.8);
  cursor: pointer;
  transition: color var(--transition-fast);
}

.close-btn:hover {
  color: white;
}

.modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  background: var(--color-neutral-50);
  border-top: 1px solid var(--color-neutral-200);
}

.footer-hint {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.footer-hint a {
  color: #A855F7;
  text-decoration: none;
}

.footer-hint a:hover {
  text-decoration: underline;
}

.modal-footer .btn-secondary {
  padding: var(--space-2) var(--space-4);
  background: var(--color-neutral-200);
  border: none;
  color: var(--color-neutral-700);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.modal-footer .btn-secondary:hover {
  background: var(--color-neutral-300);
}

/* Transitions */
.modal-enter-active,
.modal-leave-active {
  transition: all 0.2s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .ai-modal,
.modal-leave-to .ai-modal {
  transform: scale(0.95);
}
</style>
