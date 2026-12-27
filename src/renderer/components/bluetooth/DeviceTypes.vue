<script setup lang="ts">
/** The kinds of device LATCH knows, and scanning for any. A press opens the browser's own chooser. */
import { computed } from 'vue'
import { Search } from '@lucide/vue'
import type { BluetoothPairTarget } from '@/stores/ui'
import { deviceProfiles, profileForNodeType } from '@/services/ble/deviceProfileRegistry'
import type { BleDeviceProfile } from '@/services/ble/defineDeviceProfile'
import { profileIcon } from './profileIcon'

const props = defineProps<{ target: BluetoothPairTarget | null }>()
const emit = defineEmits<{ scan: [profile: BleDeviceProfile | null] }>()

/** Focused first, so Enter pairs the right kind: the one the asking node is for, else the first. */
const first = computed(() => (props.target?.nodeType && profileForNodeType(props.target.nodeType)) || deviceProfiles[0])
</script>

<template>
  <p
    v-if="target"
    class="intro"
  >
    Pair a device for this <strong>{{ target.label || 'device' }}</strong> node. Pick
    its type below (or scan for any nearby device); a browser dialog will ask you to
    choose the specific device, and it'll be bound to this node.
  </p>
  <p
    v-else
    class="intro"
  >
    Pick a device type to pair, or scan for any nearby device. A browser dialog will
    ask you to choose the specific device.
  </p>

  <div
    class="device-grid"
    role="list"
  >
    <button
      v-for="profile in deviceProfiles"
      :key="profile.id"
      class="device-card"
      role="listitem"
      :data-autofocus="profile.id === first?.id ? '' : undefined"
      @click="emit('scan', profile)"
    >
      <div class="card-head">
        <component
          :is="profileIcon(profile)"
          :size="18"
          class="card-icon"
        />
        <span class="card-label">{{ profile.label }}</span>
      </div>
      <p class="card-desc">
        {{ profile.description }}
      </p>
      <span
        v-if="profile.vendor"
        class="card-vendor"
      >{{ profile.vendor }}</span>
    </button>
  </div>

  <button
    class="scan-all"
    @click="emit('scan', null)"
  >
    <Search :size="16" />
    <span>Scan all devices</span>
  </button>
</template>

<style scoped>
.intro {
  margin: 0 0 var(--space-4) 0;
  font-size: var(--font-size-sm);
  color: var(--color-neutral-600);
}

.device-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: var(--space-3);
}

.device-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  background: var(--color-neutral-0);
  border: 2px solid var(--color-neutral-200);
  cursor: pointer;
  text-align: left;
  font-family: var(--font-mono);
  color: var(--color-neutral-800);
  transition: border-color 0.1s, box-shadow 0.1s;
}

.device-card:hover {
  border-color: var(--color-neutral-400);
  box-shadow: 3px 3px 0 0 var(--color-neutral-200);
}

.device-card:focus-visible {
  outline: 2px solid var(--color-protocol-ble);
  outline-offset: 2px;
}

.card-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.card-icon {
  color: var(--color-protocol-ble);
  flex-shrink: 0;
}

.card-label {
  font-weight: var(--font-weight-bold);
  font-size: var(--font-size-sm);
}

.card-desc {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--color-neutral-600);
  line-height: 1.4;
}

.card-vendor {
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500); /* AA: vendor label (INTERAXON/NEOSENSORY) was 3.36:1 on white */
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.scan-all {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  width: 100%;
  margin-top: var(--space-4);
  padding: var(--space-3);
  background: var(--color-neutral-50);
  border: 1px dashed var(--color-neutral-300);
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-600);
}

.scan-all:hover {
  border-color: var(--color-neutral-400);
  color: var(--color-neutral-800);
}
</style>
