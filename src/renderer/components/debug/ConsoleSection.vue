<script setup lang="ts">
/** The Debug panel's console: what the page logged while it was open, the newest first. */
import { computed } from 'vue'
import { Terminal } from '@lucide/vue'
import type { ConsoleMessage } from '@/composables/useConsoleCapture'
import DebugSection from './DebugSection.vue'

const props = defineProps<{
  messages: ConsoleMessage[]
  /** Errors here and in the nodes. */
  errors: number
}>()
const emit = defineEmits<{ clear: [] }>()

const newestFirst = computed(() => props.messages.slice().reverse())
const warnings = computed(() => props.messages.filter((m) => m.type === 'warn').length)

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
</script>

<template>
  <DebugSection
    title="Console"
    :clears="messages.length ? 'Clear console' : undefined"
    @clear="emit('clear')"
  >
    <template #icon>
      <Terminal :size="12" />
    </template>
    <template #actions>
      <span
        v-if="warnings > 0"
        class="warn-badge"
        :title="`Warnings: ${warnings}`"
      >{{ warnings }}</span>
      <span
        v-if="errors > 0"
        class="error-badge"
        :title="`Errors: ${errors}`"
      >{{ errors }}</span>
    </template>
    <div class="console-content">
      <div
        v-if="messages.length === 0"
        class="empty-state"
      >
        No messages
      </div>
      <div
        v-for="msg in newestFirst"
        :key="msg.id"
        class="console-message"
        :class="msg.type"
      >
        <div class="msg-header">
          <span class="msg-type">{{ msg.type }}</span>
          <span class="msg-time">{{ formatTime(msg.timestamp) }}</span>
        </div>
        <pre class="msg-text">{{ msg.message }}</pre>
      </div>
    </div>
  </DebugSection>
</template>

<style scoped>
.warn-badge,
.error-badge {
  padding: 0 var(--space-1);
  font-size: 10px;
  font-weight: var(--font-weight-bold);
  border-radius: 8px;
  min-width: 16px;
  text-align: center;
}

.warn-badge {
  background: var(--color-warning);
  color: var(--color-neutral-900);
}

.error-badge {
  background: var(--color-error);
  color: white;
}

.console-content {
  flex: 1;
  overflow-y: auto;
  max-height: 320px;
  background: var(--color-neutral-900);
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

/* Each log renders as its own card so entries never blur together. */
.console-message {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.4;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--color-neutral-800);
  border-left: 3px solid var(--color-neutral-600);
  border-radius: var(--radius-sm);
}

.console-message.log {
  color: var(--color-neutral-300);
  border-left-color: var(--color-neutral-500);
}

.console-message.info {
  color: #7dd3fc;
  border-left-color: #7dd3fc;
}

.console-message.warn {
  color: #fbbf24;
  border-left-color: #fbbf24;
  background: rgba(251, 191, 36, 0.1);
}

.console-message.error {
  color: #f87171;
  border-left-color: #f87171;
  background: rgba(248, 113, 113, 0.1);
}

.msg-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.msg-type {
  text-transform: uppercase;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.04em;
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
}

.msg-time {
  color: var(--color-neutral-500);
  font-size: 10px;
  flex-shrink: 0;
}

.msg-text {
  margin: 0;
  word-break: break-word;
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.4;
}

.empty-state {
  padding: var(--space-3);
  text-align: center;
  color: var(--color-neutral-500);
  font-style: italic;
  background: var(--color-neutral-900);
}
</style>
