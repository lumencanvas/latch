import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { homeGrid } from '@/services/output/warp'
import { setControlsUndoably } from '@/services/output/handleDrag'

/**
 * Mesh Warp (parity plan 8.4): bend an image onto a curved or uneven surface (a column, a dome, a
 * sculpture) by dragging the points of a grid laid over it. Each cell of the grid is a bilinear
 * patch; the shader finds, for each output pixel, the cell it lands in and where (inverse bilinear,
 * `invBilinear` in services/output/warp.ts, which is tested). Edited on the output like Corner Pin.
 *
 * The points are saved in the node's data as `points` ([x0, y0, x1, y1, …], row by row from the
 * bottom), not as controls: a 5 × 5 grid would be fifty number fields.
 */
export const MAX = 5

export const sizeOf = (raw: string) => Math.min(MAX, Math.max(2, Math.round(Number(raw)) || 3))

const definition: NodeDefinition = {
  id: 'mesh-warp',
  name: 'Mesh Warp',
  version: '1.0.0',
  category: 'projection',
  description: 'Bends an image onto a curved or uneven surface by dragging the points of a grid: projection mapping.',
  icon: 'grid-3x3',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'edit', type: 'toggle', label: 'Edit', default: false, description: 'Show the grid on the output and drag its points there' },
    {
      id: 'grid', type: 'select', label: 'Grid', default: '3', description: 'Points along each side; changing it keeps the shape',
      props: { options: [{ value: '2', label: '2 × 2' }, { value: '3', label: '3 × 3' }, { value: '4', label: '4 × 4' }, { value: '5', label: '5 × 5' }] },
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'toggle', bind: 'edit', label: 'Edit on the output' }] },
      { widgets: [{ type: 'select', bind: 'grid', label: 'Grid' }] },
      { widgets: [{ type: 'button', bind: 'reset', label: 'Reset grid' }] },
    ],
  },
  tags: ['projection mapping', 'mesh warp', 'grid warp', 'warp', 'bezier warp', 'curved surface', 'dome', 'column', 'projector', 'mapping', 'installation', 'vj', 'output'],
  info: {
    overview:
      'Lays a grid over the image and lets you drag its points, so the picture bends to fit a curved or uneven surface: a column, a corner, a dome, a sculpture. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output\'s preview). Grid sets how many points there are along each side; changing it keeps the shape you have made. The points are saved with the flow; Reset grid flattens it again.',
    tips: [
      'Start with Corner Pin to square the image up, then a Mesh Warp after it for the curves.',
      'Fewer points bend more smoothly; add more only where the surface needs them.',
      'Turn Edit off before the show; the grid and handles are drawn into the image itself.',
    ],
    pairsWith: ['output-window', 'corner-pin', 'edge-blend', 'main-output'],
  },
}

export default defineNode({
  definition,
  actions: {
    reset: async (nodeId, controls = {}) => {
      const n = sizeOf(String(controls.grid ?? '3'))
      await setControlsUndoably(nodeId, { points: homeGrid(n, n) }, 'Reset grid')
      return 'Grid reset'
    },
  },
})
