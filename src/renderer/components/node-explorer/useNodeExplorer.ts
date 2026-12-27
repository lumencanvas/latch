/** What the explorer lists: nodes or example flows, by category, by a word, and by the chips. */
import { computed, ref } from 'vue'
import { flowSnippets, type SnippetPersona } from '@/data/flow-snippets'
import { paletteCategoriesOf, useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { search, searchNodes } from '@/utils/search'
import { groupSnippetsByPersona } from '@/utils/snippets'

export type ExplorerTab = 'nodes' | 'snippets'
/** The tags offered: the most used of what's listed. */
const MOST_TAGS = 30

function countBy<T>(items: readonly T[], keysOf: (item: T) => readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) for (const key of keysOf(item)) counts.set(key, (counts.get(key) ?? 0) + 1)
  return counts
}

export function useNodeExplorer(openOn: ExplorerTab) {
  const nodeTypes = useNodesStore()

  const tab = ref<ExplorerTab>(openOn)
  const query = ref('')
  const category = ref<string | null>(null)
  const tags = ref<string[]>([])
  const interest = ref<SnippetPersona | null>(null)
  const openNodeId = ref<string | null>(null)

  // The word first, then the category: each category can then say how many it has of what's found.
  const foundNodes = computed(() => searchNodes(nodeTypes.allDefinitions, query.value))
  const foundExamples = computed(() => search(flowSnippets, query.value, (s) => [s.name, s.description, ...s.relatedNodes], (i) => (i === 0 ? 2 : 1)))
  const counts = computed(() => (tab.value === 'nodes' ? countBy(foundNodes.value, paletteCategoriesOf) : countBy(foundExamples.value, (s) => [s.category])))
  const total = computed(() => (tab.value === 'nodes' ? foundNodes.value.length : foundExamples.value.length))

  const nodesHere = computed(() => (category.value ? foundNodes.value.filter((n) => paletteCategoriesOf(n).includes(category.value!)) : foundNodes.value))
  const examplesHere = computed(() => (category.value ? foundExamples.value.filter((s) => s.category === category.value) : foundExamples.value))

  const tagChips = computed(() => [...countBy(nodesHere.value, (n) => n.tags ?? [])]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, MOST_TAGS).map(([tag]) => tag))
  /** A chosen tag that nothing listed has is let go of, or it would leave the list empty and unexplained. */
  const tagsHere = computed(() => tags.value.filter((t) => tagChips.value.includes(t)))
  const nodes = computed(() => (tagsHere.value.length ? nodesHere.value.filter((n) => n.tags?.some((t) => tagsHere.value.includes(t))) : nodesHere.value))

  const interests = computed(() => groupSnippetsByPersona(examplesHere.value))
  const interestHere = computed(() => interests.value.find((g) => g.persona === interest.value)?.persona ?? null)
  const examples = computed(() => {
    const shown = interestHere.value ? interests.value.filter((g) => g.persona === interestHere.value) : interests.value
    if (!query.value.trim()) return shown
    // The group with the best match first.
    const rank = (g: (typeof shown)[number]) => foundExamples.value.indexOf(g.snippets[0])
    return [...shown].sort((a, b) => rank(a) - rank(b))
  })

  const openNode = computed<NodeDefinition | null>(() => (openNodeId.value ? nodeTypes.getDefinition(openNodeId.value) ?? null : null))

  /** A new word looks everywhere: one that stayed in the category being browsed hid what's in the others. */
  function setQuery(words: string): void {
    if (!query.value.trim()) category.value = null
    query.value = words
    openNodeId.value = null
  }
  function setCategory(id: string | null): void {
    category.value = id
    tags.value = []
    openNodeId.value = null
  }
  function toggleTag(tag: string): void {
    tags.value = tagsHere.value.includes(tag) ? tagsHere.value.filter((t) => t !== tag) : [...tagsHere.value, tag]
  }

  return {
    tab, query, category, counts, total, setQuery, setCategory,
    nodes, tagChips, tags: tagsHere, toggleTag, clearTags: () => { tags.value = [] },
    openNodeId, openNode,
    examples, interests, interest: interestHere, setInterest: (i: SnippetPersona | null) => { interest.value = i },
    exampleCount: computed(() => foundExamples.value.length),
  }
}
