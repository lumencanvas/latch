import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { registerAvatar, unregisterAvatar, updateAvatars, type AvatarHandle } from '@/services/visual/avatars'
import { applyHide, loadAvatarFile, NO_INFO, type AvatarInfo } from '@/registry/characters/avatar/load'
import { statusLine } from '@/registry/characters/avatar/logic'
import declaration from '@/registry/characters/avatar/node'

/**
 * Avatar (parity plan 6.1): a character from a VRM, GLB/glTF or FBX file, placed in one shared
 * humanoid space by `@hackbuild/avatar` (VRM bone names, T pose, facing +Z, metres, feet on the
 * floor), so the other character nodes work on any of them. Loads in the background, like 3D Model;
 * the library itself loads with the first Avatar. Stop and deleting the node free the model.
 */

interface AvatarRig {
  source: string
  /** Bumped by every load and release: a load that finishes under an older number is thrown away. */
  gen: number
  loading: boolean
  error: string
  handle: AvatarHandle | null
  info: AvatarInfo
  /** The expression the node set last, put back to 0 when it changes. */
  expression: string
  /** The Hide text applied last, and the parts' visibility as the file had it. */
  hide: string
  shown: Record<string, boolean> | null
}

function release(rig: AvatarRig): void {
  rig.gen++
  rig.loading = false
  const h = rig.handle
  if (!h) return
  rig.handle = null
  unregisterAvatar(h)
  try {
    h.avatar.dispose()
  } catch (e) {
    console.warn('[avatar] dispose failed:', e)
  }
}

/** Per node. Every frame ends with the avatars applying what the nodes wrote (`updateAvatars`). */
export const avatarRigs = defineNodeState<AvatarRig>({ label: 'avatar', dispose: release, endFrame: updateAvatars })

async function load(rig: AvatarRig, source: string): Promise<void> {
  const gen = ++rig.gen
  rig.loading = true
  rig.error = ''
  try {
    const loaded = await loadAvatarFile(source, () => gen === rig.gen)
    if (!loaded) return
    rig.info = loaded.info
    rig.shown = loaded.avatar.wardrobe.snapshot()
    rig.hide = ''
    rig.expression = ''
    rig.handle = registerAvatar(loaded.avatar, loaded.source)
  } catch (e) {
    if (gen !== rig.gen) return
    rig.error = `Couldn't load the model: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    if (gen === rig.gen) rig.loading = false
  }
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const asset = ctx.controls.get('file')
  const url = ctx.str('url', '').trim()
  const source = url || (typeof asset === 'string' ? asset : '')

  let rig = avatarRigs.get(ctx.nodeId)
  if (!rig) {
    rig = { source: '', gen: 0, loading: false, error: '', handle: null, info: NO_INFO, expression: '', hide: '', shown: null }
    avatarRigs.set(ctx.nodeId, rig)
  }
  if (source !== rig.source) {
    release(rig)
    rig.source = source
    rig.error = ''
    rig.info = NO_INFO
    if (source) void load(rig, source)
  }

  const h = rig.handle
  if (h) {
    h.dt = Math.max(0, ctx.deltaTime)
    const expression = wiredOrTyped(ctx, 'expression', 'neutral') // an empty wired one meant neutral
    const amount = Math.min(1, Math.max(0, ctx.num('amount', 1)))
    if (expression !== rig.expression && rig.expression && rig.expression !== 'neutral') h.avatar.expressions.setValue(rig.expression, 0)
    rig.expression = expression
    if (expression !== 'neutral') h.avatar.expressions.setValue(expression, amount)
    const hide = ctx.str('hide', '')
    if (hide !== rig.hide) {
      applyHide(h.avatar, rig.shown, hide)
      rig.hide = hide
    }
  }

  const out = new Map<string, unknown>([
    ['object', h ? h.avatar.root : null],
    ['ready', !!h],
    ['status', statusLine({ loading: rig.loading, error: rig.error, format: h?.avatar.format, dialect: h?.avatar.dialect })],
    ['licence', rig.info.licence],
    ['warnings', rig.info.warnings],
    ['clips', rig.info.clips],
    ['parts', rig.info.parts],
    ['expressions', rig.info.expressions],
  ])
  if (rig.error) out.set('_error', rig.error)
  return out
}

export default defineNode({ ...declaration, executor })
