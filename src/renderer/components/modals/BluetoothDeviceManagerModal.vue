<script setup lang="ts">
/** Pair a Bluetooth device: for the node that asked, or to add nodes for it. */
import { computed, useTemplateRef, watch } from 'vue'
import { AlertCircle, Bluetooth, Loader2 } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { useBluetoothPairing } from '@/composables/useBluetoothPairing'
import DialogFrame from './DialogFrame.vue'
import DeviceFound from '@/components/bluetooth/DeviceFound.vue'
import DeviceTypes from '@/components/bluetooth/DeviceTypes.vue'
import PairedDevices from '@/components/bluetooth/PairedDevices.vue'

const ui = useUIStore()
const close = () => ui.closeBluetoothDeviceManager()

const supported = 'bluetooth' in navigator
const target = computed(() => ui.bluetoothPairTarget)
const { step, error, ownNode, start, scan, reuse, bind, addNodes } = useBluetoothPairing(() => target.value, close)

watch(() => ui.bluetoothDeviceManagerOpen, (open) => { if (open) start() })

// Each step replaces the last one's buttons, so the focus goes to the new one's.
const frame = useTemplateRef('frame')
watch(() => step.value.at, () => frame.value?.focusFirst())
</script>

<template>
  <DialogFrame
    ref="frame"
    :open="ui.bluetoothDeviceManagerOpen"
    :title="target ? 'Pair device' : 'Add Bluetooth device'"
    :icon="Bluetooth"
    :width="640"
    close-label="Close Bluetooth device manager"
    @close="close"
  >
    <div
      v-if="!supported"
      class="notice notice-warn"
      role="alert"
    >
      <AlertCircle :size="18" />
      <div>
        <p class="notice-title">
          Web Bluetooth isn't available in this browser
        </p>
        <p class="notice-text">
          Use Chrome, Edge, or another Chromium browser on desktop or Android. Safari and
          Firefox don't support Web Bluetooth.
        </p>
      </div>
    </div>

    <template v-else>
      <p
        v-if="error"
        class="notice notice-error"
        role="alert"
      >
        <AlertCircle :size="16" />
        <span>{{ error }}</span>
      </p>

      <div
        v-if="step.at === 'choose'"
        class="choose"
      >
        <DeviceTypes
          :target="target"
          @scan="scan"
        />
        <PairedDevices
          :action="target ? 'Pair' : 'Use'"
          @use="reuse"
        />
      </div>

      <div
        v-else-if="step.at === 'waiting'"
        class="busy"
        aria-live="polite"
        tabindex="-1"
        data-autofocus
      >
        <Loader2
          :size="28"
          class="spin"
        />
        <p class="busy-label">
          Waiting for {{ step.for }}…
        </p>
        <p class="busy-hint">
          Choose your device in the browser dialog.
        </p>
      </div>

      <DeviceFound
        v-else
        :device="step.device"
        :profile="step.profile"
        :target="target"
        :own-node="ownNode"
        @bind="bind(step.device)"
        @add="addNodes"
        @back="start"
      />
    </template>
  </DialogFrame>
</template>

<style scoped>
.notice {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-3);
  border: 1px solid var(--color-neutral-300);
  margin-bottom: var(--space-4);
}

.notice-warn {
  border-color: var(--color-warning);
  color: var(--color-neutral-800);
}

.notice-error {
  border-color: var(--color-error);
  color: var(--color-error);
  align-items: center;
}

.notice-title {
  margin: 0 0 var(--space-1) 0;
  font-weight: var(--font-weight-bold);
  font-size: var(--font-size-sm);
}

.notice-text {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
}

.busy {
  outline: none; /* focused only to keep the focus in the dialog */
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
  color: var(--color-neutral-600);
}

.busy-label {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  color: var(--color-neutral-800);
}

.busy-hint {
  margin: 0;
  font-size: var(--font-size-xs);
}

.spin {
  animation: ble-spin 1s linear infinite;
  color: var(--color-protocol-ble);
}

@keyframes ble-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
}
</style>
