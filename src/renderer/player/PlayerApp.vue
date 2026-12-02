<script setup lang="ts">
/**
 * The standalone player (roadmap decision 8′): a shared flow's Main Output and Control Panel,
 * without the editor. Nothing starts before Start (8′d): that click is the gesture audio and
 * permission prompts need, and the moment code nodes are asked about (8′b). No agent access and
 * no library (8′e): this page never installs WebMCP tools or loads saved flows, and its storage is
 * the flow's own.
 */
import { computed, onUnmounted, provide, ref } from 'vue'
import { Play } from 'lucide-vue-next'
import { initializeNodeRegistry } from '@/registry'
import { useExecutionEngine } from '@/composables/useExecutionEngine'
import { usePresetsStore } from '@/stores/presets'
import { useBindingsStore } from '@/stores/bindings'
import { useMotionsStore } from '@/stores/motions'
import { useUIStore } from '@/stores/ui'
import ControlPanelView from '@/views/ControlPanelView.vue'
import ImportTrustModal from '@/components/modals/ImportTrustModal.vue'
import NotificationToasts from '@/components/layout/NotificationToasts.vue'
import { loadPlayerFlow, mainOutputId, readPlayerFlow, type PlayerFlow } from './session'

const props = defineProps<{ json: string }>()

initializeNodeRegistry()
usePresetsStore().connect()
const engine = useExecutionEngine()
provide('executionControls', {
  start: engine.start,
  stop: engine.stop,
  pause: engine.pause,
  resume: engine.resume,
  toggle: engine.toggle,
})

const problem = ref('')
let flow: PlayerFlow | null = null
try {
  flow = readPlayerFlow(props.json)
  document.title = `${flow.name} · LATCH`
} catch (e) {
  problem.value = e instanceof Error ? e.message : String(e)
}

const phase = ref<'ready' | 'starting' | 'playing'>('ready')
const reach = computed(() => flow?.summary.capabilities ?? [])
const codeCount = computed(() => flow?.summary.codeNodes.length ?? 0)
const stops: Array<() => void> = []

async function start(): Promise<void> {
  if (!flow || phase.value !== 'ready') return
  phase.value = 'starting'
  problem.value = ''
  try {
    const loaded = await loadPlayerFlow(props.json, flow)
    if (!loaded) {
      phase.value = 'ready'
      return
    }
    stops.push(useBindingsStore().start(), useMotionsStore().start())
    await engine.start()
    const output = mainOutputId()
    if (output) useUIStore().startPerform(output)
    phase.value = 'playing'
  } catch (e) {
    problem.value = e instanceof Error ? e.message : String(e)
    phase.value = 'ready'
  }
}

onUnmounted(() => {
  for (const stop of stops) stop()
})
</script>

<template>
  <div class="player">
    <NotificationToasts />
    <ImportTrustModal mode="play" />

    <ControlPanelView
      v-if="phase === 'playing'"
      player
    />

    <main
      v-else
      class="start"
    >
      <section
        class="card"
        aria-labelledby="player-title"
      >
        <p class="brand">
          LATCH player
        </p>
        <h1 id="player-title">
          {{ flow?.name ?? 'This link can’t be played' }}
        </h1>
        <p
          v-if="flow?.description"
          class="description"
        >
          {{ flow.description }}
        </p>
        <p
          v-if="problem"
          class="problem"
          role="alert"
        >
          {{ problem }}
        </p>

        <template v-if="flow">
          <h2>What this flow can reach</h2>
          <ul
            v-if="reach.length"
            class="reach"
          >
            <li
              v-for="line in reach"
              :key="line"
            >
              {{ line }}
            </li>
          </ul>
          <p
            v-else
            class="reach-none"
          >
            It names no websites, devices or AI models.
          </p>
          <p
            v-if="codeCount"
            class="code-note"
          >
            It has {{ codeCount }} code node{{ codeCount === 1 ? '' : 's' }} (custom JavaScript). You choose whether
            {{ codeCount === 1 ? 'it runs' : 'they run' }} when you press Start.
          </p>
          <p class="fine">
            Your browser asks before anything uses your camera, microphone or other devices, unless you've already
            allowed this site. Without trusted code, this flow can't read or change your LATCH flows: it keeps its own
            storage in this browser.
          </p>
          <button
            class="start-btn"
            :disabled="phase === 'starting'"
            @click="start"
          >
            <Play :size="18" />
            {{ phase === 'starting' ? 'Starting…' : 'Start' }}
          </button>
        </template>
        <p class="made">
          Made with <a href="/">LATCH</a>, a free tool for live visuals, sound and interaction.
        </p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.player {
  position: fixed;
  inset: 0;
  display: flex;
  background: #000;
  color: var(--color-neutral-100, #eee);
  font-family: var(--font-mono, ui-monospace, monospace);
}

.player > :deep(.control-panel-view) {
  flex: 1 1 auto;
}

.start {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  padding: 24px;
  overflow: auto;
}

.card {
  width: 100%;
  max-width: 520px;
  padding: 28px;
  border: 1px solid #333;
  background: #111;
  line-height: 1.5;
  font-size: 13px;
}

.brand {
  margin: 0 0 8px;
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #888;
}

h1 {
  margin: 0 0 12px;
  font-size: 22px;
  color: #fff;
}

h2 {
  margin: 20px 0 8px;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #aaa;
}

.description {
  margin: 0 0 8px;
  color: #ccc;
}

.problem {
  margin: 12px 0;
  padding: 8px 12px;
  border-left: 3px solid #e5484d;
  background: #2a1214;
  color: #ffb4b4;
}

.reach {
  margin: 0;
  padding-left: 18px;
}

.reach-none,
.code-note {
  margin: 0;
}

.code-note {
  margin-top: 12px;
  color: #f5c66b;
}

.fine {
  margin: 16px 0 20px;
  font-size: 12px;
  color: #999;
}

.start-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 22px;
  border: 0;
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  color: #000;
  background: #fff;
  cursor: pointer;
}

.start-btn:disabled {
  opacity: 0.6;
  cursor: progress;
}

.start-btn:focus-visible {
  outline: 2px solid #6cf;
  outline-offset: 3px;
}

.made {
  margin: 24px 0 0;
  font-size: 11px;
  color: #777;
}

.made a {
  color: #aaa;
}
</style>
