<script setup lang="ts">
/** Trying a request template before it's saved: a value for each parameter, and what came back. */
import { computed } from 'vue'
import { Loader2, Play } from '@lucide/vue'
import type { ParameterRow, TestResult } from '@/composables/useHttpTemplateForm'

const props = defineProps<{ testing: boolean; result: TestResult | null }>()
const emit = defineEmits<{ run: [] }>()
const parameters = defineModel<ParameterRow[]>('parameters', { required: true })

const answer = computed(() => {
  if (!props.result || 'error' in props.result) return null
  const { body } = props.result
  return typeof body === 'string' ? body || 'It answered with nothing' : JSON.stringify(body, null, 2)
})
</script>

<template>
  <section class="test">
    <div class="head">
      <h3>Test</h3>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        :disabled="testing"
        @click="emit('run')"
      >
        <Loader2
          v-if="testing"
          class="spin"
        />
        <Play v-else />
        {{ testing ? 'Testing...' : 'Run Test' }}
      </button>
    </div>

    <template
      v-for="p in parameters"
      :key="p.key"
    >
      <div
        v-if="p.name.trim()"
        class="value"
      >
        <label :for="`template-try-${p.key}`">{{ p.name }}</label>
        <input
          :id="`template-try-${p.key}`"
          v-model="p.trial"
          type="text"
          class="input input-sm"
          :placeholder="p.own"
        >
      </div>
    </template>

    <div aria-live="polite">
      <p
        v-if="result && 'error' in result"
        class="result error"
      >
        {{ result.error }}
      </p>
      <pre
        v-else-if="answer !== null"
        class="result"
      >{{ answer }}</pre>
    </div>
  </section>
</template>

<style scoped>
.test {
  padding: var(--space-3);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

h3 {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

.value {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.value label {
  width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--font-size-sm);
}

.value input {
  flex: 1;
  min-width: 0;
}

.result {
  max-height: 200px;
  margin: var(--space-3) 0 0;
  padding: var(--space-3);
  overflow: auto;
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.result.error {
  background: var(--color-error-50);
  border-color: var(--color-error-200);
  color: var(--color-error-700);
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
