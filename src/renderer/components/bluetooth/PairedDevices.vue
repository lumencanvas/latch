<script setup lang="ts">
/** Devices this browser was allowed to use before: use one again without the chooser, or forget it. */
import { onMounted, ref } from 'vue'
import { X } from '@lucide/vue'
import { BleAdapter } from '@/services/connections/adapters/BleAdapter'
import type { PairedDevice } from '@/composables/useBluetoothPairing'

defineProps<{ action: string }>()
const emit = defineEmits<{ use: [device: PairedDevice] }>()

const devices = ref<(PairedDevice & { connected: boolean })[]>([])

async function refresh(): Promise<void> {
  devices.value = await BleAdapter.listKnownDevices().catch(() => [])
}
onMounted(refresh)

async function forget(id: string): Promise<void> {
  await BleAdapter.forgetDevice(id).catch(() => { /* the browser may refuse; the list says what's left */ })
  await refresh()
}
</script>

<template>
  <div
    v-if="devices.length"
    class="paired"
  >
    <p class="paired-title">
      Paired devices
    </p>
    <ul class="paired-list">
      <li
        v-for="device in devices"
        :key="device.id"
        class="paired-row"
      >
        <span
          class="paired-dot"
          :class="{ on: device.connected }"
          :title="device.connected ? 'Connected' : 'Not connected'"
          aria-hidden="true"
        />
        <span class="paired-name">{{ device.name }}</span>
        <button
          class="paired-use"
          @click="emit('use', device)"
        >
          {{ action }}
        </button>
        <button
          class="paired-forget"
          :aria-label="`Forget ${device.name}`"
          title="Forget this device"
          @click="forget(device.id)"
        >
          <X :size="13" />
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.paired {
  margin-top: var(--space-4);
  border-top: 1px solid var(--color-neutral-200);
  padding-top: var(--space-3);
}

.paired-title {
  margin: 0 0 var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wide);
  color: var(--color-neutral-500);
}

.paired-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.paired-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
}

.paired-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 auto;
  background: var(--color-neutral-300);
}

.paired-dot.on {
  background: var(--color-success);
}

.paired-name {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-800);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.paired-use {
  flex: 0 0 auto;
  padding: 3px 10px;
  border: 1px solid var(--color-neutral-300);
  background: var(--color-neutral-0, #fff);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
  cursor: pointer;
}

.paired-use:hover {
  border-color: var(--color-protocol-ble);
  color: var(--color-protocol-ble);
}

.paired-forget {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--color-neutral-400);
  cursor: pointer;
}

.paired-forget:hover {
  color: var(--color-error);
}
</style>
