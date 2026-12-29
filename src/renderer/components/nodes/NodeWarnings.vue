<script setup lang="ts">
/** What a node needs that this computer or browser has no way to give, and what to do instead. */
import { computed } from 'vue'
import { AlertTriangle } from '@lucide/vue'
import type { NodeDefinition } from '@/stores/nodes'
import { resolveNodeRequirement } from '@/utils/platform'

const props = defineProps<{ definition: NodeDefinition }>()

const missing = computed(() => (props.definition.requires ?? []).map((r) => resolveNodeRequirement(r)).filter((s) => !s.available))
</script>

<template>
  <div
    v-if="missing.length"
    class="node-capability-warning"
    role="status"
  >
    <div
      v-for="(warning, i) in missing"
      :key="i"
      class="capability-warning-row"
      :title="warning.suggestion"
    >
      <AlertTriangle
        :size="13"
        aria-hidden="true"
      />
      <span class="capability-warning-text">{{ warning.reason }} {{ warning.suggestion }}</span>
    </div>
  </div>
</template>

<style scoped>
.node-capability-warning {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  max-width: 240px; /* it wraps, rather than widen the node */
  margin: var(--space-2) var(--space-2) 0;
  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-sm);
}

.capability-warning-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1);
  color: var(--color-warning);
}

.capability-warning-row svg {
  flex-shrink: 0;
  margin-top: 1px;
}

.capability-warning-text {
  font-size: 11px;
  line-height: 1.35;
  color: var(--color-neutral-700);
}
</style>
