import { computed, reactive, ref } from 'vue'
import { useFlowsStore } from '@/stores/flows'
import { DEFAULT_WEBLLM_MODEL } from '@/registry/ai/llm/node'
import { deleteStoredModel, listStoredModels, modelUsage, repoMatches, type ModelUse, type StoredModel } from '@/services/ai/modelInventory'
import { getStorageEstimate, type StorageEstimateInfo } from '@/services/ai/modelStorage'

/** What is downloaded, the room left for more, and which flows use which model. */
export function useModelLibrary() {
  const flows = useFlowsStore()
  const stored = ref<StoredModel[]>([])
  const room = ref<StorageEstimateInfo | null>(null)
  /** A deletion is under way. */
  const removing = ref(false)
  const usage = computed(() => modelUsage(flows.flows, DEFAULT_WEBLLM_MODEL))

  async function refresh(): Promise<void> {
    [stored.value, room.value] = await Promise.all([listStoredModels(), getStorageEstimate()])
  }

  async function remove(repos: readonly string[]): Promise<void> {
    if (removing.value) return
    removing.value = true
    try {
      for (const repo of repos) await deleteStoredModel(repo)
    } finally {
      removing.value = false
      await refresh()
    }
  }

  return reactive({
    stored, room, removing, refresh, remove,
    /** The nodes that use any of these models. */
    usesOf: (ids: readonly string[]): ModelUse[] => ids.flatMap((id) => usage.value.get(id) ?? []),
    /** The nodes that use what was downloaded from `repo`. */
    usesOfRepo: (repo: string): ModelUse[] => [...usage.value].filter(([id]) => repoMatches(repo, id)).flatMap(([, uses]) => uses),
    /** How much of this model is downloaded. */
    bytesOf: (id: string): number => stored.value.filter((s) => repoMatches(s.repo, id)).reduce((n, s) => n + s.bytes, 0),
  })
}

export type ModelLibrary = ReturnType<typeof useModelLibrary>
