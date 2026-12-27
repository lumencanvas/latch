/** The Live2D renderer (`runtime.ts`: Cubism Core and Live2D's Web Framework), loaded with the first Live2D node. */
import { lazyModule } from '@/engine/lazyModule'
import { loadCore } from './core'

// Core first: the Framework reads Core's constants as its modules load.
export const live2dRenderer = lazyModule('the Live2D renderer', async () => {
  await loadCore()
  const m = await import('./runtime')
  await m.startLive2D()
  return m
})

/** Load Cubism Core, the Framework and the renderer (the first Live2D node does it by itself). */
export const loadLive2D = () => live2dRenderer.load()
