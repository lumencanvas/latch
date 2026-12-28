<script setup lang="ts">
/** The Debug panel's node errors, the newest first. A row shows its node. */
import { computed } from 'vue'
import { AlertCircle } from '@lucide/vue'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'
import DebugSection from './DebugSection.vue'

const runtime = useRuntimeStore()
const ui = useUIStore()
const newestFirst = computed(() => runtime.recentErrors.slice().reverse())
</script>

<template>
  <DebugSection
    v-if="newestFirst.length > 0"
    title="Runtime Errors"
    clears="Clear errors"
    @clear="runtime.clearErrors()"
  >
    <template #icon>
      <AlertCircle
        :size="12"
        class="error-icon"
      />
    </template>
    <div class="errors-content">
      <button
        v-for="error in newestFirst"
        :key="error.id"
        type="button"
        class="error-item"
        :aria-label="`Show error node ${error.nodeName}: ${error.message}`"
        @click="ui.inspectNode(error.nodeId)"
      >
        <span class="error-node">{{ error.nodeName }}</span>
        <span class="error-msg">{{ error.message }}</span>
      </button>
    </div>
  </DebugSection>
</template>

<style scoped>
.error-icon {
  color: var(--color-error);
}

.errors-content {
  max-height: 120px;
  overflow-y: auto;
}

.error-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  border: none;
  border-bottom: 1px solid var(--color-neutral-100);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  transition: background var(--transition-fast);
}

.error-item:hover {
  background: var(--color-error-50);
}

.error-item:focus-visible {
  outline: 2px solid var(--color-primary-500);
  outline-offset: -2px;
}

.error-node {
  font-weight: var(--font-weight-semibold);
  color: var(--color-error);
}

.error-msg {
  color: var(--color-neutral-600);
  font-size: 11px;
}
</style>
