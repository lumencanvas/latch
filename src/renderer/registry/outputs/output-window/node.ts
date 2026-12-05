import * as THREE from 'three'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { updateOutputSurface } from '@/services/output/surface'
import { closeOutputWindow, getScreens, isOutputWindowOpen, openOutputWindow, type ScreenArea } from '@/services/output/windows'
import { canvasTextureCache } from '../../visual/shared'

const definition: NodeDefinition = {
  id: 'output-window',
  name: 'Output Window',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['projection'],
  description: 'Shows a texture in its own window: on another screen, a projector or a second monitor.',
  icon: 'app-window',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  outputs: [
    { id: 'open', type: 'boolean', label: 'Open', description: 'The window is open' },
  ],
  controls: [
    {
      id: 'display', type: 'select', label: 'Display', default: 'same',
      description: 'Where the window opens. Another screen asks the browser for permission to see your screens the first time.',
      props: { options: [{ value: 'same', label: 'This screen' }, { value: 'other', label: 'Another screen' }] },
    },
    { id: 'fullscreen', type: 'toggle', label: 'Fullscreen', default: true, description: 'Fill the screen. In a browser, double-click the window (or press F) to hide the browser frame too.' },
    { id: 'keepAwake', type: 'toggle', label: 'Keep Screen Awake', default: true, description: 'Stop the display sleeping while the window is open' },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'button', bind: 'open', label: 'Open window' },
          { type: 'button', bind: 'close', label: 'Close' },
        ],
      },
      { widgets: [{ type: 'select', bind: 'display', label: 'Display' }] },
      { widgets: [{ type: 'toggle', bind: 'fullscreen', label: 'Fullscreen' }] },
      { widgets: [{ type: 'toggle', bind: 'keepAwake', label: 'Keep awake' }] },
    ],
  },
  tags: ['output', 'window', 'projector', 'second screen', 'monitor', 'fullscreen', 'display', 'window top', 'perform', 'installation', 'multi-screen'],
  info: {
    overview:
      'Opens a window showing whatever is wired into Texture, for a projector, a second monitor or a big screen. Click Open window; choose Another screen to place it on a different display (the browser asks once to see your screens). With Fullscreen on it fills the screen: in the desktop app straight away, in a browser double-click the window or press F to hide the browser frame. The window keeps going when the editor is covered or minimised, survives Stop, and closes when you close it, delete the node, or close LATCH. Use several Output Window nodes for several screens.',
    tips: [
      'Wire the same texture into Main Output and an Output Window to watch a preview while the audience sees the window.',
      'Touches and the mouse over the window steer shaders, like the Main Output preview does.',
      'On a projector, turn on Keep screen awake so the display never sleeps mid-show.',
    ],
    pairsWith: ['main-output', 'record-video', 'feedback', 'shader'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const input = ctx.inputs.get('texture') as THREE.Texture | HTMLCanvasElement | null | undefined
  // The window draws this node's output surface (E9), filled here once per frame.
  if (input instanceof THREE.Texture) {
    updateOutputSurface(ctx.nodeId, input)
  } else if (input instanceof HTMLCanvasElement) {
    const key = `canvas_${ctx.nodeId}`
    const renderer = getThreeShaderRenderer()
    let tex = canvasTextureCache.get(key)
    if (!tex) {
      tex = renderer.createTexture(input)
      canvasTextureCache.set(key, tex)
    } else {
      renderer.updateTexture(tex, input)
    }
    updateOutputSurface(ctx.nodeId, tex)
  } else {
    updateOutputSurface(ctx.nodeId, null)
  }
  return new Map<string, unknown>([['open', isOutputWindowOpen(ctx.nodeId)]])
}

/** Screens the browser has already let us see (kept, so a second Open doesn't wait on a prompt). */
let screens: { current: ScreenArea; others: ScreenArea[] } | null = null

export default defineNode({
  definition,
  executor,
  actions: {
    open: async (nodeId, controls = {}) => {
      const fullscreen = controls.fullscreen !== false
      const keepAwake = controls.keepAwake !== false
      const wantOther = controls.display === 'other'
      // Opening a window needs the click: open now when we already know where it goes.
      if (!wantOther || screens) {
        const target = wantOther ? (screens!.others[0] ?? null) : null
        const area = target ?? (fullscreen && screens ? screens.current : null)
        const result = openOutputWindow(nodeId, { screen: area, fullscreen, keepAwake })
        if (result === 'blocked') return 'The browser blocked the window: allow pop-ups for LATCH, then click again'
        if (wantOther && !target) return 'Only one screen found: opened it here'
        return result === 'focused' ? 'Window already open: brought it forward' : 'Window open'
      }
      // First time on another screen: ask to see the screens, then open (the click usually still counts).
      screens = await getScreens()
      if (!screens) {
        const result = openOutputWindow(nodeId, { fullscreen, keepAwake })
        return result === 'blocked'
          ? 'The browser blocked the window: allow pop-ups for LATCH, then click again'
          : "This browser can't place windows on other screens: opened it here; drag it across"
      }
      const target = screens.others[0] ?? null
      const result = openOutputWindow(nodeId, { screen: target, fullscreen, keepAwake })
      if (result === 'blocked') return 'Screens allowed. Click Open window again to open it there'
      return target ? `Window open on ${target.label || 'the other screen'}` : 'Only one screen found: opened it here'
    },
    close: (nodeId) => {
      if (!isOutputWindowOpen(nodeId)) return 'No window open'
      closeOutputWindow(nodeId)
      return 'Window closed'
    },
  },
})
