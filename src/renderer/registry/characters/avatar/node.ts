import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import type * as THREE from 'three'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { registerAvatar, unregisterAvatar, updateAvatars, type AvatarHandle } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import type { VrmMetaLike } from '@hackbuild/avatar'
import { expressionNames, licenceLine, namesToHide, statusLine, vrmInfo } from './logic'

/**
 * Avatar (parity plan 6.1): a character from a VRM, GLB/glTF or FBX file, placed in one shared
 * humanoid space by `@hackbuild/avatar` (VRM bone names, T pose, facing +Z, metres, feet on the
 * floor), so the other character nodes work on any of them. Loads in the background, like 3D Model;
 * the library itself loads with the first Avatar. Stop and deleting the node free the model.
 */

type VrmModule = typeof import('@hackbuild/avatar/vrm')

interface AvatarLib {
  loadAvatar: typeof import('@hackbuild/avatar/three').loadAvatar
  vrmHook: VrmModule['vrmHook']
  toVrm: VrmModule['toVrm']
  vrmBones: VrmModule['vrmBones']
  vrmExpressionSink: VrmModule['vrmExpressionSink']
  checkRedistribution: typeof import('@hackbuild/avatar').checkRedistribution
}

/**
 * A rig that isn't VRM (GLB, FBX) gets the VRM's normalized skeleton too (`toVrm`): bones at rest
 * aligned with the body, which three-vrm copies onto the model's own each frame. Every character
 * node turns bones in the body's frame, and a Mixamo or Blender rig's own bones aren't in it (they
 * run along the limbs, often rolled), so a nod would tilt the head. The model and the skeleton sit
 * in one group, which is the avatar's object from here on.
 */
export function unifyRig(avatar: Avatar, lib: Pick<AvatarLib, 'toVrm' | 'vrmBones' | 'vrmExpressionSink'>): Avatar {
  if (avatar.vrm) {
    if (String((avatar.vrm.meta as { metaVersion?: unknown } | null)?.metaVersion) !== '0') return avatar
    // A VRM 0.x faces −Z in its file; three-vrm turns its scene 180° to face the camera, so its
    // normalized bones face −Z (left at −X) in the avatar's own frame, the other way from every
    // character node's. It gets a body-aligned normalized skeleton over its raw bones, as GLB and FBX
    // rigs do, which drives them; its own copy is switched off, while its expressions, spring bones
    // and look-at run as before.
    const vrm0 = avatar.vrm.vrm as { humanoid: { autoUpdateHumanBones: boolean; getRawBoneNode(name: string): THREE.Object3D | null } }
    const raw: Partial<Record<string, THREE.Object3D>> = {}
    for (const name of Object.keys(avatar.bones)) {
      const b = vrm0.humanoid.getRawBoneNode(name)
      if (b) raw[name] = b
    }
    vrm0.humanoid.autoUpdateHumanBones = false
    const rig = lib.toVrm({ root: avatar.root, bones: raw as Avatar['bones'], vrm: null })
    const group = rig.scene
    return {
      ...avatar,
      root: group,
      bones: lib.vrmBones(rig),
      update: (dt: number) => {
        rig.humanoid.update()
        avatar.update(dt)
      },
      dispose: () => {
        avatar.dispose()
        group.removeFromParent()
      },
    }
  }
  const vrm = lib.toVrm(avatar)
  const group = vrm.scene
  return {
    ...avatar,
    root: group,
    bones: lib.vrmBones(vrm),
    expressions: lib.vrmExpressionSink(vrm),
    update: (dt: number) => vrm.update(dt),
    dispose: () => {
      avatar.dispose()
      group.removeFromParent()
    },
  }
}

let lib: Promise<AvatarLib> | null = null

function avatarLib(): Promise<AvatarLib> {
  if (!lib) {
    const p = (async () => {
      const [core, three, vrm] = await Promise.all([
        import('@hackbuild/avatar'),
        import('@hackbuild/avatar/three'),
        import('@hackbuild/avatar/vrm'),
      ])
      await core.load() // the rig wasm (inlined in the package) that maps bone names
      return {
        loadAvatar: three.loadAvatar,
        vrmHook: vrm.vrmHook,
        toVrm: vrm.toVrm,
        vrmBones: vrm.vrmBones,
        vrmExpressionSink: vrm.vrmExpressionSink,
        checkRedistribution: core.checkRedistribution,
      }
    })()
    lib = p
    p.catch(() => {
      if (lib === p) lib = null
    })
  }
  return lib
}

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)

function nameFromUrl(url: string): string | undefined {
  try {
    const path = new URL(url, 'https://x.invalid/').pathname
    const last = path.slice(path.lastIndexOf('/') + 1)
    return last ? decodeURIComponent(last) : undefined
  } catch {
    return undefined
  }
}

interface Info {
  licence: string
  warnings: string
  clips: string[]
  parts: string[]
  expressions: string[]
}

const NO_INFO: Info = { licence: '', warnings: '', clips: [], parts: [], expressions: [] }

interface AvatarRig {
  source: string
  /** Bumped by every load and release: a load that finishes under an older number is thrown away. */
  gen: number
  loading: boolean
  error: string
  handle: AvatarHandle | null
  info: Info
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
    const lib = await avatarLib()
    const { loadAvatar, vrmHook, checkRedistribution } = lib
    const url = looksLikeUrl(source) ? source : await assetStorageManager.getAssetUrl(source)
    if (!url) throw new Error("the file isn't in this browser's library")
    if (gen !== rig.gen) return
    const loaded: Avatar = await loadAvatar(url, { name: looksLikeUrl(source) ? nameFromUrl(source) : undefined, vrm: vrmHook() })
    if (gen !== rig.gen) {
      loaded.dispose()
      return
    }
    let avatar = loaded
    try {
      avatar = unifyRig(loaded, lib)
    } catch (e) {
      // No humanoid skeleton to normalize (a prop, a partial rig): it still shows, unposed.
      loaded.warnings.push(e instanceof Error ? e.message : String(e))
    }
    // Clip Player finds a model's clips on its objects; a loaded glTF keeps them beside the scene.
    if (!avatar.root.animations.length && avatar.animations.length) avatar.root.animations = avatar.animations
    const fullMeta = (avatar.vrm?.vrm as { meta?: unknown } | undefined)?.meta
    const isVrm = avatar.format === 'vrm' && !!avatar.vrm
    rig.info = {
      licence: licenceLine(
        isVrm ? 'vrm' : avatar.format,
        isVrm ? vrmInfo(fullMeta) : null,
        isVrm ? checkRedistribution(avatar.vrm?.meta as VrmMetaLike, { modified: false }) : null,
      ),
      warnings: avatar.warnings.join(' '),
      clips: avatar.animations.map((a) => a.name),
      parts: avatar.wardrobe.parts.map((p) => p.name),
      expressions: expressionNames(avatar),
    }
    rig.shown = avatar.wardrobe.snapshot()
    rig.hide = ''
    rig.expression = ''
    rig.handle = registerAvatar(avatar, { url, name: looksLikeUrl(source) ? nameFromUrl(source) : undefined })
  } catch (e) {
    if (gen !== rig.gen) return
    rig.error = `Couldn't load the model: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    if (gen === rig.gen) rig.loading = false
  }
}

/** Show the parts as the file had them, then hide the named ones (by name or id, any case). */
function applyHide(avatar: Avatar, shown: Record<string, boolean> | null, text: string): void {
  if (shown) avatar.wardrobe.restore(shown)
  const names = namesToHide(text)
  if (!names.size) return
  for (const p of avatar.wardrobe.parts) {
    if (names.has(p.name.toLowerCase()) || names.has(p.id.toLowerCase())) avatar.wardrobe.setVisible(p.id, false)
  }
}

const EXPRESSIONS = ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised', 'blink', 'aa', 'ih', 'ou', 'ee', 'oh']

const definition: NodeDefinition = {
  id: 'avatar',
  name: 'Avatar',
  version: '1.0.0',
  category: 'characters',
  description: 'A character from a VRM, GLB or FBX file, ready to pose and animate, with its expressions',
  icon: 'person-standing',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'Overrides the file and the URL control' },
    { id: 'expression', type: 'string', label: 'Expression', description: 'An expression name (happy, sad, aa, blink…); overrides the control' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the expression is, 0–1' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'The character: on to Scene 3D, a Clip Player or a Transform 3D' },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    { id: 'status', type: 'string', label: 'Status', description: 'The format and rig, Loading…, or what went wrong' },
    { id: 'licence', type: 'string', label: 'Licence', description: 'What a VRM file says about using and sharing it' },
    { id: 'warnings', type: 'string', label: 'Warnings' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'The animations in the file (a Motion node plays them)' },
    { id: 'parts', type: 'array', label: 'Parts', description: 'Its wardrobe parts (hair, top, shoes…), by name' },
    { id: 'expressions', type: 'array', label: 'Expressions', description: 'The expressions it can show (happy, aa, blink…), by name: for Speech Actions' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'File', default: null, description: 'A .vrm, .glb or .fbx from your library, or a sample', props: { assetType: 'all', samples: 'avatar' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', description: 'A model on the web (used instead of the file)', props: { placeholder: 'https://…/character.vrm' } },
    {
      id: 'expression', type: 'select', label: 'Expression', default: 'neutral',
      props: { options: EXPRESSIONS.map((e) => ({ value: e, label: e === 'aa' || e === 'ih' || e === 'ou' || e === 'ee' || e === 'oh' ? `Mouth ${e}` : e[0].toUpperCase() + e.slice(1) })) },
    },
    { id: 'amount', type: 'slider', label: 'Amount', default: 1, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'hide', type: 'text', label: 'Hide Parts', default: '', description: 'Part names to hide, separated by commas (the Parts output lists them)', props: { placeholder: 'glasses, hat' } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'asset', bind: 'file', label: 'File', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'select', bind: 'expression', label: 'Expression' }] },
      { widgets: [{ type: 'slider', bind: 'amount', label: 'Amount' }] },
      { widgets: [{ type: 'text', bind: 'hide', label: 'Hide Parts' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
      { widgets: [{ type: 'readout', bind: 'licence', source: 'output', label: 'Licence' }] },
    ],
  },
  tags: ['avatar', 'character', 'vrm', 'vroid', 'mixamo', 'humanoid', 'person', 'model', 'glb', 'fbx', 'expression', 'face', 'puppet', 'vtuber', '3d'],
  info: {
    overview:
      'Loads a character from a file in your library or a URL: VRM (VRoid and most VTuber avatars), GLB or glTF (Blender and most 3D tools) or FBX (Mixamo). Every character is brought to the same standing pose and size, facing the camera with its feet on the floor, so the other Characters nodes work on any of them. Wire Object into Scene 3D. Expression sets a face (happy, sad, surprised, a mouth shape…) with Amount; Hide parts takes off glasses, a hat or anything the Parts output lists. A VRM file says who made it and whether it may be shared: the node shows it.',
    tips: [
      'To try it, pick a sample in Model file: the pink and black robot (with 21 moves for Motion), Moheeb (LATCH\'s maker) or Boxy, a small VRM with a Hat part and happy, aa and blink expressions.',
      'VRoid Hub and VRoid Studio give free VRM characters; check each one\'s licence before using it in public.',
      'A camera at height 1.4 looking at 1.3 frames a face; at 1 looking at 0.9, the whole body.',
      'A Motion node after it plays the clips in its file, or any BVH, VMD, VRMA, FBX or GLB motion: try /samples/wave.bvh.',
      'For blinking, breathing and looking around without wiring anything, put an Alive after it; Lip Sync moves the mouth with a voice.',
    ],
    pairsWith: ['avatar-motion', 'avatar-presence', 'lip-sync', 'look-at', 'reach', 'scene-3d'],
  },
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

export default defineNode({ definition, executor })
