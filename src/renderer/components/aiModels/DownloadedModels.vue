<script setup lang="ts">
/** The models on this computer's disk, biggest first, and deleting them. */
import { computed } from 'vue'
import { HardDrive, Trash2 } from '@lucide/vue'
import type { AIState } from '@/services/ai/AIInference'
import { webLLMService } from '@/services/ai/WebLLMService'
import { formatBytes } from '@/utils/formatBytes'
import { lastUsedOf, repoMatches } from '@/services/ai/modelInventory'
import { useServiceState } from '@/composables/useServiceState'
import UsedIn from './UsedIn.vue'
import type { ModelLibrary } from './useModelLibrary'

const props = defineProps<{ ai: AIState; library: ModelLibrary }>()

const chatLoaded = useServiceState(webLLMService, () => webLLMService.loadedModels())
/** Every model in memory now, whichever service runs it. */
const loaded = computed(() => [
  ...[...props.ai.loadedModels].filter(([, m]) => m.state === 'ready').map(([key]) => key.slice(key.indexOf(':') + 1)),
  ...chatLoaded.value,
])

const rows = computed(() => props.library.stored.map((s) => ({
  ...s,
  name: s.repo.split('/').pop() || s.repo,
  uses: props.library.usesOfRepo(s.repo),
  loaded: loaded.value.some((id) => repoMatches(s.repo, id)),
  lastUsed: ago(lastUsedOf(s.repo)),
})))
const unused = computed(() => rows.value.filter((r) => !r.uses.length && !r.loaded))
const total = (of: ReadonlyArray<{ bytes: number }>) => formatBytes(of.reduce((n, r) => n + r.bytes, 0))

function ago(at: number | null): string {
  if (!at) return 'never loaded here'
  const days = Math.floor((Date.now() - at) / 86_400_000)
  return days < 1 ? 'used today' : days === 1 ? 'used yesterday' : `used ${days} days ago`
}
</script>

<template>
  <section
    class="downloads"
    aria-labelledby="ai-storage-title"
  >
    <div class="head">
      <h3 id="ai-storage-title">
        <HardDrive :size="14" /> Downloaded models
      </h3>
      <span class="total">{{ rows.length ? total(rows) : 'none yet' }}</span>
      <button
        v-if="unused.length"
        class="btn btn-secondary btn-sm"
        :disabled="library.removing"
        :title="`Delete ${unused.length} downloaded model(s) that no flow uses and are not loaded. They download again if needed.`"
        @click="library.remove(unused.map((r) => r.repo))"
      >
        <Trash2 :size="13" />
        <span>Free {{ total(unused) }} unused</span>
      </button>
    </div>
    <ul v-if="rows.length">
      <li
        v-for="r in rows"
        :key="r.repo"
      >
        <span
          class="name"
          :title="r.repo"
        >{{ r.name }}</span>
        <span class="size">{{ formatBytes(r.bytes) }}</span>
        <span class="when">{{ r.loaded ? 'loaded now' : r.lastUsed }}</span>
        <UsedIn
          class="used"
          :uses="r.uses"
        />
        <button
          class="delete"
          :disabled="library.removing || r.loaded"
          :title="r.loaded ? 'Unload it first' : 'Delete the download (it downloads again if needed)'"
          :aria-label="`Delete ${r.name}`"
          @click="library.remove([r.repo])"
        >
          <Trash2 :size="12" />
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.downloads {
  padding: var(--space-3);
  border: 1px dashed var(--color-neutral-300);
  border-radius: var(--radius-sm);
}

.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

h3 {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-neutral-800);
}

.total {
  flex: 1;
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

ul {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  font-size: var(--font-size-xs);
}

li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 3px 0;
  border-top: 1px solid var(--color-neutral-100);
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-neutral-700);
}

.size {
  font-family: var(--font-mono);
  color: var(--color-neutral-500);
}

.when,
.used {
  color: var(--color-neutral-500);
  white-space: nowrap;
}

.delete {
  display: inline-flex;
  padding: 2px;
  color: var(--color-neutral-500);
  background: none;
  border: 0;
  cursor: pointer;
}

.delete:hover:not(:disabled) {
  color: var(--color-error);
}

.delete:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
