import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { CORNERS, CORNER_HOME } from '@/services/output/warp'
import { setControlsUndoably } from '@/services/output/handleDrag'

const cornerControls = CORNERS.flatMap((c) => {
  const name = { bl: 'Bottom Left', br: 'Bottom Right', tr: 'Top Right', tl: 'Top Left' }[c]
  return (['X', 'Y'] as const).map((axis, k) => ({
    id: `${c}${axis}`, type: 'number' as const, label: `${name} ${axis}`, default: CORNER_HOME[c][k],
    description: axis === 'X' ? '0 is the left edge of the output, 1 the right' : '0 is the bottom of the output, 1 the top',
    props: { min: -1, max: 2, step: 0.001 },
  }))
})

const definition: NodeDefinition = {
  id: 'corner-pin',
  name: 'Corner Pin',
  version: '1.0.0',
  category: 'projection',
  description: 'Fits an image onto a surface at an angle by moving its four corners: projection mapping.',
  icon: 'scan',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    { id: 'edit', type: 'toggle', label: 'Edit', default: false, description: 'Show handles on the output and drag them there to move the corners' },
    ...cornerControls,
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'toggle', bind: 'edit', label: 'Edit on the output' }] },
      { widgets: [{ type: 'button', bind: 'reset', label: 'Reset corners' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'tlX', label: 'Top Left X' }, { type: 'number', bind: 'tlY', label: 'Top Left Y' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'trX', label: 'Top Right X' }, { type: 'number', bind: 'trY', label: 'Top Right Y' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'blX', label: 'Bottom Left X' }, { type: 'number', bind: 'blY', label: 'Bottom Left Y' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'brX', label: 'Bottom Right X' }, { type: 'number', bind: 'brY', label: 'Bottom Right Y' }] },
    ],
  },
  tags: ['projection mapping', 'corner pin', 'keystone', 'perspective', 'warp', 'projector', 'mapping', 'quad warp', 'four corner', 'homography', 'installation', 'vj', 'output'],
  info: {
    overview:
      'Moves the four corners of an image so it lands square on a surface the projector hits at an angle: a wall, a box face, a screen hung crooked. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output\'s preview) until the edges meet the surface. The corners are saved with the flow; Reset corners puts them back. Outside the four corners the output is black.',
    tips: [
      'Keep Corner Pin as the last node before the output: the handles land where you drag only when its image fills the window.',
      'Turn Edit off before the show; the grid and handles are drawn into the image itself.',
      'One Corner Pin per surface: feed several from the same source, Blend them together, and send that to the projector.',
      'The corners can be typed in too, from 0 to 1 across and up the output.',
    ],
    pairsWith: ['output-window', 'edge-blend', 'mesh-warp', 'blend', 'main-output'],
  },
}

export default defineNode({
  definition,
  actions: {
    reset: async (nodeId) => {
      const home = Object.fromEntries(CORNERS.flatMap((c) => [[`${c}X`, CORNER_HOME[c][0]], [`${c}Y`, CORNER_HOME[c][1]]]))
      await setControlsUndoably(nodeId, home, 'Reset corners')
      return 'Corners reset'
    },
  },
})
