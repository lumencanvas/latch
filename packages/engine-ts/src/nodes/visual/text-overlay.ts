import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  createSurface,
  disposeSurface,
  drawableOf,
  fitSurface,
  publish,
  sizeOf,
  type OverlaySurface,
} from '@/registry/visual/overlayCanvas'
import declaration from '@/registry/visual/text-overlay/node'

const textState = defineNodeState<{ surface: OverlaySurface }>({
  label: 'text-overlay',
  dispose: (st) => disposeSurface(st.surface),
})

const FONTS: Record<string, string> = {
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  sans: 'system-ui, -apple-system, Helvetica, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
}

/** Fill {value} / {value2}; numbers rounded. Pure (tested). */
export function fillText(t: string, v: unknown, v2: unknown, decimals: number): string {
  const fmt = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x.toFixed(decimals) : x == null ? '' : String(x))
  return t.replace(/\{value2\}/g, fmt(v2)).replace(/\{value\}/g, fmt(v))
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const st = textState.getOrCreate(ctx.nodeId, () => ({ surface: createSurface(ctx.nodeId) }))
  const surface = st.surface
  const src = drawableOf(ctx.inputs.get('source'), surface)
  if (src) { const { w, h } = sizeOf(src); fitSurface(surface, w, h) }
  else if (surface.canvas.width !== 1280) fitSurface(surface, 1280, 720)
  const W = surface.canvas.width
  const H = surface.canvas.height
  const g = surface.ctx
  if (src) g.drawImage(src, 0, 0, W, H)
  else { g.fillStyle = '#000'; g.fillRect(0, 0, W, H) }

  const textIn = ctx.inputs.get('text')
  const template = typeof textIn === 'string' ? textIn : ctx.str('text', 'SCORE {value}')
  const line = fillText(template, ctx.inputs.get('value'), ctx.inputs.get('value2'), Math.max(0, Math.round(ctx.num('decimals', 0))))
  const sub = ctx.inputs.get('subtitle')
  const subtitle = fillText(typeof sub === 'string' ? sub : ctx.str('subtitle', ''), ctx.inputs.get('value'), ctx.inputs.get('value2'), Math.max(0, Math.round(ctx.num('decimals', 0))))
  // Size is in pixels at 720p, scaled with the texture so it looks the same at any resolution.
  const size = ctx.num('size', 36) * (H / 720)
  const font = FONTS[ctx.str('font', 'mono')] ?? FONTS.mono
  const pos = ctx.str('position', 'top-left')
  const pad = Math.max(12, size * 0.6)

  if (line || subtitle) {
    g.save()
    g.font = `bold ${size}px ${font}`
    const w1 = g.measureText(line).width
    g.font = `${size * 0.5}px ${font}`
    const w2 = subtitle ? g.measureText(subtitle).width : 0
    const bw = Math.max(w1, w2)
    const bh = size + (subtitle ? size * 0.65 : 0)
    const align = pos.endsWith('left') ? 'left' : pos.endsWith('right') ? 'right' : 'center'
    const x = align === 'left' ? pad : align === 'right' ? W - pad : W / 2
    const top = pos.startsWith('top') ? pad : pos.startsWith('bottom') ? H - pad - bh : (H - bh) / 2
    if (ctx.bool('box', false)) {
      const bx = align === 'left' ? x - pad / 2 : align === 'right' ? x - bw - pad / 2 : x - bw / 2 - pad / 2
      g.fillStyle = 'rgba(0,0,0,0.55)'
      g.fillRect(bx, top - pad / 3, bw + pad, bh + pad * 0.66)
    }
    g.textAlign = align
    g.textBaseline = 'top'
    const glow = ctx.num('glowAmount', 0.6)
    if (glow > 0) { g.shadowColor = ctx.str('glow', '#00e5ff'); g.shadowBlur = size * 0.6 * glow }
    g.fillStyle = ctx.str('color', '#ffffff')
    g.font = `bold ${size}px ${font}`
    g.fillText(line, x, top)
    if (subtitle) { g.font = `${size * 0.5}px ${font}`; g.fillText(subtitle, x, top + size * 1.1) }
    g.restore()
  }

  return new Map<string, unknown>([['texture', publish(surface)]])
}

export default defineNode({ ...declaration, executor })
