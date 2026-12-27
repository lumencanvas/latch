<script setup lang="ts">
/** The fields of a connection's settings: its name, what its type asks for, and when it connects. */
import { computed, useId } from 'vue'
import type { ConnectionForm } from '@/composables/useConnectionForm'
import type { ControlDefinition } from '@/stores/nodes'
import ClaspBridgeDownload from './ClaspBridgeDownload.vue'
import ClaspDiscovery from './ClaspDiscovery.vue'
import ClaspInfo from './ClaspInfo.vue'
import ProtocolFormFields from './ProtocolFormFields.vue'
import { connectionIcon } from './connectionIcons'

const props = defineProps<{ form: ConnectionForm }>()
const nameId = useId()

const BEHAVIOR: ControlDefinition[] = [
  { id: 'autoConnect', type: 'checkbox', label: 'Connect when LATCH starts', description: 'Connecting to something on this computer may make the browser ask about your local network.' },
  { id: 'autoReconnect', type: 'checkbox', label: 'Reconnect if it drops' },
  { id: 'reconnectDelay', type: 'number', label: 'Wait before reconnecting (ms)', default: 5000, props: { min: 0, step: 500 }, when: { autoReconnect: true } },
]
const isBehavior = (c: { id: string }) => BEHAVIOR.some((b) => b.id === c.id)
const own = computed(() => (props.form.type?.configControls ?? []).filter((c) => !isBehavior(c)))
/** Only a type that names reconnecting among its settings can. */
const behavior = computed(() => (props.form.type?.configControls.some((c) => c.id === 'autoReconnect') ? BEHAVIOR : BEHAVIOR.slice(0, 1)))
</script>

<template>
  <div
    v-if="form.type"
    class="connection-editor"
  >
    <p
      class="type"
      :style="{ color: form.type.color }"
    >
      <component
        :is="connectionIcon(form.type.icon)"
        :size="14"
        aria-hidden="true"
      />
      {{ form.type.name }}
    </p>
    <div class="input-wrapper">
      <label
        :for="nameId"
        class="input-label"
      >Name</label>
      <input
        :id="nameId"
        type="text"
        class="input input-sm"
        data-autofocus
        :placeholder="form.type.name"
        :value="form.values.name"
        @input="form.set({ ...form.values, name: ($event.target as HTMLInputElement).value })"
      >
    </div>

    <template v-if="form.type.id === 'clasp'">
      <ClaspInfo />
      <ClaspDiscovery
        :selected-url="String(form.values.url ?? '')"
        @select="form.set({ ...form.values, url: $event })"
      />
    </template>
    <ProtocolFormFields
      :controls="own"
      :values="form.values"
      @update:values="form.set($event)"
    />
    <ClaspBridgeDownload v-if="['osc', 'midi', 'serial'].includes(form.type.id)" />

    <h3>When to connect</h3>
    <ProtocolFormFields
      :controls="behavior"
      :values="form.values"
      @update:values="form.set($event)"
    />
  </div>
</template>

<style scoped>
.connection-editor {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.type {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin: 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
}

h3 {
  margin: 0;
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-neutral-200);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}
</style>
