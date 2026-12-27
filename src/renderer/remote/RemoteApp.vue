<script setup lang="ts">
/**
 * A phone playing the computer's Control Panel (services/remote): the panel itself, over the stores
 * `mirror.ts` keeps, and the few screens around it. It never opens this browser's library: a phone
 * is a visitor's as often as not.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { provideExecutionControls } from '@/composables/useExecutionControls'
import ControlPanelView from '@/views/ControlPanelView.vue'
import { RemoteClient, type PhoneState } from '@/services/remote/phone'
import { openRelay } from '@/services/remote/relay'
import { RELAY_URL } from '@/services/remote/protocol'
import { createMirror } from './mirror'
import { phoneName } from './phoneName'

const props = defineProps<{ secret: Uint8Array<ArrayBuffer> }>()

/** Lets this tab back in after a reload; it goes with the tab, and is no use once the remote is off. */
const TOKEN = 'latch-remote-token'

const state = ref<PhoneState>({ at: 'joining' })
const online = ref(false)
/** Asked for a while, and nothing answered. */
const slow = ref(false)
let slowTimer: ReturnType<typeof setTimeout> | undefined

const mirror = createMirror((key, m) => client.put(key, m))
const relay = openRelay(RELAY_URL, (up) => { online.value = up })
const client: RemoteClient = new RemoteClient({
  secret: props.secret,
  relay,
  name: phoneName(navigator),
  changed: (s) => { state.value = s },
  take: mirror.take,
  token: {
    get: () => sessionStorage.getItem(TOKEN) ?? undefined,
    set: (t) => sessionStorage.setItem(TOKEN, t),
  },
})
provideExecutionControls({
  start: () => client.put(null, { t: 'play', on: true }),
  stop: () => client.put(null, { t: 'play', on: false }),
})

const panel = mirror.panel
/** The panel stays up while the computer is out of reach: it's most likely coming back. */
const showsPanel = computed(() => !!panel.value && (state.value.at === 'in' || state.value.at === 'lost'))
const reaching = computed(() => state.value.at === 'lost' || !online.value)

watch(() => state.value.at, (at) => {
  clearTimeout(slowTimer)
  slow.value = false
  if (at === 'joining' || at === 'lost') slowTimer = setTimeout(() => { slow.value = true }, at === 'lost' ? 20_000 : 8000)
}, { immediate: true })
watch(() => panel.value?.name, (name) => { document.title = name ? `${name} · LATCH remote` : 'LATCH remote' }, { immediate: true })

// A screen that dims takes the page with it, and the remote is for looking away from.
let awake: { release(): Promise<void> } | null = null
async function stayAwake(): Promise<void> {
  if (document.visibilityState !== 'visible') return
  try {
    awake = await navigator.wakeLock?.request('screen') ?? null
  } catch {
    awake = null // low battery, or not allowed: the phone's own setting stands
  }
}

function onVisible(): void {
  if (document.visibilityState === 'hidden') return void client.leave()
  client.wake()
  void stayAwake()
}
const onLeave = () => void client.leave()
const onOnline = () => relay.retry()

onMounted(() => {
  void client.start()
  void stayAwake()
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('pagehide', onLeave)
  window.addEventListener('online', onOnline)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisible)
  window.removeEventListener('pagehide', onLeave)
  window.removeEventListener('online', onOnline)
  clearTimeout(slowTimer)
  client.stop()
  relay.close()
  mirror.stop()
  void awake?.release()
})
</script>

<template>
  <div class="remote">
    <template v-if="showsPanel">
      <p
        v-if="reaching"
        class="reaching"
        role="status"
      >
        {{ slow ? 'Still trying. If Phone Remote was turned off there, or LATCH reloaded, scan its new code.' : 'Lost the computer. Trying again…' }}
      </p>
      <ControlPanelView
        :key="panel?.flow"
        class="panel"
        player
        :inert="state.at === 'lost'"
      />
    </template>

    <main
      v-else
      class="card-wrap"
    >
      <section
        class="card"
        aria-live="polite"
      >
        <p class="brand">
          LATCH remote
        </p>

        <template v-if="state.at === 'waiting'">
          <h1>Say yes on the computer</h1>
          <p class="code">
            {{ state.code }}
          </p>
          <p>LATCH there is asking about a phone with this number. Allow it, and its Control Panel opens here.</p>
        </template>

        <template v-else-if="state.at === 'out'">
          <h1>You’re disconnected</h1>
          <p>Phone Remote was turned off on the computer, or this phone wasn’t let in.</p>
          <button
            class="again"
            @click="client.again()"
          >
            Ask again
          </button>
        </template>

        <template v-else-if="state.at === 'in' && panel === null">
          <h1>No flow is open</h1>
          <p>Open one in LATCH on the computer, and its Control Panel shows here.</p>
        </template>

        <template v-else>
          <h1>{{ online ? 'Looking for the computer…' : 'Connecting…' }}</h1>
          <p v-if="slow && !online">
            This phone can’t reach the internet, or the network here blocks relay.clasp.to.
          </p>
          <p v-else-if="slow">
            It isn’t answering. Is Phone Remote still on there? A new code is made each time it’s turned on: scan the
            one it shows now.
          </p>
        </template>
      </section>
    </main>
  </div>
</template>

<style scoped>
.remote {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background: #0a0a0a;
  color: #eee;
  font-family: var(--font-mono, ui-monospace, monospace);
  /* A second finger on another fader isn't a pinch. */
  touch-action: pan-y;
  overscroll-behavior: none;
}

.panel {
  flex: 1 1 auto;
  min-height: 0;
}

.panel[inert] {
  opacity: 0.45;
}

.reaching {
  margin: 0;
  padding: 8px 16px;
  background: #3a2a08;
  color: #f5c66b;
  font-size: 13px;
  text-align: center;
}

.card-wrap {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  padding: 24px;
  overflow: auto;
}

.card {
  width: 100%;
  max-width: 420px;
  padding: 28px;
  border: 1px solid #333;
  background: #111;
  font-size: 15px;
  line-height: 1.5;
}

.card p {
  margin: 0 0 12px;
  color: #bbb;
}

.card .brand {
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #8a8a8a;
}

h1 {
  margin: 0 0 12px;
  font-size: 22px;
  color: #fff;
}

.card .code {
  margin: 16px 0;
  font-size: 56px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.12em;
  color: #fff;
}

.again {
  min-height: 44px;
  margin-top: 8px;
  padding: 10px 22px;
  border: 0;
  font: inherit;
  font-weight: 700;
  color: #000;
  background: #fff;
  cursor: pointer;
}

.again:focus-visible {
  outline: 2px solid #6cf;
  outline-offset: 3px;
}
</style>
