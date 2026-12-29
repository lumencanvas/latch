/** How much of itself a node shows on the canvas, by what its definition has to show. */
import type { Component } from 'vue'
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'
import ColorRampPreview from '@/components/preview/ColorRampPreview.vue'
import EasingPreview from '@/components/preview/EasingPreview.vue'
import EuclideanPreview from '@/components/preview/EuclideanPreview.vue'
import FilterResponsePreview from '@/components/preview/FilterResponsePreview.vue'
import NoisePreview from '@/components/preview/NoisePreview.vue'
import SpringPreview from '@/components/preview/SpringPreview.vue'
import SubflowPreview from '@/components/preview/SubflowPreview.vue'

/** The types with a small live picture of what they do (a gradient, a curve, a rhythm) in the node. */
const BODY_PREVIEWS: Record<string, Component> = {
  'color-ramp': ColorRampPreview,
  easing: EasingPreview,
  euclidean: EuclideanPreview,
  noise: NoisePreview,
  spring: SpringPreview,
  filter: FilterResponsePreview,
  'svf-filter': FilterResponsePreview,
  subflow: SubflowPreview,
  replicator: SubflowPreview,
}
export const bodyPreview = (type: string): Component | undefined => BODY_PREVIEWS[type]

export const hasTexture = (definition: NodeDefinition): boolean => definition.outputs.some((o) => o.type === 'texture')

/** A node whose every control is of another type (code, a connection, a file) shows none of them. */
const INLINE = new Set(['slider', 'toggle', 'select', 'number', 'text', 'color', 'vec2', 'vec3'])
export const showsControls = (controls: readonly ControlDefinition[]): boolean => controls.some((c) => INLINE.has(c.type))

/** Those a node can only name, not draw: they're chosen in the Properties panel. */
const PICKED_IN_PROPERTIES = new Set(['connection', 'connection-select', 'template-select', 'asset-picker', 'ble-pair', 'data', 'tracks'])
export const drawnInNode = (control: ControlDefinition): boolean => !PICKED_IN_PROPERTIES.has(control.type)

/** Categories whose nodes are an icon, their controls left to the Properties panel... */
const COMPACT_CATEGORIES = new Set(['math', 'logic', '3d', 'audio'])
/** ...except these, which are there to be turned and watched. */
const NEVER_COMPACT = new Set(['slider', 'trigger', 'xy-pad', 'constant', 'lfo', 'monitor', 'oscilloscope'])

/** `simple`: only a header. `compact`: a header over an icon. `full`: a header over a body. */
export type NodeShape = 'simple' | 'compact' | 'full'

export function nodeShape(definition: NodeDefinition | null, controls: readonly ControlDefinition[]): NodeShape {
  if (!definition) return 'simple'
  if (definition.ui || hasTexture(definition) || bodyPreview(definition.id)) return 'full'
  if (!showsControls(controls)) return 'simple'
  return COMPACT_CATEGORIES.has(definition.category) && !NEVER_COMPACT.has(definition.id) ? 'compact' : 'full'
}
