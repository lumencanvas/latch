<script setup lang="ts">
/** The device that was picked, whether LATCH knows it, and what to do with it. */
import { Bluetooth, CheckCircle2, ChevronLeft } from '@lucide/vue'
import type { BleDeviceProfile } from '@/services/ble/defineDeviceProfile'
import type { BluetoothPairTarget } from '@/stores/ui'
import type { PairedDevice } from '@/composables/useBluetoothPairing'
import { profileIcon } from './profileIcon'

defineProps<{
  device: PairedDevice
  profile: BleDeviceProfile | null
  target: BluetoothPairTarget | null
  /** The name of the node made for this device, if LATCH has one. */
  ownNode: string | null
}>()
const emit = defineEmits<{ bind: []; add: [how: { generic: boolean }]; back: [] }>()
</script>

<template>
  <div
    class="result"
    aria-live="polite"
  >
    <div
      v-if="profile"
      class="result-card recognized"
    >
      <div class="result-badge">
        <CheckCircle2 :size="18" />
        <span>Recognized</span>
      </div>
      <component
        :is="profileIcon(profile)"
        :size="28"
        class="result-icon"
      />
      <p class="result-name">
        {{ profile.label }}
      </p>
      <p class="result-sub">
        {{ device.name || 'Unnamed device' }}
      </p>
      <p class="result-desc">
        {{ profile.description }}
      </p>
      <p
        v-if="target"
        class="result-note"
      >
        Binds to your <strong>{{ target.label || 'device' }}</strong> node.
      </p>
      <p
        v-else-if="!ownNode"
        class="result-note"
      >
        Adds a scanner and a device node, set up for it: they connect and list what it
        offers. Read it with a BLE Characteristic node.
      </p>
    </div>

    <div
      v-else
      class="result-card unknown"
    >
      <div class="result-badge muted">
        <Bluetooth :size="18" />
        <span>Unknown device</span>
      </div>
      <p class="result-name">
        {{ device.name || 'Unnamed device' }}
      </p>
      <p
        v-if="target"
        class="result-desc"
      >
        Not a device we recognize — it'll still be bound to your
        <strong>{{ target.label || 'device' }}</strong> node.
      </p>
      <p
        v-else
        class="result-desc"
      >
        Not a device we recognize — dropping a bound scanner + device node; add a
        characteristic node for the services it lists.
      </p>
    </div>

    <div class="result-actions">
      <button
        v-if="target"
        class="btn-primary"
        data-autofocus
        @click="emit('bind')"
      >
        Bind to this node
      </button>
      <template v-else>
        <button
          class="btn-primary"
          data-autofocus
          @click="emit('add', { generic: false })"
        >
          {{ ownNode ? `Add ${ownNode} node` : profile ? 'Add BLE nodes' : 'Add generic BLE nodes' }}
        </button>
        <button
          v-if="ownNode"
          class="btn-secondary"
          @click="emit('add', { generic: true })"
        >
          Use generic BLE nodes
        </button>
      </template>
      <button
        class="btn-ghost"
        @click="emit('back')"
      >
        <ChevronLeft :size="14" />
        <span>Back</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.result-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
  border: 2px solid var(--color-neutral-200);
  margin-bottom: var(--space-4);
}

.result-card.recognized {
  border-color: var(--color-success);
}

.result-badge {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--font-size-xs);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
  font-weight: var(--font-weight-bold);
  color: var(--color-success);
}

.result-badge.muted {
  color: var(--color-neutral-600);
}

.result-icon {
  color: var(--color-protocol-ble);
}

.result-name {
  margin: 0;
  font-size: 15px;
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-800);
}

.result-sub {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
}

.result-desc {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  max-width: 40ch;
  line-height: 1.5;
}

.result-note {
  margin: var(--space-1) 0 0 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  font-style: italic;
}

.result-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.btn-primary,
.btn-secondary,
.btn-ghost {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  padding: var(--space-3);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  cursor: pointer;
  border: 2px solid var(--color-neutral-800);
}

.btn-primary {
  background: var(--color-primary-500);
  color: var(--color-neutral-0);
  font-weight: var(--font-weight-bold);
}

.btn-primary:hover {
  background: var(--color-primary-600);
}

.btn-secondary {
  background: var(--color-neutral-0);
  color: var(--color-neutral-800);
}

.btn-secondary:hover {
  background: var(--color-neutral-50);
}

.btn-ghost {
  background: none;
  border-color: transparent;
  color: var(--color-neutral-600);
}

.btn-ghost:hover {
  color: var(--color-neutral-800);
}
</style>
