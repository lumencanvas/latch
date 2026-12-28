import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { connectionsOf } from '@/composables/usePersistence'
import { kokoroAgreedNatively } from '@/services/ai/kokoro'
import { deviceNames } from '@/services/deviceNames'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { useUIStore } from '@/stores/ui'

type Api = NonNullable<NonNullable<Window['electronAPI']>['player']>
type State = Awaited<ReturnType<Api['get']>>
type Request = Parameters<Api['play']>[0]

/** What main plays natively: a flow's file and its connections. */
export async function playRequestFor(flowId: string): Promise<Request | null> {
  const flows = useFlowsStore()
  const flow = flows.getFlowById(flowId)
  if (!flow) return null
  return {
    flowId,
    name: flow.name,
    flow: flows.exportFlow(flowId, { deviceNames: await deviceNames() }),
    connections: JSON.stringify(await connectionsOf(flowId)),
    kokoro: kokoroAgreedNatively(),
  }
}

/**
 * Play natively (desktop): the open flow in `latch`, its own program and window, without the editor
 * (main: `src/main/player.ts`). Its nodes' errors show on their badges, as when the editor runs them.
 *
 * One of the two runs at a time: they'd fight over the camera, a serial port and the speakers.
 * `stopEditor` stops the flow in the editor.
 */
export function useNativePlayer(stopEditor: () => unknown) {
  const api: Api | undefined = window.electronAPI?.player
  const flows = useFlowsStore()
  const runtime = useRuntimeStore()
  const ui = useUIStore()

  const state = ref<State | null>(null)
  const available = computed(() => state.value?.available === true)
  const playing = computed(() => state.value?.flowId != null)
  const fps = computed(() => state.value?.fps ?? null)

  function apply(next: State) {
    const before = state.value
    state.value = next
    for (const id of Object.keys(before?.errors ?? {})) {
      if (!(id in next.errors)) runtime.nodeMetrics.setError(id, null)
    }
    for (const [id, message] of Object.entries(next.errors)) {
      if (before?.errors[id] !== message) runtime.nodeMetrics.setError(id, message)
    }
    if (next.failed && next.failed !== before?.failed) ui.notify(`Play natively: ${next.failed}`, 'error', 0)
  }

  async function play() {
    const flow = flows.activeFlow
    if (!api || !flow) return
    stopEditor()
    const request = await playRequestFor(flow.id)
    if (request) apply(await api.play(request))
  }

  async function stop() {
    if (api) apply(await api.stop())
  }

  watch(() => runtime.isRunning, (running) => {
    if (running && playing.value) void stop()
  })

  let unwatch: (() => void) | null = null
  onMounted(async () => {
    if (!api) return
    unwatch = api.onChange(apply)
    apply(await api.get())
  })
  onUnmounted(() => unwatch?.())

  return { available, playing, fps, play, stop }
}
