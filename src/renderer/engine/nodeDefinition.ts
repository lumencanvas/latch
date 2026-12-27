/**
 * What a node is: its definition (ports, controls, layout, help), as its `node.ts` writes it and the
 * editor, the engines and the files read it. Types alone. `stores/nodes` keeps the definitions there
 * are, and gives these types too.
 */
import type { Component } from 'vue'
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
  /** The node has a tile on the Control Panel, and this is how it looks and what it sets. */
  performance?: NodePerformance
}

/**
 * A node's Control Panel tile. What it draws, in this order: the `PanelTile.vue` in a built-in's
 * folder, `ui`, or each of the node's controls.
 */
export interface NodePerformance {
  /** The tile laid out with the `ui` schema, as a node's body is. */
  ui?: UISchema
  /** Its size to begin with, in grid cells. */
  size?: { w: number; h: number }
  /** Higher goes nearer the top when the panel arranges itself. 50 if left out. */
  priority?: number
  /** It goes under every other tile, on a row of its own. */
  ownRow?: boolean
  /** Its colour. */
  accent?: string
  /** The controls it sets: a scene saves them, and a phone may set them. Every control, if left out. */
  sets?: readonly string[]
  /** Controls it reads and doesn't set. */
  shows?: readonly string[]
  /** What the node gives is shown in the tile's corner while the flow plays. */
  output?: boolean
  /** It's a picture drawn on this computer, which a phone remote leaves out. */
  drawnHere?: boolean
}
