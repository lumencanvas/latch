<script setup lang="ts">
/** Which language runs nodes of this type, where both can: for comparing them, or changing one. */
import type { NodeDefinition } from '@/stores/nodes'
import { runInTypeScript, typesInTypeScript } from '@/engine/hybrid/placement'

defineProps<{ definition: NodeDefinition }>()
</script>

<template>
  <div class="runs-in-row">
    <label for="runs-in">Runs in</label>
    <select
      id="runs-in"
      :value="typesInTypeScript.has(definition.id) ? 'ts' : 'rust'"
      :title="`Every ${definition.name} node, from the next Play. Both give the same outputs.`"
      @change="runInTypeScript(definition.id, ($event.target as HTMLSelectElement).value === 'ts')"
    >
      <option value="rust">
        Rust
      </option>
      <option value="ts">
        TypeScript
      </option>
    </select>
  </div>
</template>

<style scoped>
.runs-in-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-4);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
  border-bottom: 1px solid var(--color-neutral-100);
}

select {
  padding: 1px 4px;
  font-family: inherit;
  font-size: var(--font-size-xs);
  color: inherit;
  background: transparent;
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-xs);
}
</style>
