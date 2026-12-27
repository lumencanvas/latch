<script setup lang="ts">
/** A phone that asks to join Phone Remote, wherever the person at the computer is in the app. */
import { computed } from 'vue'
import { Smartphone } from '@lucide/vue'
import { useRemoteStore } from '@/stores/remote'

const remote = useRemoteStore()
/** The dialog lists them itself. */
const asking = computed(() => (remote.dialog ? [] : remote.asking))
</script>

<template>
  <div
    class="phone-asks"
    role="region"
    aria-label="Phones asking to join"
    aria-live="polite"
  >
    <div
      v-for="p in asking"
      :key="p.id"
      class="ask"
    >
      <Smartphone :size="18" />
      <p>
        <strong>{{ p.name }}</strong> wants to play your Control Panel. It shows <strong class="code">{{ p.code }}</strong>.
      </p>
      <button
        type="button"
        class="btn btn-ghost"
        :aria-label="`Don’t allow ${p.name}, ${p.code}`"
        @click="remote.remove(p.id)"
      >
        No
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :aria-label="`Allow ${p.name}, ${p.code}`"
        @click="remote.allow(p.id)"
      >
        Allow
      </button>
    </div>
  </div>
</template>

<style scoped>
.phone-asks {
  position: fixed;
  right: var(--space-4);
  bottom: var(--space-10);
  z-index: 9998;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: min(420px, calc(100vw - 2 * var(--space-4)));
}

.ask {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-3);
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 4px 4px 0 0 var(--color-neutral-800);
  color: var(--color-neutral-800);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
}

.ask p {
  flex: 1 1 auto;
  margin: 0;
}

.code {
  letter-spacing: 0.1em;
}
</style>
