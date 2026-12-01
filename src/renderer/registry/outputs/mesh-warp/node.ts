import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { getOverrides, setOverride } from '@/engine/overrides'
import { getThreeShaderRenderer, type ThreeShaderUniform } from '@/services/visual/ThreeShaderRenderer'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { gridPoints, homeGrid, resampleGrid, type Grid } from '@/services/output/warp'
import { finishDrag, newHandleDrag, settleDrag, setControlsUndoably, stepHandleDrag, type HandleDrag } from '@/services/output/handleDrag'
import { compileFxMaterial, resolveEffectSource } from '../../visual/shared'

/**
 * Mesh Warp (parity plan 8.4): bend an image onto a curved or uneven surface (a column, a dome, a
 * sculpture) by dragging the points of a grid laid over it. Each cell of the grid is a bilinear
 * patch; the shader finds, for each output pixel, the cell it lands in and where (inverse bilinear,
 * `invBilinear` in services/output/warp.ts, which is tested). Edited on the output like Corner Pin.
 *
 * The points are saved in the node's data as `points` ([x0, y0, x1, y1, …], row by row from the
 * bottom), not as controls: a 5 × 5 grid would be fifty number fields.
 */
const MAX = 5

/** The shader's grid: always MAX per row (x, y, 0), so GLSL 1.0 can index it with loop counters. */
const UNIFORMS: UniformDefinition[] = [
  // Declared through the colour-list path, which is what makes a `vec3 u_pts[25]` array.
  { name: 'u_pts', type: 'color[]', label: '', default: [], count: MAX * MAX },
  { name: 'u_cols', type: 'float', label: '', default: 3 },
  { name: 'u_rows', type: 'float', label: '', default: 3 },
  { name: 'u_edit', type: 'float', label: '', default: 0 },
  { name: 'u_active', type: 'float', label: '', default: -1 },
]

const FRAGMENT = `float cr(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
// Where p falls in the patch a (0,0) b (1,0) c (1,1) d (0,1); (-1, -1) outside.
vec2 invBilinear(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  vec2 e = b - a; vec2 f = d - a; vec2 g = a - b + c - d; vec2 h = p - a;
  float k2 = cr(g, f); float k1 = cr(e, f) + cr(h, g); float k0 = cr(h, e);
  float v0; float v1;
  if (abs(k2) < 1e-6) {
    if (abs(k1) < 1e-9) return vec2(-1.0);
    v0 = -k0 / k1; v1 = v0;
  } else {
    float disc = k1 * k1 - 4.0 * k0 * k2;
    if (disc < 0.0) return vec2(-1.0);
    float w = sqrt(disc);
    v0 = (-k1 - w) / (2.0 * k2); v1 = (-k1 + w) / (2.0 * k2);
  }
  for (int n = 0; n < 2; n++) {
    float v = n == 0 ? v0 : v1;
    float dx = e.x + g.x * v; float dy = e.y + g.y * v;
    float u = abs(dx) > abs(dy) ? (h.x - f.x * v) / dx : (h.y - f.y * v) / dy;
    if (u >= -1e-5 && u <= 1.00001 && v >= -1e-5 && v <= 1.00001) return clamp(vec2(u, v), 0.0, 1.0);
  }
  return vec2(-1.0);
}
vec2 toSource(vec2 p) {
  for (int j = 0; j < ${MAX - 1}; j++) {
    if (float(j) >= u_rows - 1.0) break;
    for (int i = 0; i < ${MAX - 1}; i++) {
      if (float(i) >= u_cols - 1.0) break;
      vec2 uv = invBilinear(p, u_pts[j * ${MAX} + i].xy, u_pts[j * ${MAX} + i + 1].xy,
        u_pts[j * ${MAX} + i + ${MAX + 1}].xy, u_pts[j * ${MAX} + i + ${MAX}].xy);
      if (uv.x >= 0.0) return (vec2(float(i), float(j)) + uv) / vec2(u_cols - 1.0, u_rows - 1.0);
    }
  }
  return vec2(-1.0);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 px = 1.0 / iResolution.xy;
  vec2 uv = fragCoord * px;
  vec2 s = toSource(uv);
  bool inside = s.x >= 0.0;
  vec4 col = inside ? texture2D(iChannel0, s) : vec4(0.0, 0.0, 0.0, 1.0);
  if (u_edit > 0.5) {
    if (inside) {
      // The grid's cells, split in four, one pixel wide wherever the warp stretches them.
      vec2 cells = vec2(u_cols - 1.0, u_rows - 1.0) * 4.0;
      vec2 sx = toSource(uv + vec2(px.x, 0.0)); vec2 sy = toSource(uv + vec2(0.0, px.y));
      vec2 fw = (abs(sx - s) + abs(sy - s)) * cells;
      vec2 g = abs(fract(s * cells + 0.5) - 0.5) / max(fw, vec2(1e-5));
      vec2 major = abs(fract(s * cells / 4.0 + 0.5) - 0.5) / max(fw / 4.0, vec2(1e-5));
      float line = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
      float bold = 1.0 - clamp(min(major.x, major.y) - 0.5, 0.0, 1.0);
      col.rgb = mix(col.rgb, vec3(0.25, 0.85, 1.0), max(line * 0.35, bold * 0.8));
    }
    float r = max(8.0, iResolution.y * 0.016);
    for (int j = 0; j < ${MAX}; j++) {
      if (float(j) >= u_rows) break;
      for (int i = 0; i < ${MAX}; i++) {
        if (float(i) >= u_cols) break;
        float d = length(fragCoord - u_pts[j * ${MAX} + i].xy * iResolution.xy);
        float ring = 1.0 - clamp(abs(d - r) - 1.5, 0.0, 1.0);
        float dot0 = 1.0 - clamp(d - r * 0.25, 0.0, 1.0);
        vec3 hc = float(j) * u_cols + float(i) == u_active ? vec3(1.0, 0.78, 0.1) : vec3(1.0);
        col = mix(col, vec4(hc, 1.0), max(ring, dot0));
      }
    }
  }
  fragColor = col;
}`

export const meshWarpDrags = defineNodeState<HandleDrag>({ label: 'mesh-warp' })

/** The grid size a saved `points` list is for (n × n), or 0 when it isn't a usable grid. */
export function gridSizeOf(g: unknown): number {
  if (!Array.isArray(g) || !g.every((v) => typeof v === 'number' && Number.isFinite(v))) return 0
  const n = Math.round(Math.sqrt(g.length / 2))
  return n >= 2 && n <= MAX && n * n * 2 === g.length ? n : 0
}

const sizeOf = (raw: string) => Math.min(MAX, Math.max(2, Math.round(Number(raw)) || 3))

const definition: NodeDefinition = {
  id: 'mesh-warp',
  name: 'Mesh Warp',
  version: '1.0.0',
  category: 'outputs',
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

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  settleDrag(ctx.nodeId, (k) => ctx.controls.get(k))
  const renderer = getThreeShaderRenderer()
  const source = resolveEffectSource(ctx.nodeId, renderer, ctx.inputs.get('source'))
  if (!source) {
    outputs.set('texture', null)
    outputs.set('_error', ctx.inputs.get('source') ? 'Unsupported source. Connect a texture or video feed.' : null)
    return outputs
  }

  const n = sizeOf(ctx.str('grid', '3'))
  const saved = getOverrides(ctx.nodeId)?.get('points') ?? ctx.controls.get('points')
  const savedN = gridSizeOf(saved)
  let g: Grid
  if (!savedN) {
    g = homeGrid(n, n)
  } else if (savedN !== n) {
    // The grid size changed: the same shape on the new grid, saved once.
    g = resampleGrid(saved as Grid, savedN, savedN, n, n)
    setOverride(ctx.nodeId, 'points', g)
    finishDrag(ctx.nodeId, { points: g }, outputs, 'Change grid')
  } else {
    g = saved as Grid
  }

  const edit = ctx.bool('edit', false)
  let drag = meshWarpDrags.get(ctx.nodeId)
  if (!drag) {
    drag = newHandleDrag()
    meshWarpDrags.set(ctx.nodeId, drag)
  }
  const step = stepHandleDrag(drag, gridPoints(g), edit, source.w / source.h)
  if (step.kind === 'move') {
    g = g.slice()
    g[step.index * 2] = step.to[0]
    g[step.index * 2 + 1] = step.to[1]
    setOverride(ctx.nodeId, 'points', g)
  } else if (step.kind === 'release') {
    finishDrag(ctx.nodeId, { points: g }, outputs, 'Move grid point')
  }

  const packed = new Array<number>(MAX * MAX * 3).fill(0)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      packed[(j * MAX + i) * 3] = g[(j * n + i) * 2]
      packed[(j * MAX + i) * 3 + 1] = g[(j * n + i) * 2 + 1]
    }
  }
  const material = compileFxMaterial(ctx.nodeId, FRAGMENT, UNIFORMS)
  if ('error' in material) {
    outputs.set('texture', null)
    outputs.set('_error', material.error)
    return outputs
  }
  renderer.setTime(ctx.totalTime)
  const uniforms: ThreeShaderUniform[] = [
    { name: 'u_pts', type: 'vec3[]', value: packed },
    { name: 'u_cols', type: 'float', value: n },
    { name: 'u_rows', type: 'float', value: n },
    { name: 'u_edit', type: 'float', value: edit ? 1 : 0 },
    { name: 'u_active', type: 'float', value: drag.index },
    { name: 'iChannel0', type: 'sampler2D', value: source.tex },
  ]
  outputs.set('texture', renderer.render(material, uniforms, ctx.nodeId, source.w, source.h))
  outputs.set('_error', null)
  return outputs
}

export default defineNode({
  definition,
  executor,
  actions: {
    reset: async (nodeId, controls = {}) => {
      const n = sizeOf(String(controls.grid ?? '3'))
      await setControlsUndoably(nodeId, { points: homeGrid(n, n) }, 'Reset grid')
      return 'Grid reset'
    },
  },
})
