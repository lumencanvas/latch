/**
 * Everything the open flow is still waiting for: AI models (their services say when they change), and
 * nodes that fetch their own files, such as the MediaPipe trackers or an instrument's samples.
 */
import { computed, onScopeDispose, ref } from 'vue'
import { useServiceState } from '@/composables/useServiceState'
import { aiInference } from '@/services/ai/AIInference'
import { modelFacts } from '@/services/ai/modelInventory'
import { modelNeeds } from '@/services/ai/modelNeeds'
import { deriveWebllmCatalog } from '@/services/ai/models/webllm/derive'
import { webLLMService } from '@/services/ai/WebLLMService'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'

export interface LoadingItem {
  key: string
  label: string
  detail: string
  /** In percent, where it's known. */
  progress: number | null
  /** The nodes that wait for it. */
  nodeIds: string[]
}

/** Their `loading` also means they're working something out, so they're listed by their model. */
const USES_AI_MODEL = new Set([
  'speech-recognition', 'sentiment-analysis', 'text-generation', 'text-transformation', 'image-classification',
  'object-detection', 'object-detection-live', 'depth-estimation', 'feature-extraction', 'image-captioning',
  'vla', 'llm', 'retrieve', 'vector-memory', 'text-to-speech',
])
/** A pill needs no more, and it looks at every node. */
const LOOK_EVERY = 250

export function useLoading() {
  const flows = useFlowsStore()
  const runtime = useRuntimeStore()

  const models = useServiceState(aiInference, () => aiInference.listModelInfo()
    .filter(([, m]) => m.state === 'loading')
    .map(([key, m]) => ({ task: key.slice(0, key.indexOf(':')), id: key.slice(key.indexOf(':') + 1), progress: Math.round(m.progress ?? 0) })))
  const chat = useServiceState(webLLMService, () => webLLMService.listLoadStates()
    .filter(([, s]) => s.status === 'loading')
    .map(([id, s]) => ({ id, progress: Math.round((s.progress ?? 0) * 100) })))
  const chatModels = deriveWebllmCatalog()

  const now = ref(0)
  const timer = setInterval(() => { if (runtime.isRunning) now.value++ }, LOOK_EVERY)
  onScopeDispose(() => clearInterval(timer))

  const withSize = (what: string, size?: string): string => (size ? `${what} · ${size}` : what)

  return computed<LoadingItem[]>(() => {
    void now.value
    const nodes = flows.activeNodes
    const here = new Set(nodes.map((n) => n.id))
    const items: LoadingItem[] = models.value.map(({ task, id, progress }) => {
      const facts = modelFacts(task, id, null)
      const nodeIds = [...modelNeeds.values()].filter((n) => n.task === task && (n.modelId || facts.id) === id && here.has(n.nodeId)).map((n) => n.nodeId)
      return { key: `${task}:${id}`, label: facts.name, detail: withSize(`${facts.task} model`, facts.size), progress, nodeIds }
    })
    for (const { id, progress } of chat.value) {
      const model = chatModels.find((m) => m.id === id)
      items.push({
        key: `webllm:${id}`, label: model?.name ?? id, detail: withSize('LLM model', model?.size), progress,
        nodeIds: nodes.filter((n) => n.data?.nodeType === 'llm').map((n) => n.id),
      })
    }
    if (!runtime.isRunning) return items
    for (const { id, data } of nodes) {
      const out = USES_AI_MODEL.has(data?.nodeType) ? undefined : runtime.nodeMetrics.peek(id)
      if (out?.loading !== true) continue
      const p = typeof out.progress === 'number' ? Math.round(out.progress) : 0
      items.push({ key: `node:${id}`, label: String(data?.label || data?.nodeType || 'node'), detail: 'loading', progress: p > 0 && p < 100 ? p : null, nodeIds: [id] })
    }
    return items
  })
}
