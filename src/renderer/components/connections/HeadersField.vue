<script setup lang="ts">
/**
 * Headers to send, a connection's own or a template's. A saved one that can be a key shows only its name (redactSecrets.ts),
 * and keeps its value until another is typed or it gets another name.
 */
import { ref, watch } from 'vue'
import { REDACTED_SECRET } from '@/services/connections/redactSecrets'
import { isSecretHeader } from '@/services/connections/secretPlaces'
import RowList from './RowList.vue'

interface Row { key: number; name: string; value: string }

defineProps<{ title: string; description?: string }>()
const headers = defineModel<Record<string, string>>()

let nextKey = 0
const row = (name = '', value = ''): Row => ({ key: nextKey++, name, value })

const rows = ref<Row[]>([])
const named = () => Object.fromEntries(rows.value.filter((r) => r.name.trim()).map((r) => [r.name.trim(), r.value]))

// Rows still without a name are only here, so what's typed isn't read back over them.
watch(headers, (now) => {
  if (JSON.stringify(now ?? {}) !== JSON.stringify(named())) rows.value = Object.entries(now ?? {}).map(([name, value]) => row(name, value))
}, { immediate: true })
watch(rows, () => {
  if (JSON.stringify(headers.value ?? {}) !== JSON.stringify(named())) headers.value = named()
}, { deep: true })

const isKept = (r: Row) => r.value === REDACTED_SECRET
function rename(r: Row, name: string): void {
  if (isKept(r)) r.value = '' // it's kept under the name it had
  r.name = name
}
</script>

<template>
  <div>
    <RowList
      v-slot="{ row: header }"
      v-model="rows"
      :title="title"
      what="header"
      empty="None"
      :make="row"
    >
      <input
        type="text"
        class="input input-sm name"
        aria-label="Header name"
        placeholder="Authorization"
        autocomplete="off"
        spellcheck="false"
        :value="header.name"
        @input="rename(header, ($event.target as HTMLInputElement).value)"
      >
      <input
        :type="isSecretHeader(header.name, header.value || '?') ? 'password' : 'text'"
        class="input input-sm value"
        :aria-label="`Value of ${header.name || 'the header'}`"
        :placeholder="isKept(header) ? 'Saved. Type here to replace it' : 'Value'"
        autocomplete="off"
        :value="isKept(header) ? '' : header.value"
        @input="header.value = ($event.target as HTMLInputElement).value"
      >
    </RowList>
    <span
      v-if="description"
      class="description"
    >{{ description }}</span>
  </div>
</template>

<style scoped>
.name {
  flex: 1 1 120px;
  min-width: 0;
}

.value {
  flex: 2 1 160px;
  min-width: 0;
}

.description {
  display: block;
  color: var(--color-neutral-500);
  font-size: var(--font-size-xs);
  line-height: 1.4;
}
</style>
