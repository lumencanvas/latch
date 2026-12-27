import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { loadFont, type LoadedFont } from '../../services/visual/fonts'
import { defineNodeState } from '@/engine/nodeState'
import { updatePrimitiveMesh } from '../../shared/3d/shared'
import declaration from '@/registry/3d/text-3d/node'

/**
 * Text 3D (parity plan 5.6): words as solid 3D letters. The built-in font is JetBrains Mono (OFL);
 * Font takes the URL of any TTF, OTF or WOFF file. The font and three's text geometry load on first
 * use; until then the node outputs an empty mesh, so wiring and the scene stay as they are.
 */
type TextGeometryCtor = typeof import('three/examples/jsm/geometries/TextGeometry.js').TextGeometry
type FontCtor = typeof import('three/examples/jsm/loaders/FontLoader.js').Font

let three: { TextGeometry: TextGeometryCtor; Font: FontCtor } | null = null
let threeLoad: Promise<void> | null = null
function loadTextGeometry(): Promise<void> {
  threeLoad ??= Promise.all([
    import('three/examples/jsm/geometries/TextGeometry.js'),
    import('three/examples/jsm/loaders/FontLoader.js'),
  ]).then(([g, f]) => { three = { TextGeometry: g.TextGeometry, Font: f.Font } })
  threeLoad.catch(() => { threeLoad = null }) // a failed import can be tried again
  return threeLoad
}

/** Fonts loaded so far, by URL ('' = built in), or why one failed (and when); the ones on their way. */
const fonts = new Map<string, LoadedFont | Error>()
const failedAt = new Map<string, number>()
const loading = new Set<string>()
/** A failed font is tried again after this long (offline, a host that was down, CORS fixed). */
const RETRY_MS = 10_000
/** A font URL is fetched once it has stayed the same this long (not every keystroke of typing it). */
const SETTLE_MS = 600
/** What each node's Font URL has been since when, for the settle wait. */
const typed = defineNodeState<{ url: string; since: number }>({ label: 'text-3d' })

export const isFontUrl = (url: string) => url === '' || /^(https?:|blob:|data:)/i.test(url)

function fontFor(url: string): LoadedFont | Error | undefined {
  let got = fonts.get(url)
  if (got instanceof Error && Date.now() - (failedAt.get(url) ?? 0) > RETRY_MS) {
    fonts.delete(url)
    got = undefined
  }
  if (got || loading.has(url)) return got
  loading.add(url)
  void Promise.all([loadFont(url), loadTextGeometry()])
    .then(([f]) => fonts.set(url, f))
    .catch((e: unknown) => {
      fonts.set(url, e instanceof Error ? e : new Error(String(e)))
      failedAt.set(url, Date.now())
    })
    .finally(() => loading.delete(url))
  return undefined
}

/** Wait for a font (tests, and anything that wants the letters at once). */
export async function text3DReady(url = ''): Promise<void> {
  fontFor(url)
  while (loading.has(url)) await new Promise((r) => setTimeout(r, 5))
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = ctx.inputs.get('text')
  const text = String(wired ?? ctx.str('text', 'LATCH')).slice(0, 2000)
  const url = ctx.str('font', '').trim()
  const size = Math.min(100, Math.max(0.01, ctx.num('size', 0.5) || 0.5))
  const depth = Math.min(100, Math.max(0, ctx.num('depth', 0.12)))
  const align = ctx.str('align', 'center')
  const bevel = ctx.bool('bevel', false)
  const segments = Math.round(Math.min(32, Math.max(1, ctx.num('curveSegments', 6) || 1)))

  const out = new Map<string, unknown>()
  // Only a whole URL, and only once it has stopped changing (typing one shouldn't fetch every prefix).
  const t = typed.get(ctx.nodeId)
  const now = Date.now()
  if (!t || t.url !== url) typed.set(ctx.nodeId, { url, since: now })
  const settled = url === '' || now - (t && t.url === url ? t.since : now) >= SETTLE_MS
  let font: LoadedFont | Error | undefined
  if (!isFontUrl(url)) font = new Error('Font URL must be a full address (https://…)')
  else if (settled) font = fontFor(url)
  if (font instanceof Error) out.set('_error', `Font: ${font.message}`)
  const ready = !!font && !(font instanceof Error) && !!three

  const key = ready ? JSON.stringify([text, url, size, depth, align, bevel, segments]) : 'empty'
  const mesh = updatePrimitiveMesh(ctx, key, () => {
    if (!ready || !text.trim()) return new THREE.BufferGeometry()
    const f = font as LoadedFont
    f.ensure(text)
    const geometry = new three!.TextGeometry(text, {
      font: new three!.Font(f.data as unknown as ConstructorParameters<FontCtor>[0]),
      size,
      depth,
      curveSegments: segments,
      bevelEnabled: bevel,
      bevelThickness: Math.min(depth * 0.4, size * 0.04),
      bevelSize: size * 0.03,
      bevelSegments: 3,
    })
    // Line it up: the chosen edge (or the middle) at x 0, the baseline at y 0, centred in depth.
    geometry.computeBoundingBox()
    const b = geometry.boundingBox!
    const x = align === 'left' ? -b.min.x : align === 'right' ? -b.max.x : -(b.min.x + b.max.x) / 2
    geometry.translate(x, 0, -depth / 2)
    return geometry
  })
  out.set('object', mesh)
  return out
}

/** Test-only: forget loaded fonts. */
export function __resetText3DForTest(): void {
  fonts.clear()
  failedAt.clear()
  loading.clear()
}

export default defineNode({ ...declaration, executor })
