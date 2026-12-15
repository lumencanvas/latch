import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { setOverride } from '@/engine/overrides'
import { getThreeShaderRenderer, type ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { CORNERS, CORNER_HOME, invert3, squareToQuad, type Pt } from '@/services/output/warp'
import { finishDrag, newHandleDrag, setControlsUndoably, stepHandleDrag, type HandleDrag } from '@/services/output/handleDrag'
import { compileFxMaterial, resolveEffectSource } from '../../visual/shared'

/**
 * Corner Pin (parity plan 8.4): fit an image onto a surface that isn't square to the projector (a
 * wall at an angle, a box, a screen hung crooked) by moving its four corners. The warp is a
 * homography in a shader. With Edit on, the output shows a grid and four handles, and dragging a
 * handle on whatever shows the output (an Output Window on the projector, or Main Output's
 * preview) moves that corner; the shared output pointer carries the drag. While dragging, the
 * corner is an override (E12); on release it is written to the node once, so it saves and undoes.
 */
export const UNIFORMS: UniformDefinition[] = [
  { name: 'u_h0', type: 'vec3', label: '', default: [1, 0, 0] },
  { name: 'u_h1', type: 'vec3', label: '', default: [0, 1, 0] },
  { name: 'u_h2', type: 'vec3', label: '', default: [0, 0, 1] },
  { name: 'u_c0', type: 'vec2', label: '', default: [0, 0] },
  { name: 'u_c1', type: 'vec2', label: '', default: [1, 0] },
  { name: 'u_c2', type: 'vec2', label: '', default: [1, 1] },
  { name: 'u_c3', type: 'vec2', label: '', default: [0, 1] },
  { name: 'u_edit', type: 'float', label: '', default: 0 },
  { name: 'u_active', type: 'float', label: '', default: -1 },
]

// u_h0..2 are the rows of the map from the output back onto the source's unit square.
export const FRAGMENT = `vec2 toSource(vec2 uv) {
  vec3 p = vec3(uv, 1.0);
  vec3 q = vec3(dot(u_h0, p), dot(u_h1, p), dot(u_h2, p));
  return q.z > 0.0 ? q.xy / q.z : vec2(-1.0);
}
bool inUnit(vec2 s) { return s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0; }
vec2 handle(int i) { return i == 0 ? u_c0 : i == 1 ? u_c1 : i == 2 ? u_c2 : u_c3; }
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 px = 1.0 / iResolution.xy;
  vec2 uv = fragCoord * px;
  vec2 s = toSource(uv);
  vec4 col = inUnit(s) ? texture2D(iChannel0, s) : vec4(0.0, 0.0, 0.0, 1.0);
  if (u_edit > 0.5) {
    if (inUnit(s)) {
      // A grid every eighth of the image, one pixel wide wherever the warp stretches it.
      vec2 fw = (abs(toSource(uv + vec2(px.x, 0.0)) - s) + abs(toSource(uv + vec2(0.0, px.y)) - s)) * 8.0;
      vec2 g = abs(fract(s * 8.0 + 0.5) - 0.5) / max(fw, vec2(1e-5));
      float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
      col.rgb = mix(col.rgb, vec3(0.25, 0.85, 1.0), line * 0.7);
    }
    float r = max(9.0, iResolution.y * 0.02);
    for (int i = 0; i < 4; i++) {
      float d = length(fragCoord - handle(i) * iResolution.xy);
      float ring = 1.0 - clamp(abs(d - r) - 1.5, 0.0, 1.0);
      float dot0 = 1.0 - clamp(d - r * 0.25, 0.0, 1.0);
      vec3 hc = float(i) == u_active ? vec3(1.0, 0.78, 0.1) : vec3(1.0);
      col = mix(col, vec4(hc, 1.0), max(ring, dot0));
    }
  }
  fragColor = col;
}`

export const cornerPinDrags = defineNodeState<HandleDrag>({ label: 'corner-pin' })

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

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    outputs.set('texture', null)
    outputs.set('_error', ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : null)
    return outputs
  }

  const pts: Pt[] = CORNERS.map((c) => [ctx.num(`${c}X`, CORNER_HOME[c][0]), ctx.num(`${c}Y`, CORNER_HOME[c][1])])
  const edit = ctx.bool('edit', false)
  let drag = cornerPinDrags.get(ctx.nodeId)
  if (!drag) {
    drag = newHandleDrag()
    cornerPinDrags.set(ctx.nodeId, drag)
  }
  const step = stepHandleDrag(drag, pts, edit, source.w / source.h)
  if (step.kind === 'move') {
    const c = CORNERS[step.index]
    pts[step.index] = step.to
    setOverride(ctx.nodeId, `${c}X`, step.to[0])
    setOverride(ctx.nodeId, `${c}Y`, step.to[1])
  } else if (step.kind === 'release') {
    const c = CORNERS[step.index]
    pts[step.index] = step.to
    finishDrag(ctx.nodeId, { [`${c}X`]: step.to[0], [`${c}Y`]: step.to[1] }, outputs, 'Move corner')
  }

  const inv = invert3(squareToQuad(pts))
  outputs.set('_error', inv ? null : 'Three corners are in a line: move one out')
  const m = inv ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const material = compileFxMaterial(ctx.nodeId, FRAGMENT, UNIFORMS)
  if ('error' in material) {
    outputs.set('texture', null)
    outputs.set('_error', material.error)
    return outputs
  }
  renderer.setTime(ctx.totalTime)
  const uniforms: ThreeShaderUniform[] = [
    { name: 'u_h0', type: 'vec3', value: m.slice(0, 3) },
    { name: 'u_h1', type: 'vec3', value: m.slice(3, 6) },
    { name: 'u_h2', type: 'vec3', value: m.slice(6, 9) },
    ...pts.map((p, i): ThreeShaderUniform => ({ name: `u_c${i}`, type: 'vec2', value: p })),
    { name: 'u_edit', type: 'float', value: edit ? 1 : 0 },
    { name: 'u_active', type: 'float', value: drag.index },
    { name: 'iChannel0', type: 'sampler2D', value: source.tex },
  ]
  const texture = renderer.render(material, uniforms, ctx.nodeId, source.w, source.h)
  outputs.set('texture', texture)
  return outputs
}

export default defineNode({
  definition,
  executor,
  actions: {
    reset: async (nodeId) => {
      const home = Object.fromEntries(CORNERS.flatMap((c) => [[`${c}X`, CORNER_HOME[c][0]], [`${c}Y`, CORNER_HOME[c][1]]]))
      await setControlsUndoably(nodeId, home, 'Reset corners')
      return 'Corners reset'
    },
  },
})
