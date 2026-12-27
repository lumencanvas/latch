<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { Bluetooth, Usb, Loader2, MonitorUp } from '@lucide/vue'
import DialogFrame from '@/components/modals/DialogFrame.vue'

/**
 * Desktop (Electron) chooser for Web Bluetooth `requestDevice()`, Web Serial
 * `requestPort()`, WebHID `requestDevice()` and screen capture (`getDisplayMedia()`). Electron has no native picker, so the main process
 * (src/main/deviceChooser.ts) streams the live device list here and waits for the
 * user's pick. Renders nothing in the web build (no `electronAPI.deviceChooser`).
 */
interface ChooserDevice {
  id: string
  name: string
  detail?: string
  thumbnail?: string
}

const requestId = ref<number | null>(null)
const kind = ref<'bluetooth' | 'serial' | 'hid' | 'screen'>('bluetooth')
const devices = ref<ChooserDevice[]>([])

const TITLES = {
  bluetooth: 'Pair Bluetooth device',
  serial: 'Select serial port',
  hid: 'Select HID device',
  screen: 'Choose a screen or window to share',
} as const
const ICONS = { bluetooth: Bluetooth, serial: Usb, hid: Usb, screen: MonitorUp } as const
const SEARCHING = {
  bluetooth: 'Scanning for nearby devices…',
  serial: 'Looking for serial ports…',
  hid: 'Looking for HID devices… Plug one in if none appear.',
  screen: 'Listing screens and windows…',
} as const
const title = computed(() => TITLES[kind.value])


function respond(deviceId: string | null) {
  const id = requestId.value
  const api = window.electronAPI?.deviceChooser
  requestId.value = null
  devices.value = []
  if (id !== null && api) void api.respond(id, deviceId)
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  const api = window.electronAPI?.deviceChooser
  if (!api) return
  unsubscribe = api.onUpdate((update) => {
    if (update.closed) {
      if (requestId.value === update.requestId) {
        requestId.value = null
        devices.value = []
      }
      return
    }
    requestId.value = update.requestId
    kind.value = update.kind
    devices.value = update.devices
  })
})

onUnmounted(() => {
  if (requestId.value !== null) respond(null)
  unsubscribe?.()
  unsubscribe = null
})
</script>

<template>
  <DialogFrame
    :open="requestId !== null"
    :title="title"
    :icon="ICONS[kind]"
    :width="440"
    :layer="2"
    persistent
    small
    @close="respond(null)"
  >
    <div aria-live="polite">
      <p
        v-if="devices.length === 0"
        class="scanning"
      >
        <Loader2
          :size="14"
          class="spin"
        />
        {{ SEARCHING[kind] }}
      </p>
      <ul
        v-else
        class="device-list"
        :class="{ 'screen-list': kind === 'screen' }"
      >
        <li
          v-for="d in devices"
          :key="d.id"
        >
          <button
            class="device-item"
            @click="respond(d.id)"
          >
            <img
              v-if="d.thumbnail"
              class="screen-thumb"
              :src="d.thumbnail"
              alt=""
            >
            <span class="device-name">{{ d.name }}</span>
            <span
              v-if="d.detail && d.detail !== d.name"
              class="device-detail"
            >{{ d.detail }}</span>
          </button>
        </li>
      </ul>
    </div>
    <template #actions>
      <button
        class="btn btn-ghost"
        data-autofocus
        @click="respond(null)"
      >
        Cancel
      </button>
    </template>
  </DialogFrame>
</template>

<style scoped>
.scanning {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-neutral-600);
}

.spin { animation: spin 1s linear infinite; }

@keyframes spin {
  to { transform: rotate(360deg); }
}

.device-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.device-item {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: var(--space-2) var(--space-3);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  text-align: left;
  color: var(--color-neutral-800);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-300);
  cursor: pointer;
}

.device-item:hover {
  border-color: var(--color-protocol-ble);
  background: var(--color-neutral-0);
}

.device-item:focus-visible,
.btn:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}

.device-name { font-weight: var(--font-weight-bold); }

.device-detail {
  color: var(--color-neutral-600);
  overflow-wrap: anywhere;
}

/* Screens and windows: a two-column grid of thumbnails. */
.screen-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  max-height: 60vh;
  overflow-y: auto;
}

.screen-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: contain;
  background: var(--color-neutral-900);
  margin-bottom: var(--space-1);
}
</style>
