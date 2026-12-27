<script setup lang="ts">
/** The samples that aren't in the library yet. One is downloaded only when it's added, or when a node first uses it. */
import { computed, reactive } from 'vue'
import { Plus, Sparkles } from '@lucide/vue'
import { SAMPLES, type Sample } from '@/services/assets/samples'
import { useAssetsStore } from '@/stores/assets'
import { formatBytes } from '@/utils/formatBytes'

const assetsStore = useAssetsStore()
const notKept = computed(() => SAMPLES.filter((s) => !assetsStore.getAssetById(s.id)))

const adding = reactive(new Set<string>())
async function addSample(s: Sample): Promise<void> {
  adding.add(s.id)
  await assetsStore.addSample(s.id)
  adding.delete(s.id)
}
</script>

<template>
  <section
    v-if="notKept.length && !assetsStore.searchQuery"
    class="samples"
    aria-label="Samples"
  >
    <h3 class="samples-title">
      <Sparkles :size="12" /> Samples
    </h3>
    <p class="samples-hint">
      Models, motions and sounds to try. Nothing downloads until you add one, or a node uses it.
    </p>
    <ul class="sample-list">
      <li
        v-for="s in notKept"
        :key="s.id"
        class="sample"
      >
        <div class="sample-info">
          <span class="sample-name">{{ s.name }}</span>
          <span class="sample-desc">{{ s.description }}</span>
          <span class="sample-meta">{{ formatBytes(s.bytes) }} · {{ s.licence }} · {{ s.credit }}</span>
        </div>
        <button
          type="button"
          class="sample-add"
          :disabled="adding.has(s.id)"
          :aria-label="`Add ${s.name} to your library`"
          @click="addSample(s)"
        >
          <Plus :size="14" />
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.samples {
  margin-top: var(--space-3);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-neutral-200);
}

.samples-title {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin: 0 0 var(--space-1);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}

.samples-hint {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.sample-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.sample {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-neutral-200);
  border-radius: var(--radius-sm);
}

.sample-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sample-name {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
}

.sample-desc,
.sample-meta {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.sample-meta {
  color: var(--color-neutral-400);
}

.sample-add {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border: 1px solid var(--color-neutral-300);
  border-radius: var(--radius-xs);
  background: var(--color-neutral-0);
  color: var(--color-neutral-600);
  cursor: pointer;
}

.sample-add:hover:not(:disabled) {
  border-color: var(--color-primary-400);
  color: var(--color-primary-600);
}

.sample-add:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}
</style>
