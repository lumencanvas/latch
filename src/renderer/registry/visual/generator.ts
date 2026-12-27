import type { ControlDefinition } from '@/stores/nodes'
import type { ShaderPreset } from '@/services/visual/ShaderPresets'

/** Width × Height of a texture generator's output (a generator preset renders at these). */
export const GENERATOR_SIZE_CONTROLS: ControlDefinition[] = [
  { id: 'width', type: 'number', label: 'Width (px)', default: 1280, description: 'Output width in pixels', props: { min: 16, max: 4096, step: 1 } },
  { id: 'height', type: 'number', label: 'Height (px)', default: 720, description: 'Output height in pixels', props: { min: 16, max: 4096, step: 1 } },
]

/** A shader preset run as a generator node: no source, rendered at Width × Height. */
export function asGenerator(preset: ShaderPreset, id: string): ShaderPreset {
  return { ...preset, id, generator: true }
}
