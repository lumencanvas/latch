/** Motion files for the Motion node: a VMD (MikuMikuDance) and a VRMA (VRM animation). */
import { plainBoxy } from './plainBoxy'

/** Names as a VMD has them, in Shift-JIS (which no JavaScript writes). */
const SHIFT_JIS = {
  センター: '835a8393835e815b',
  上半身: '8fe394bc9067',
  頭: '93aa',
  左腕: '8db69872',
  右腕: '89459872',
  左ひじ: '8db682d082b6',
  左足ＩＫ: '8db691ab8268826a',
  まばたき: '82dc82ce82bd82ab',
}
export type MmdName = keyof typeof SHIFT_JIS

export interface BoneKey {
  bone: MmdName
  frame: number
  at?: [number, number, number]
  turn?: [number, number, number, number]
  /** Its easing's two control points, 0 to 127, the same on every channel. */
  ease?: [number, number, number, number]
}

/** A VMD: bone keys, and a blink so it has a face too. */
export function vmd(keys: BoneKey[]): Uint8Array {
  const name = (n: MmdName) => {
    const raw = Uint8Array.from(SHIFT_JIS[n].match(/../g)!, (h) => parseInt(h, 16))
    // (after the name's end, what MMD leaves there: 0, then filler)
    return [...raw, ...[0, ...new Array<number>(14).fill(0xfd)].slice(0, 15 - raw.length)]
  }
  const pack = (n: number, set: (v: DataView) => void) => {
    const v = new DataView(new ArrayBuffer(n))
    set(v)
    return [...new Uint8Array(v.buffer)]
  }
  const u32 = (x: number) => pack(4, (v) => v.setUint32(0, x, true))
  const f32 = (xs: number[]) => xs.flatMap((x) => pack(4, (v) => v.setFloat32(0, x, true)))
  const text = (s: string, n: number) => [...new TextEncoder().encode(s), ...new Array<number>(n - s.length).fill(0)]
  const [linear, frames] = [[20, 20, 107, 107], keys.map((k) => k.frame)]
  return Uint8Array.from([
    ...text('Vocaloid Motion Data 0002', 30), ...text('Boxy', 20),
    ...u32(keys.length),
    ...keys.flatMap(({ bone, frame, at = [0, 0, 0], turn = [0, 0, 0, 1], ease = linear }) => [
      ...name(bone), ...u32(frame), ...f32(at), ...f32(turn),
      // four control numbers, each for the four channels, then the block again three times
      ...[0, 1, 2, 3].flatMap(() => ease.flatMap((e) => [e, e, e, e])),
    ]),
    ...u32(2),
    ...[0, 1].flatMap((w) => [...name('まばたき'), ...u32(w * Math.max(...frames)), ...f32([w])]),
  ])
}

/** A VRMA: Boxy's two clips on nodes with names of no meaning, the file's own table saying which bone each is. */
export function vrma({ humanoid = true, clips = true } = {}): Uint8Array {
  return plainBoxy({
    clips,
    edit: (json) => {
      const humanBones: Record<string, { node: number }> = {}
      json.nodes.forEach((n: { name: string }, node: number) => {
        const bone = BONES[n.name.replace('mixamorig:', '')]
        if (bone) humanBones[bone] = { node }
        n.name = `n.${node}`
      })
      json.extensionsUsed = [...(json.extensionsUsed ?? []), 'VRMC_vrm_animation']
      json.extensions = { ...json.extensions, VRMC_vrm_animation: { specVersion: '1.0', ...(humanoid ? { humanoid: { humanBones } } : {}) } }
    },
  })
}

const BONES: Record<string, string> = {
  Hips: 'hips', Spine: 'spine', Spine1: 'chest', Neck: 'neck', Head: 'head',
  LeftArm: 'leftUpperArm', LeftForeArm: 'leftLowerArm', LeftHand: 'leftHand',
  RightArm: 'rightUpperArm', RightForeArm: 'rightLowerArm', RightHand: 'rightHand',
  LeftUpLeg: 'leftUpperLeg', LeftLeg: 'leftLowerLeg', LeftFoot: 'leftFoot',
  RightUpLeg: 'rightUpperLeg', RightLeg: 'rightLowerLeg', RightFoot: 'rightFoot',
}
