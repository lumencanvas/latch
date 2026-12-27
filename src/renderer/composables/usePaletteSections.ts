/** The palette's sections: each category with what it lists, as the search and the filter leave them. */
import { computed } from 'vue'
import type { NodeDefinition } from '@/engine/nodeDefinition'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import { categoryMeta, paletteCategoriesOf, useNodesStore, withEssentialsFirst } from '@/stores/nodes'
import { subflowContainsAny } from '@/utils/subflowContains'

export interface PaletteSectionData {
  id: string
  label: string
  color: string
  nodes: NodeDefinition[]
  /** The nodes to start with: they're listed first, and marked. */
  essentials: readonly string[]
  /** Your own subflows, under Subflows. */
  subflows: FlowState[]
}

export function usePaletteSections() {
  const nodes = useNodesStore()
  const flows = useFlowsStore()
  const query = computed(() => nodes.searchQuery.trim().toLowerCase())

  /** Not the subflow that's open, nor one it's inside of: a subflow can't hold itself. */
  const ownSubflows = computed(() => {
    const open = new Set([flows.activeFlowId, ...flows.editPath].filter((id): id is string => !!id))
    return flows.subflows.filter((f) => !open.has(f.id)
      && !subflowContainsAny(f, open, (id) => flows.getFlowById(id))
      && (!query.value || f.name.toLowerCase().includes(query.value)))
  })

  /** Browsing lists a node in every section it belongs to (`alsoIn`); a search shows it once, at home. */
  const byCategory = computed(() => {
    const groups = new Map<string, NodeDefinition[]>()
    for (const def of nodes.filteredDefinitions) {
      for (const id of query.value ? [def.category] : paletteCategoriesOf(def)) {
        const list = groups.get(id)
        if (list) list.push(def)
        else groups.set(id, [def])
      }
    }
    return groups
  })

  const sections = computed<PaletteSectionData[]>(() => {
    const found = Object.entries(categoryMeta).flatMap(([id, meta]): PaletteSectionData[] => {
      const list = byCategory.value.get(id) ?? []
      const subflows = id === 'subflows' ? ownSubflows.value : []
      if (!list.length && !subflows.length) return []
      const essentials = meta.essentials ?? []
      // A search keeps its best match first.
      return [{ id, label: meta.label, color: meta.color, essentials, subflows, nodes: query.value ? list : withEssentialsFirst(list, essentials) }]
    })
    if (!query.value) return found
    // The section with the best match first, so the node whose name was typed is at the top.
    const rank = new Map([...byCategory.value.keys()].map((id, i) => [id, i]))
    return found.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
  })

  /** How many nodes each category lists, whatever is searched for. */
  const counts = computed(() => {
    const n: Record<string, number> = {}
    for (const def of nodes.definitions.values()) for (const id of paletteCategoriesOf(def)) n[id] = (n[id] ?? 0) + 1
    return n
  })

  return { sections, counts, searching: computed(() => !!query.value) }
}
