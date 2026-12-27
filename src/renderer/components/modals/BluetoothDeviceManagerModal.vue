<script setup lang="ts">
/** Pair a Bluetooth device: for the node that asked, or to add nodes for it. */
import { computed, nextTick, ref, watch } from 'vue'
import { AlertCircle, Bluetooth, Loader2, X } from '@lucide/vue'
import { useUIStore } from '@/stores/ui'
import { useBluetoothPairing } from '@/composables/useBluetoothPairing'
import { useDialogA11y } from '@/composables/useDialogA11y'
import DeviceFound from '@/components/bluetooth/DeviceFound.vue'
import DeviceTypes from '@/components/bluetooth/DeviceTypes.vue'
import PairedDevices from '@/components/bluetooth/PairedDevices.vue'

const ui = useUIStore()
const close = () => ui.closeBluetoothDeviceManager()

const dialogRef = ref<HTMLElement | null>(null)
const { onKeydown } = useDialogA11y({
  isOpen: () => ui.bluetoothDeviceManagerOpen,
  container: dialogRef,
  onClose: close,
})

const supported = 'bluetooth' in navigator
const target = computed(() => ui.bluetoothPairTarget)
const { step, error, ownNode, start, scan, reuse, bind, addNodes } = useBluetoothPairing(() => target.value, close)

watch(() => ui.bluetoothDeviceManagerOpen, (open) => { if (open) start() })

// Each step replaces the last one's buttons, so the focus goes to the new one's: useDialogA11y only
// places it when the dialog opens.
watch(() => step.value.at, async () => {
  await nextTick()
  const dialog = dialogRef.value
  if (!dialog) return
  const next = dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog
  if (next === dialog && !dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1')
  next.focus()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="ui.bluetoothDeviceManagerOpen"
        class="modal-overlay"
        @click.self="close"
        @keydown="onKeydown"
      >
        <div
          ref="dialogRef"
          class="modal-container"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ble-manager-modal-title"
        >
          <div class="modal-header">
            <div class="modal-title-group">
              <Bluetooth :size="18" />
              <h2
                id="ble-manager-modal-title"
                class="modal-title"
              >
                {{ target ? 'PAIR DEVICE' : 'ADD BLUETOOTH DEVICE' }}
              </h2>
            </div>
            <button
              class="close-btn"
              aria-label="Close Bluetooth device manager"
              @click="close"
            >
              <X :size="16" />
            </button>
          </div>

          <div class="modal-body">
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
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  z-index: 9999;
}

.modal-container {
  width: 90vw;
  max-width: 640px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-800);
  box-shadow: 6px 6px 0 0 var(--color-neutral-800);
  font-family: var(--font-mono);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 2px solid var(--color-neutral-800);
  background: var(--color-neutral-50);
  color: var(--color-neutral-800);
}

.modal-title-group {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.modal-title {
  font-size: 14px;
  font-weight: var(--font-weight-bold);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
  margin: 0;
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: none;
  border: 1px solid var(--color-neutral-300);
  cursor: pointer;
  color: var(--color-neutral-600);
}

.close-btn:hover {
  background: var(--color-neutral-200);
  color: var(--color-neutral-800);
}

.modal-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-4);
  color: var(--color-neutral-800);
}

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

.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.15s ease;
}

.modal-enter-active .modal-container,
.modal-leave-active .modal-container {
  transition: transform 0.15s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .modal-container {
  transform: translateY(20px);
}

.modal-leave-to .modal-container {
  transform: translateY(20px);
}
</style>
