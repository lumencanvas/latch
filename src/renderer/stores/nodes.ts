import { defineStore } from 'pinia'
import type { Component } from 'vue'
import { fuzzySearch } from '@/utils/fuzzySearch'
import type { NodeConnectionRequirement } from '@/services/connections/types'
import type { NodeRequirement } from '@/utils/platform'
import type { TrustTier } from '@/services/security/trust'

export type NodeCategory =
  | 'debug'
  | 'inputs'
  | 'outputs'
  | 'timing'
  | 'math'
  | 'logic'
  | 'audio'
  | 'video'
  | 'visual'
  | 'shaders'
  | 'opencv'
  | 'data'
  | 'ai'
  | 'code'
  | '3d'
  | 'connectivity'
  | 'devices'
  | 'clasp'
  | 'subflows'
  | 'string'
  | 'messaging'
  | 'custom'

/**
 * The built-in categories, kept as a union so `NodeDefinition.category` still
 * offers autocomplete for them. Drop-in categories (a `registry/<cat>/category.ts`
 * via `defineCategory`) relax the field to any validated string — see the
 * `LiteralUnion` on `category` below, which keeps the literal suggestions while
 * accepting an unknown-at-compile-time drop-in id.
 */
export type KnownNodeCategory = NodeCategory

/**
 * A `string` that still surfaces the literal members of `T` in editor
 * autocomplete. `Record<never, never>` is the lint-safe spelling of the classic
 * `string & {}` widening trick (`{}` trips `ban-types`).
 */
export type LiteralUnion<T extends string> = T | (string & Record<never, never>)

export type DataType =
  | 'trigger'
  | 'number'
  | 'string'
  | 'boolean'
  | 'audio'
  | 'video'
  | 'texture'
  | 'data'
  | 'array'
  | 'any'
  // A typed numeric buffer (G1): many items of a few floats each, e.g. GPU particle positions
  | 'buffer'
  // 3D types
  | 'scene3d'
  | 'object3d'
  | 'geometry3d'
  | 'material3d'
  | 'camera3d'
  | 'light3d'
  | 'transform3d'
  // Hardware: a connected device handle (CONDUYT Board → its pin and module nodes)
  | 'device'
  // A physics world (Physics World → its Physics Body nodes)
  | 'physics'

export type Platform = 'web' | 'electron'

export interface PortDefinition {
  id: string
  type: DataType
  label: string
  description?: string
  required?: boolean
  multiple?: boolean
  default?: unknown
  /**
   * Show the port only when these sibling control values match (as a control's `when`), so a node
   * with modes shows only the ports the current mode uses. A wired port always shows, so no wire
   * is ever left without its end. The engine reads and writes every port either way.
   */
  when?: WhenSchema
  /**
   * A wire into this input carries its source's value from the previous frame, and doesn't count
   * for the run order, so it can come back from a node this one feeds: a voice's Speaking into
   * Speech to Text's Talking while Speech to Text's Barge In stops that voice. Without it such a
   * loop is a cycle, and the engine runs no node on a cycle or after it.
   */
  feedback?: boolean
}

/**
 * A single condition in a {@link WhenSchema}. A bare value tests strict equality against the
 * sibling control's current value; the operator objects add membership / inequality / ordering
 * (Phase 3 bullet 2). Runtime-discriminated by `evaluateWhen` — the union collapses to `unknown`
 * for TS, which is intentional (values are author-supplied and validated at the edges).
 */
export type WhenCondition =
  | { in: unknown[] }
  | { ne: unknown }
  | { gt: number }
  | { lt: number }
  | unknown

/**
 * Unified conditional-visibility schema (Phase 3). Keys are sibling control ids; the control
 * shows only when EVERY entry matches (AND). Subsumes the three legacy schemas — `visibleWhen`
 * (single-key equality), the panel's `props.showWhen` (multi-key equality), and the connection
 * form's `showIf` (equality or array membership → `{ in }`). Evaluate with `evaluateWhen`.
 */
export type WhenSchema = Record<string, WhenCondition>

/**
 * Declarative custom-UI schema (Phase 3 bullet 2) — rendered by one `<NodeView>` interpreter on
 * both surfaces. See `docs/agents/plans/DECLARATIVE_UI_NODEVIEW_DESIGN_2026-07-01.md`. The widget `type`
 * is a CLOSED enum (never a component path or code); primitives delegate to `<ControlRenderer>`,
 * rich widgets dispatch through a registry private to the interpreter.
 */
export type Surface = 'node' | 'panel'

export type WidgetType =
  // primitives (delegated to <ControlRenderer>)
  | 'slider' | 'number' | 'toggle' | 'select' | 'text' | 'code' | 'color'
  // tier A — simple 2-way / readout
  | 'knob' | 'asset' | 'connection' | 'readout'
  // tier B — aggregate (one structured value ↔ many flat fields). All dispatched by NodeView.
  | 'xy' | 'eq' | 'env' | 'wave' | 'tracks'
  // tier C — event / dual-state. RESERVED enum slots with NO NodeView render branch yet — a node
  // needing one uses the `component?` escape hatch instead (see the later-86 ui-migration audit).
  | 'piano' | 'gamepad'
  // E5: `curve` / `gradient` edit a control of that type; `image` shows a texture output or an
  // image URL; `button` runs a node action (`NodeSpec.actions`) inside its click.
  | 'curve' | 'gradient' | 'image' | 'button'

export interface UIWidget {
  type: WidgetType
  /** A control id (2-way) or, with `source: 'output'`, an output-port id (read-only). */
  bind: string
  source?: 'control' | 'output'
  label?: string
  when?: WhenSchema
  /** Whitelisted per widget type; primitive/string|number-array values only — no functions/objects. */
  props?: Record<string, string | number | boolean | Array<string | number>>
}

export interface UIRow {
  label?: string
  when?: WhenSchema
  /**
   * The surfaces this row shows on (default both): `['panel']` keeps a setting off the node's face
   * but in the Properties panel, as auto-layout nodes do past their inline limit.
   */
  surfaces?: Surface[]
  widgets: UIWidget[]
  /** Lay the widgets side by side (wrapping when narrow), e.g. a mixer channel strip. */
  inline?: boolean
}

export interface UISchema {
  rows: UIRow[]
  /** Which surfaces render this schema; defaults to both. */
  surfaces?: Surface[]
}

export interface ControlDefinition {
  id: string
  type: string
  label: string
  description?: string
  default?: unknown
  exposable?: boolean
  bindable?: boolean
  /** Unified conditional-visibility (preferred). Show only when these sibling values match. */
  when?: WhenSchema
  /** @deprecated Legacy single-key form; use {@link when}. Still honored on-canvas. */
  visibleWhen?: { controlId: string; value: unknown }
  props?: Record<string, unknown>
}

export interface NodeInfo {
  /** 2-4 sentence explanation of what this node does and when to use it. */
  overview: string
  /** Short, actionable tips. One sentence each. */
  tips?: string[]
  /** Node IDs of nodes that complement this one. */
  pairsWith?: string[]
}

export interface NodeDefinition {
  id: string
  name: string
  version: string
  // Built-in categories autocomplete via `KnownNodeCategory`; a drop-in category
  // (`registry/<cat>/category.ts`) may use any string, validated at registry
  // assembly (DEV-warns on an unregistered id — see `allNodes.ts`).
  category: LiteralUnion<KnownNodeCategory>
  /**
   * More palette sections to list this node under, besides its home `category` (e.g. Audio Output
   * also under Outputs). It still has one home: docs, ids and search use `category`.
   */
  alsoIn?: string[]
  description: string
  icon: string
  color?: string
  platforms: Platform[]
  webFallback?: string
  inputs: PortDefinition[]
  outputs: PortDefinition[]
  controls: ControlDefinition[]
  /**
   * Declarative custom UI (Phase 3 bullet 2) — rendered by `<NodeView>` on both surfaces, preferred
   * over `component`. Absent `ui` + absent `component` → BaseNode's auto-layout (today's default).
   * See the DECLARATIVE_UI_NODEVIEW design doc.
   */
  ui?: UISchema
  /**
   * Bespoke-SFC escape hatch for nodes that capture raw input (keyboard/MIDI/gamepad), render a live
   * surface (video/canvas/code editor/emulator), or need bespoke geometry. This is the SINGLE SOURCE OF
   * TRUTH for custom-component routing: `registry/components.ts` derives both `nodeTypes` and
   * `CUSTOM_NODE_TYPE_IDS` from the definitions that carry a `component` (increment 5). Set it with
   * `markRaw(MyNode)`. Absent `ui` + absent `component` → BaseNode's auto-layout. Render order is
   * `component` → `ui` → BaseNode auto-layout. (The nodes-store `components` map / `getComponent` remain
   * unwired — the live render path is the `nodeTypes` map, not the store.)
   */
  component?: Component
  tags?: string[]
  /** Connection requirements for this node (protocols it needs) */
  connections?: NodeConnectionRequirement[]
  /**
   * Abstract hardware/runtime capabilities this node needs (e.g. 'serial',
   * 'webgpu'). Resolved per-platform via `resolveNodeRequirement` so the node
   * can show an "unavailable here" badge, honoring the native-or-web duality.
   */
  requires?: NodeRequirement[]
  /**
   * Trust tier (SECURITY_MODEL step 3). Assigned by HOW the node reached the runtime,
   * never self-declared — built-ins leave it unset (→ `core` via `nodeTrust`); the
   * custom-node loader stamps `local` (file drop) or `community` (imported share). The
   * capability gate keys off this: only `community` nodes are capability-gated.
   */
  trust?: TrustTier
  /** Additional info displayed in the Info tab of the properties panel. */
  info?: NodeInfo
  /**
   * How the node appears in the Control Panel (E4). Declaring this puts the node there
   * automatically: `ui` lays out its tile with the `ui` schema (rendered by NodeView), otherwise
   * each control renders generically. `size` is the tile's default size in grid cells.
   */
  performance?: NodePerformance
}

export interface NodePerformance {
  ui?: UISchema
  size?: { w: number; h: number }
}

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
