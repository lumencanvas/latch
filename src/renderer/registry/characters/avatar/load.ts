/** Avatar's files: a VRM, GLB, glTF or FBX character, from a URL or the library, ready to pose. */
import type { VrmMetaLike } from '@hackbuild/avatar'
import type { Avatar } from '@hackbuild/avatar/three'
import type * as THREE from 'three'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import type { AvatarHandle } from '@/services/visual/avatars'
import { packedBuffers } from '@/services/visual/gltf'
import { expressionNames, licenceLine, namesToHide, vrmInfo } from './logic'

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
    // (with the presets its morphs were matched to, which the node lists)
    expressions: { ...lib.vrmExpressionSink(vrm), found: avatar.expressions.found },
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

/** What the node says of a model. */
export interface AvatarInfo {
  licence: string
  warnings: string
  clips: string[]
  parts: string[]
  expressions: string[]
}

export const NO_INFO: AvatarInfo = { licence: '', warnings: '', clips: [], parts: [], expressions: [] }

export interface LoadedAvatar {
  avatar: Avatar
  info: AvatarInfo
  source: NonNullable<AvatarHandle['source']>
}

/**
 * The character in `source`, a URL or a library file's id. `wanted` is asked after each wait: null once
 * it says no, with nothing left loaded.
 */
export async function loadAvatarFile(source: string, wanted: () => boolean = () => true): Promise<LoadedAvatar | null> {
  const lib = await avatarLib()
  const { loadAvatar, vrmHook, checkRedistribution } = lib
  const isUrl = looksLikeUrl(source)
  const url = isUrl ? source : await assetStorageManager.getAssetUrl(source)
  if (!url) throw new Error("the file isn't in this browser's library")
  if (!wanted()) return null
  const name = isUrl ? nameFromUrl(source) : undefined
  const hook = vrmHook()
  const loaded: Avatar = await loadAvatar(url, { name, vrm: { ...hook, register: (loader) => hook.register(packedBuffers(loader)) } })
  if (!wanted()) {
    loaded.dispose()
    return null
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
  const info = {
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
  return { avatar, info, source: { url, name } }
}

/** Show the parts as the file had them, then hide the named ones (by name or id, any case). */
export function applyHide(avatar: Avatar, shown: Record<string, boolean> | null, text: string): void {
  if (shown) avatar.wardrobe.restore(shown)
  const names = namesToHide(text)
  if (!names.size) return
  for (const p of avatar.wardrobe.parts) {
    if (names.has(p.name.toLowerCase()) || names.has(p.id.toLowerCase())) avatar.wardrobe.setVisible(p.id, false)
  }
}
