<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { useUIStore } from '@/stores/ui'
import { useFlowsStore } from '@/stores/flows'
import { APP_VERSION } from '@/version'

const uiStore = useUIStore()
const flowsStore = useFlowsStore()

// ── Kiosk mode (desktop, 1.13.0): main keeps the settings and runs it (src/main/kiosk.ts).
type KioskApi = NonNullable<NonNullable<Window['electronAPI']>['kiosk']>
type KioskState = Awaited<ReturnType<KioskApi['get']>>
type Remembered = Awaited<ReturnType<NonNullable<NonNullable<Window['electronAPI']>['devices']>['list']>>
const kioskApi = typeof window !== 'undefined' ? window.electronAPI?.kiosk : undefined
const devicesApi = typeof window !== 'undefined' ? window.electronAPI?.devices : undefined
const kiosk = ref<KioskState | null>(null)
const remembered = ref<Remembered>([])
const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const exitChord = isMac ? '⌘⇧Q' : 'Ctrl+Shift+Q'
const kioskFlows = computed(() => flowsStore.flows.filter((f) => !f.isSubflow))
const kioskFlowMissing = computed(() => !!kiosk.value?.settings.flowId && !kioskFlows.value.some((f) => f.id === kiosk.value?.settings.flowId))
let stopKioskWatch: (() => void) | null = null

async function setKiosk(patch: Partial<KioskState['settings']>) {
  if (kioskApi) kiosk.value = await kioskApi.setSettings(patch)
}
function chooseKioskFlow(id: string) {
  const flow = kioskFlows.value.find((f) => f.id === id)
  void setKiosk({ flowId: id || null, flowName: flow?.name ?? '' })
}
function chooseKioskDisplay(id: string) {
  void setKiosk({ displayId: id === '' ? null : Number(id) })
}
async function startKioskNow() {
  if (kioskApi && kiosk.value?.settings.flowId) kiosk.value = await kioskApi.start(kiosk.value.settings.flowId)
}
async function forgetDevice(index: number) {
  if (devicesApi) remembered.value = await devicesApi.forget(index)
}
const hex = (n: number) => n.toString(16).padStart(4, '0')

onMounted(async () => {
  if (!kioskApi) return
  stopKioskWatch = kioskApi.onChange((s) => (kiosk.value = s))
  kiosk.value = await kioskApi.get()
  remembered.value = (await devicesApi?.list()) ?? []
})
onUnmounted(() => stopKioskWatch?.())

// The production build writes THIRD_PARTY_LICENSES.txt next to index.html
// (scripts/thirdPartyLicenses.ts). Shown in place rather than in a new window, because the
// desktop app blocks popups from its own origin.
const LICENSES_URL = '/THIRD_PARTY_LICENSES.txt'
const licencesOpen = ref(false)
const licencesText = ref<string | null>(null)
const licencesError = ref<string | null>(null)
const licencesToggle = ref<HTMLButtonElement | null>(null)

async function loadLicences() {
  if (licencesText.value !== null) return
  try {
    const res = await fetch(LICENSES_URL)
    // The dev server answers unknown paths with index.html.
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) {
      throw new Error('missing')
    }
    licencesText.value = await res.text()
    licencesError.value = null
  } catch {
    licencesError.value = 'The licence list is written by the production build (npm run build), so it is missing in development.'
  }
}

function toggleLicences() {
  licencesOpen.value = !licencesOpen.value
  if (licencesOpen.value) void loadLicences()
}

const route = useRoute()
onMounted(async () => {
  if (route?.hash !== '#licences') return
  licencesOpen.value = true
  await loadLicences()
  await nextTick()
  // Arriving from Help: scroll once the text is in (the page is too short before), and focus.
  licencesToggle.value?.scrollIntoView?.({ block: 'start' })
  licencesToggle.value?.focus({ preventScroll: true })
})
</script>

<template>
  <div class="settings-view">
    <div class="settings-container">
      <h1 class="settings-title">
        Settings
      </h1>

      <section class="settings-section">
        <h2 class="section-title">
          Appearance
        </h2>

        <div class="setting-row">
          <label class="setting-label">Theme</label>
          <select
            class="input select"
            :value="uiStore.theme"
            @change="uiStore.setTheme(($event.target as HTMLSelectElement).value as any)"
          >
            <option value="light">
              Light
            </option>
            <option value="dark">
              Dark
            </option>
            <option value="system">
              System
            </option>
          </select>
        </div>
      </section>

      <section class="settings-section">
        <h2 class="section-title">
          Editor
        </h2>

        <div class="setting-row">
          <label class="setting-label">Show Grid</label>
          <input
            type="checkbox"
            :checked="uiStore.showGrid"
            @change="uiStore.toggleGrid()"
          >
        </div>

        <div class="setting-row">
          <label class="setting-label">Snap to Grid</label>
          <input
            type="checkbox"
            :checked="uiStore.snapToGrid"
            @change="uiStore.toggleSnapToGrid()"
          >
        </div>

        <div class="setting-row">
          <label class="setting-label">Grid Size</label>
          <input
            type="number"
            class="input input-sm"
            :value="uiStore.gridSize"
            min="10"
            max="100"
            step="5"
            @change="uiStore.setGridSize(Number(($event.target as HTMLInputElement).value))"
          >
        </div>

        <div class="setting-row">
          <label class="setting-label">Show Minimap</label>
          <input
            type="checkbox"
            :checked="uiStore.showMinimap"
            @change="uiStore.toggleMinimap()"
          >
        </div>
      </section>

      <section
        v-if="kiosk"
        class="settings-section"
        aria-labelledby="kiosk-title"
      >
        <h2
          id="kiosk-title"
          class="section-title"
        >
          Kiosk
        </h2>
        <p class="about-text">
          Plays one flow with its Main Output filling a display, keeps the machine awake, and
          restarts the flow if it stops. To leave, hold {{ exitChord }} for two seconds.
        </p>

        <div class="setting-row">
          <label
            class="setting-label"
            for="kiosk-flow"
          >Flow</label>
          <select
            id="kiosk-flow"
            class="input select kiosk-wide"
            :value="kioskFlowMissing ? '' : kiosk.settings.flowId ?? ''"
            @change="chooseKioskFlow(($event.target as HTMLSelectElement).value)"
          >
            <option value="">
              {{ kioskFlowMissing ? `${kiosk.settings.flowName || 'The chosen flow'} (deleted)` : 'Choose a flow' }}
            </option>
            <option
              v-for="f in kioskFlows"
              :key="f.id"
              :value="f.id"
            >
              {{ f.name }}
            </option>
          </select>
        </div>

        <div class="setting-row">
          <label
            class="setting-label"
            for="kiosk-display"
          >Display</label>
          <select
            id="kiosk-display"
            class="input select kiosk-wide"
            :value="kiosk.settings.displayId ?? ''"
            @change="chooseKioskDisplay(($event.target as HTMLSelectElement).value)"
          >
            <option value="">
              Main display
            </option>
            <option
              v-for="d in kiosk.displays"
              :key="d.id"
              :value="d.id"
            >
              {{ d.label }} ({{ d.width }}×{{ d.height }}){{ d.primary ? ', main' : '' }}
            </option>
          </select>
        </div>

        <div
          v-if="kiosk.canPlayNatively"
          class="setting-row"
        >
          <label
            class="setting-label"
            for="kiosk-native"
          >Play It Natively</label>
          <input
            id="kiosk-native"
            type="checkbox"
            title="In LATCH's native player, without the editor behind it. The flow needs a Main Output."
            :checked="kiosk.settings.native"
            @change="setKiosk({ native: ($event.target as HTMLInputElement).checked })"
          >
        </div>

        <div class="setting-row">
          <label
            class="setting-label"
            for="kiosk-launch"
          >Start Kiosk Mode When LATCH Opens</label>
          <input
            id="kiosk-launch"
            type="checkbox"
            :checked="kiosk.settings.startAtLaunch"
            @change="setKiosk({ startAtLaunch: ($event.target as HTMLInputElement).checked })"
          >
        </div>

        <div
          v-if="kiosk.canOpenAtLogin"
          class="setting-row"
        >
          <label
            class="setting-label"
            for="kiosk-login"
          >Open LATCH at Login</label>
          <input
            id="kiosk-login"
            type="checkbox"
            :checked="kiosk.settings.openAtLogin"
            @change="setKiosk({ openAtLogin: ($event.target as HTMLInputElement).checked })"
          >
        </div>

        <p
          v-if="kiosk.gaveUp"
          class="about-text kiosk-problem"
          role="status"
        >
          {{ kiosk.gaveUp }}
        </p>

        <button
          class="licences-toggle"
          :disabled="!kiosk.settings.flowId || kioskFlowMissing"
          @click="startKioskNow"
        >
          Start kiosk mode
        </button>

        <h3 class="kiosk-subtitle">
          Remembered devices
        </h3>
        <p class="about-text">
          Serial and HID devices you pick in LATCH's device chooser. Kiosk mode reopens them after a
          restart, without asking; nothing else does.
        </p>
        <ul
          v-if="remembered.length"
          class="kiosk-devices"
        >
          <li
            v-for="(d, i) in remembered"
            :key="`${d.type}-${d.vendorId}-${d.productId}-${d.serialNumber ?? ''}`"
            class="setting-row"
          >
            <span class="setting-label">
              {{ d.name }}
              <span class="kiosk-device-ids">{{ d.type === 'hid' ? 'HID' : 'Serial' }} · USB {{ hex(d.vendorId) }}:{{ hex(d.productId) }}{{ d.serialNumber ? ` · ${d.serialNumber}` : '' }}</span>
            </span>
            <button
              class="licences-toggle"
              :aria-label="`Forget ${d.name}`"
              @click="forgetDevice(i)"
            >
              Forget
            </button>
          </li>
        </ul>
        <p
          v-else
          class="about-text"
        >
          None yet.
        </p>
      </section>

      <section class="settings-section">
        <h2 class="section-title">
          About
        </h2>
        <p class="about-text">
          LATCH v{{ APP_VERSION }}<br>
          Live Art Tool for Creative Humans<br><br>
          Created by LumenCanvas - 2026
        </p>
        <button
          id="licences"
          ref="licencesToggle"
          type="button"
          class="licences-toggle"
          :aria-expanded="licencesOpen"
          aria-controls="licences-text"
          @click="toggleLicences"
        >
          {{ licencesOpen ? 'Hide' : 'Show' }} open-source licences
        </button>
        <div
          v-if="licencesOpen"
          id="licences-text"
        >
          <p
            v-if="licencesError"
            class="about-text"
          >
            {{ licencesError }}
          </p>
          <p
            v-else-if="licencesText === null"
            class="about-text"
          >
            Loading…
          </p>
          <pre
            v-else
            class="licences-text"
            tabindex="0"
            aria-label="Open-source licences"
          >{{ licencesText }}</pre>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings-view {
  width: 100%;
  height: 100%;
  background: var(--color-neutral-100);
  overflow-y: auto;
  padding: var(--space-8);
}

.settings-container {
  max-width: 600px;
  margin: 0 auto;
}

.settings-title {
  font-size: var(--font-size-2xl);
  margin-bottom: var(--space-8);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
}

.settings-section {
  background: var(--color-neutral-0);
  border: 1px solid var(--color-neutral-200);
  padding: var(--space-6);
  margin-bottom: var(--space-6);
}

.section-title {
  font-size: var(--font-size-sm);
  text-transform: uppercase;
  letter-spacing: var(--letter-spacing-wider);
  color: var(--color-neutral-500);
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-neutral-200);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--color-neutral-100);
}

.setting-row:last-child {
  border-bottom: none;
}

.setting-label {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
}

.setting-row input[type="checkbox"] {
  width: 18px;
  height: 18px;
  accent-color: var(--color-primary-400);
}

.setting-row .input {
  width: 120px;
}

.about-text {
  font-size: var(--font-size-sm);
  color: var(--color-neutral-500);
  line-height: var(--line-height-relaxed);
}

.licences-toggle {
  margin: var(--space-4) 0 var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: none;
  border: 1px solid var(--color-neutral-300);
  color: var(--color-neutral-700);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.licences-toggle:hover {
  border-color: var(--color-neutral-500);
}

.licences-toggle:focus-visible,
.licences-text:focus-visible {
  outline: 2px solid var(--color-primary-400);
  outline-offset: 2px;
}

.setting-row .input.kiosk-wide {
  width: 260px;
}

.kiosk-problem {
  color: var(--color-error);
  margin-top: var(--space-3);
}

.kiosk-subtitle {
  margin-top: var(--space-6);
  margin-bottom: var(--space-2);
  font-size: var(--font-size-sm);
  color: var(--color-neutral-700);
}

.kiosk-devices {
  list-style: none;
  margin: 0;
  padding: 0;
}

.kiosk-device-ids {
  display: block;
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-500);
}

.licences-toggle:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.licences-text {
  max-height: 50vh;
  overflow: auto;
  padding: var(--space-3);
  background: var(--color-neutral-50);
  border: 1px solid var(--color-neutral-200);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  color: var(--color-neutral-700);
  white-space: pre-wrap;
}
</style>
