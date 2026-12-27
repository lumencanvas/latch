/**
 * What a node's Control Panel tile sets. A scene saves these with the exposed controls: what a
 * performer sets on the panel is what a scene brings back. A Trigger, a Keyboard and a gamepad are
 * played, not set, so they declare none.
 */
import type { NodeDefinition } from '@/engine/nodeDefinition'

export function tileControls(def: NodeDefinition | undefined): readonly string[] {
  if (!def?.performance) return []
  return def.performance.sets ?? def.controls.map((c) => c.id)
}
