import { defineStore } from 'pinia'
import type { Component } from 'vue'
import { fuzzySearch } from '@/utils/fuzzySearch'
import type { DataType, NodeCategory, NodeDefinition, Platform } from '@/engine/nodeDefinition'

export type * from '@/engine/nodeDefinition'

interface NodesStoreState {
  definitions: Map<string, NodeDefinition>
  components: Map<string, Component>
  searchQuery: string
  // A category id (built-in or drop-in) or null for "all" — a plain string so a
  // drop-in category can be the active filter without a core-type edit.
  categoryFilter: string | null
}

export const useNodesStore = defineStore('nodes', {
  state: (): NodesStoreState => ({
    definitions: new Map(),
    components: new Map(),
    searchQuery: '',
    categoryFilter: null,
  }),

  getters: {
    allDefinitions: (state): NodeDefinition[] => {
      return Array.from(state.definitions.values())
    },

    filteredDefinitions(): NodeDefinition[] {
      let results = this.allDefinitions

      // Filter by category — but ONLY while browsing. A search spans every category:
      // scoping it to categoryFilter hides matching nodes elsewhere (e.g. searching
      // "eeg" while the audio category is selected hid the connectivity "Muse EEG").
      if (this.categoryFilter && !this.searchQuery.trim()) {
        results = results.filter((d) => paletteCategoriesOf(d).includes(this.categoryFilter!))
      }

      // Filter by search with fuzzy matching
      if (this.searchQuery.trim()) {
        // A match in the name counts most, then a tag, then the description: searching "muse" puts
        // Muse EEG above a node that only mentions the Muse.
        const searchResults = fuzzySearch(
          results,
          this.searchQuery,
          (d) => [d.name, d.description, ...(d.tags ?? [])],
          (i) => (i === 0 ? 1.5 : i === 1 ? 1 : 1.2),
        )
        results = searchResults.map(r => r.item)
      }

      return results
    },

    // Keyed by category id (built-in or drop-in) — a plain string, since
    // `definition.category` is now a validated string, not the closed union.
    byCategory(): Map<string, NodeDefinition[]> {
      const map = new Map<string, NodeDefinition[]>()
      for (const def of this.allDefinitions) {
        for (const cat of paletteCategoriesOf(def)) {
          const list = map.get(cat) ?? []
          list.push(def)
          map.set(cat, list)
        }
      }
      return map
    },

    categories(): string[] {
      return Array.from(this.byCategory.keys()).sort()
    },

    getDefinition: (state) => (id: string): NodeDefinition | undefined => {
      return state.definitions.get(id)
    },

    getComponent: (state) => (id: string): Component | undefined => {
      return state.components.get(id)
    },

    isAvailable: (state) => (id: string, platform: Platform): boolean => {
      const def = state.definitions.get(id)
      if (!def) return false
      return def.platforms.includes(platform)
    },
  },

  actions: {
    register(definition: NodeDefinition, component?: Component) {
      // Re-registering the SAME definition (the editor remounting on a hot reload) is not a clash;
      // only a different definition under an existing id is.
      const existing = this.definitions.get(definition.id)
      if (import.meta.env.DEV && existing && existing !== definition && existing.name !== definition.name) {
        console.warn(
          `[nodes] Duplicate node id "${definition.id}" — the later registration ` +
          `overwrites the earlier one. Node ids must be unique across all categories.`
        )
      }
      this.definitions.set(definition.id, definition)
      if (component) {
        this.components.set(definition.id, component)
      }
    },

    unregister(id: string) {
      this.definitions.delete(id)
      this.components.delete(id)
    },

    setSearchQuery(query: string) {
      this.searchQuery = query
    },

    setCategoryFilter(category: string | null) {
      this.categoryFilter = category
    },

    clearFilters() {
      this.searchQuery = ''
      this.categoryFilter = null
    },
  },
})

// Category metadata for UI (label / icon / accent colour). `icon` is a string name
// for built-ins (inert — they render via `utils/categoryIcons`) or a Vue component
// for a drop-in category that wants a rendered icon (see `getCategoryIcon`).
export type CategoryMeta = {
  label: string
  icon: string | Component
  color: string
  /** Node ids the palette lists first in this section, in this order, marked as the essentials. */
  essentials?: readonly string[]
}

// The built-in seed. `satisfies` keeps it EXHAUSTIVE over the known categories
// (drop one and it's a compile error), while `categoryMeta` below is a widened,
// mutable `Record<string, …>` so drop-in categories (`registry/<cat>/category.ts`)
// can extend it at registry assembly (`allNodes.ts`) with no edit here.
const BUILTIN_CATEGORY_META = {
  debug: { label: 'Debug', icon: 'bug', color: '#64748B' },
  inputs: { label: 'Inputs', icon: 'download', color: '#22C55E', essentials: ['trigger', 'audio-input', 'knob', 'webcam'] },
  outputs: { label: 'Outputs', icon: 'upload', color: '#3B82F6', essentials: ['audio-output', 'main-output'] },
  timing: { label: 'Timing', icon: 'clock', color: '#F97316' },
  math: { label: 'Math', icon: 'calculator', color: '#F59E0B' },
  logic: { label: 'Logic', icon: 'git-branch', color: '#EF4444' },
  audio: { label: 'Audio', icon: 'music', color: '#22C55E' },
  video: { label: 'Video', icon: 'video', color: '#3B82F6' },
  visual: { label: 'Visual', icon: 'image', color: '#EC4899' },
  shaders: { label: 'Shaders', icon: 'code', color: '#EC4899' },
  opencv: { label: 'OpenCV', icon: 'scan-eye', color: '#D946EF' },
  data: { label: 'Data', icon: 'database', color: '#6B7280' },
  ai: { label: 'AI (Local)', icon: 'brain', color: '#A855F7' },
  code: { label: 'Code', icon: 'terminal', color: '#F59E0B' },
  '3d': { label: '3D', icon: 'box', color: '#0EA5E9' },
  connectivity: { label: 'Connectivity', icon: 'plug', color: '#2AAB8A' },
  devices: { label: 'Devices', icon: 'usb', color: '#0891B2' },
  clasp: { label: 'CLASP', icon: 'radio', color: '#6366F1' },
  subflows: { label: 'Subflows', icon: 'layers', color: '#84CC16' },
  string: { label: 'String', icon: 'text', color: '#10B981' },
  messaging: { label: 'Messaging', icon: 'send', color: '#06B6D4' },
  custom: { label: 'Custom', icon: 'puzzle', color: '#6B7280' },
} satisfies Record<NodeCategory, CategoryMeta>

// Widened + mutable so `registry/allNodes.ts` can merge discovered drop-in
// categories in place (holders of this reference see the added keys). Consumers
// index it by a runtime string, so unknown ids resolve to `undefined` and fall
// back (`categoryMeta[cat]?.color ?? neutral`, `getCategoryIcon`).
export const categoryMeta: Record<string, CategoryMeta> = { ...BUILTIN_CATEGORY_META }

// Data type metadata
// Per-type presentation. `color` is the primary cue; `lineStyle` (edge dash / port
// ring) and `glyph` (revealed in the port label on hover/select/wire) are the
// non-colour cues so port/edge data type never relies on hue alone (WCAG 1.4.1).
// A port and its edge share ONE cue — `lineStyle` — so they read as the same type.
export const dataTypeMeta: Record<DataType, { label: string; color: string; lineStyle: string; glyph: string }> = {
  trigger: { label: 'Trigger', color: '#F59E0B', lineStyle: 'solid', glyph: '!' },
  number: { label: 'Number', color: '#2AAB8A', lineStyle: 'solid', glyph: '#' },
  string: { label: 'String', color: '#8B5CF6', lineStyle: 'solid', glyph: '"' },
  boolean: { label: 'Boolean', color: '#EF4444', lineStyle: 'dotted', glyph: 'B' },
  audio: { label: 'Audio', color: '#22C55E', lineStyle: 'solid', glyph: '~' },
  video: { label: 'Video', color: '#3B82F6', lineStyle: 'solid', glyph: 'V' },
  texture: { label: 'Texture', color: '#EC4899', lineStyle: 'dashed', glyph: '▦' },
  data: { label: 'Data', color: '#6B7280', lineStyle: 'solid', glyph: '{' },
  array: { label: 'Array', color: '#0EA5E9', lineStyle: 'solid', glyph: '[' },
  any: { label: 'Any', color: '#D4D4D4', lineStyle: 'dotted', glyph: '*' },
  buffer: { label: 'Buffer', color: '#84CC16', lineStyle: 'dashed', glyph: '≡' },
  // 3D types
  scene3d: { label: 'Scene 3D', color: '#0EA5E9', lineStyle: 'solid', glyph: 'S' },
  object3d: { label: 'Object 3D', color: '#38BDF8', lineStyle: 'solid', glyph: 'O' },
  geometry3d: { label: 'Geometry 3D', color: '#7DD3FC', lineStyle: 'solid', glyph: 'G' },
  material3d: { label: 'Material 3D', color: '#BAE6FD', lineStyle: 'solid', glyph: 'M' },
  camera3d: { label: 'Camera 3D', color: '#0284C7', lineStyle: 'solid', glyph: 'C' },
  light3d: { label: 'Light 3D', color: '#FCD34D', lineStyle: 'solid', glyph: 'L' },
  transform3d: { label: 'Transform 3D', color: '#A5F3FC', lineStyle: 'solid', glyph: 'T' },
  device: { label: 'Device', color: '#F97316', lineStyle: 'dashed', glyph: 'D' },
  physics: { label: 'Physics World', color: '#FB7185', lineStyle: 'dashed', glyph: 'P' },
}

/** A section's nodes with its essentials first (in their listed order), the rest as they were. */
export function withEssentialsFirst<T extends { id: string }>(nodes: readonly T[], essentials: readonly string[] = []): T[] {
  if (!essentials.length) return [...nodes]
  const rank = new Map(essentials.map((id, i) => [id, i]))
  const first = nodes.filter((n) => rank.has(n.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
  return [...first, ...nodes.filter((n) => !rank.has(n.id))]
}

/** Every palette section a node is listed under: its home category, then `alsoIn`. */
export function paletteCategoriesOf(def: Pick<NodeDefinition, 'category' | 'alsoIn'>): string[] {
  return [def.category, ...(def.alsoIn ?? []).filter((c) => c !== def.category)]
}
