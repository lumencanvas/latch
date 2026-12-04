import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load, checkRedistribution, type VrmMetaLike } from '@hackbuild/avatar'
import { loadAvatar } from '@hackbuild/avatar/three'
import { vrmHook } from '@hackbuild/avatar/vrm'
import { vrmInfo, licenceLine, expressionNames } from './logic'

/**
 * The real libraries (no mocks) on the example character made by scripts/make-avatar-demo.mjs:
 * @hackbuild/avatar with three-vrm, on LATCH's three. Catches a broken demo file and a library
 * that no longer fits LATCH's three.
 */
describe('avatar-demo.vrm through @hackbuild/avatar', () => {
  it('loads as a VRM 1.0 humanoid with expressions, a Hat part and a licence that allows sharing', async () => {
    await load()
    const bytes = readFileSync(join(__dirname, '../../../../../public/samples/avatar-demo.vrm'))
    const avatar = await loadAvatar(new Uint8Array(bytes), { name: 'avatar-demo.vrm', vrm: vrmHook() })
    expect(avatar.format).toBe('vrm')
    expect(avatar.vrm).not.toBeNull()
    for (const b of ['hips', 'head', 'leftUpperArm', 'rightHand', 'leftFoot'] as const) expect(avatar.bones[b]).toBeTruthy()
    expect(avatar.wardrobe.parts.map((p) => p.name)).toContain('Hat')
    // Its expressions, for Speech Actions: the mood it can show, the mouth shapes and the blinks.
    expect(expressionNames(avatar)).toEqual(expect.arrayContaining(['happy', 'aa', 'ou', 'blink', 'blinkLeft']))
    const info = vrmInfo((avatar.vrm?.vrm as { meta?: unknown }).meta)
    expect(info).toMatchObject({ title: 'Boxy', authors: 'LATCH' })
    const verdict = checkRedistribution(avatar.vrm?.meta as VrmMetaLike, { modified: false })
    expect(verdict.ok).toBe(true)
    expect(licenceLine('vrm', info, verdict)).toBe('Boxy by LATCH. Licence: https://vrm.dev/licenses/1.0/. May be shared.')

    // An expression reaches the morph target it is bound to once the frame's update runs.
    avatar.expressions.setValue('happy', 0.7)
    avatar.update(1 / 60)
    let smile = -1
    avatar.root.traverse((o) => {
      const m = o as unknown as { morphTargetInfluences?: number[]; morphTargetDictionary?: Record<string, number> }
      if (m.morphTargetInfluences && m.morphTargetDictionary?.Smile !== undefined) smile = m.morphTargetInfluences[m.morphTargetDictionary.Smile]
    })
    expect(smile).toBeCloseTo(0.7)

    // Each eye blinks alone, and the vowels have their own mouth shapes.
    const morph = (mesh: string, target: string) => {
      let v = -1
      avatar.root.traverse((o) => {
        const m = o as unknown as { name: string; morphTargetInfluences?: number[]; morphTargetDictionary?: Record<string, number> }
        if (m.name === mesh && m.morphTargetInfluences && m.morphTargetDictionary?.[target] !== undefined) v = m.morphTargetInfluences[m.morphTargetDictionary[target]]
      })
      return v
    }
    avatar.expressions.setValue('happy', 0)
    avatar.expressions.setValue('blinkLeft', 1)
    avatar.expressions.setValue('ou', 1)
    avatar.update(1 / 60)
    expect([morph('Eyes', 'BlinkL'), morph('Eyes', 'BlinkR'), morph('Mouth', 'O')]).toEqual([1, 0, 1])
    avatar.dispose()
  })
})
