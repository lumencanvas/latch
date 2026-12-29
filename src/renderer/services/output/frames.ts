/** Fills the output surfaces (surface.ts) from the engine's textures. */
import type * as THREE from 'three'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { fillOutputSurface } from './surface'

/**
 * Fill an output's surface from this frame's texture; `null` marks it as having no input. Called by
 * the output's executor once per engine frame.
 */
export function updateOutputSurface(id: string, texture: THREE.Texture | null): void {
  fillOutputSurface(id, texture && ((canvas) => getThreeShaderRenderer().blitToCanvas(texture, canvas)))
}
