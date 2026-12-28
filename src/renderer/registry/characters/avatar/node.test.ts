import { describe, it, expect, beforeEach, vi } from 'vitest'

type Deferred = { url: string; resolve: (a: unknown) => void; reject: (e: unknown) => void }

const h = vi.hoisted(() => ({
  loads: [] as Deferred[],
  hook: { register() {}, finish() { return null } },
  verdict: { ok: true } as { ok: boolean; needsConfirm?: boolean; reason?: string },
  assetUrl: 'blob:https://latch.test/1' as string | null,
}))

vi.mock('@hackbuild/avatar', () => ({
  load: vi.fn(async () => {}),
  checkRedistribution: vi.fn(() => h.verdict),
}))
vi.mock('@hackbuild/avatar/three', () => ({
  loadAvatar: vi.fn((url: string) => new Promise((resolve, reject) => h.loads.push({ url, resolve, reject }))),
}))
vi.mock('@hackbuild/avatar/vrm', () => ({
  vrmHook: vi.fn(() => h.hook),
  // A GLB gets a normalized skeleton: here its "group" is its own root, so tests can follow one object.
  toVrm: vi.fn((a: { root: Record<string, unknown>; update: (dt: number) => void }) => ({
    scene: Object.assign(a.root, { removeFromParent: vi.fn() }),
    update: (dt: number) => a.update(dt),
  })),
  vrmBones: vi.fn(() => ({})),
  vrmExpressionSink: vi.fn(() => ({ setValue: vi.fn() })),
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: { getAssetUrl: vi.fn(async () => h.assetUrl) },
}))

import spec from '@latch/engine-ts/nodes/characters/avatar'
import { licenceLine, namesToHide, statusLine, vrmInfo } from './logic'
import { avatarOf, liveAvatarCount } from '@/services/visual/avatars'
import { collectedLifecycles } from '@/engine/nodeState'
import { loadAvatar } from '@hackbuild/avatar/three'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

function fakeAvatar(format = 'vrm') {
  const parts = [
    { id: 'p1', name: 'Glasses', visible: true },
    { id: 'p2', name: 'Hat', visible: false },
    { id: 'p3', name: 'Hair', visible: true },
  ]
  const values = new Map<string, number>()
  return {
    format,
    dialect: 'vroid',
    root: { animations: [] as unknown[] },
    animations: [{ name: 'Idle' }, { name: 'Wave' }],
    warnings: ['spring bones skipped'],
    values,
    parts,
    expressions: { setValue: vi.fn((n: string, w: number) => values.set(n, w)) },
    wardrobe: {
      parts,
      snapshot: () => Object.fromEntries(parts.map((p) => [p.id, p.visible])),
      restore: (s: Record<string, boolean>) => parts.forEach((p) => { p.visible = s[p.id] }),
      setVisible: (id: string, on: boolean) => { parts.find((p) => p.id === id)!.visible = on },
    },
    vrm: format === 'vrm'
      ? { meta: { metaVersion: '1', allowRedistribution: true }, vrm: { meta: { name: 'Alicia', authors: ['Niconi', 'Dwango'], licenseUrl: 'https://vrm.dev/licenses/1.0/' } } }
      : null,
    update: vi.fn(),
    dispose: vi.fn(),
  }
}

/** Let the lazy imports and the asset lookup settle until the next load is waiting. */
async function nextLoad(count: number): Promise<Deferred> {
  await vi.waitFor(() => expect(h.loads.length).toBeGreaterThanOrEqual(count))
  return h.loads[count - 1]
}

const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  resetNodeState()
  h.loads = []
  h.verdict = { ok: true }
  h.assetUrl = 'blob:https://latch.test/1'
  vi.mocked(loadAvatar).mockClear()
  vi.mocked(assetStorageManager.getAssetUrl).mockClear()
})

describe('avatar logic', () => {
  it('reads VRM 1.0 and 0.x metadata and says whether the file may be shared', () => {
    expect(vrmInfo({ name: 'Alicia', authors: ['A', ' ', 'B'], licenseUrl: 'https://l' })).toEqual({ title: 'Alicia', authors: 'A, B', licence: 'https://l' })
    expect(vrmInfo({ title: 'Old', author: 'C', licenseName: 'CC_BY' })).toEqual({ title: 'Old', authors: 'C', licence: 'CC_BY' })
    expect(vrmInfo(null)).toEqual({ title: '', authors: '', licence: '' })
    const info = { title: 'Alicia', authors: 'A', licence: 'CC_BY' }
    expect(licenceLine('vrm', info, { ok: true })).toBe('Alicia by A. Licence: CC_BY. May be shared.')
    expect(licenceLine('vrm', info, { ok: false, reason: 'redistribution prohibited.' })).toBe('Alicia by A. Licence: CC_BY. Not for sharing: redistribution prohibited.')
    expect(licenceLine('vrm', { title: '', authors: '', licence: '' }, { ok: false, needsConfirm: true })).toBe('Untitled. Licence: not stated. Check its licence before sharing.')
    expect(licenceLine('glb', null, null)).toBe('No licence in this file: use it as its source allows.')
  })

  it('status and the parts to hide', () => {
    expect(statusLine({ loading: true, error: '' })).toBe('Loading…')
    expect(statusLine({ loading: false, error: 'boom' })).toBe('boom')
    expect(statusLine({ loading: false, error: '' })).toBe('Choose a model file or give a URL')
    expect(statusLine({ loading: false, error: '', format: 'glb', dialect: 'mixamo' })).toBe('GLB · mixamo')
    expect(statusLine({ loading: false, error: '', format: 'fbx', dialect: 'unknown' })).toBe('FBX')
    expect(statusLine({ loading: false, error: '', format: 'vrm', dialect: 'vrm' })).toBe('VRM') // a VRM's rig is just "vrm"
    expect([...namesToHide(' Glasses,HAT\n\n hair ')]).toEqual(['glasses', 'hat', 'hair'])
  })
})

describe('avatar (Avatar)', () => {
  it('loads in the background, then outputs the character, its clips, parts and licence', async () => {
    const [first] = await runFrames(spec, [{ controls: { url: 'https://models.test/chars/alicia%20b.vrm' } }], 'a1')
    expect([first.get('object'), first.get('ready'), first.get('status')]).toEqual([null, false, 'Loading…'])
    const pending = await nextLoad(1)
    expect(pending.url).toBe('https://models.test/chars/alicia%20b.vrm')
    const options = vi.mocked(loadAvatar).mock.calls[0][1]!
    expect(options.name).toBe('alicia b.vrm')
    // The VRM's plugins go on a loader that reads packed buffers.
    const register = vi.spyOn(h.hook, 'register')
    const loader = { setMeshoptDecoder: vi.fn(), setDRACOLoader: vi.fn() }
    options.vrm!.register(loader as never)
    expect(loader.setMeshoptDecoder).toHaveBeenCalledOnce()
    expect(loader.setDRACOLoader).toHaveBeenCalledOnce()
    expect(register).toHaveBeenCalledWith(loader)
    expect(options.vrm!.finish).toBe(h.hook.finish)
    const av = fakeAvatar()
    pending.resolve(av)
    await settle()
    const [out] = await runFrames(spec, [{ controls: { url: 'https://models.test/chars/alicia%20b.vrm' } }], 'a1')
    expect(out.get('object')).toBe(av.root)
    expect(out.get('ready')).toBe(true)
    expect(out.get('status')).toBe('VRM · vroid')
    expect(out.get('licence')).toBe('Alicia by Niconi, Dwango. Licence: https://vrm.dev/licenses/1.0/. May be shared.')
    expect(out.get('clips')).toEqual(['Idle', 'Wave'])
    expect(av.root.animations).toBe(av.animations) // so a Clip Player finds them
    expect(out.get('parts')).toEqual(['Glasses', 'Hat', 'Hair'])
    expect(out.get('warnings')).toBe('spring bones skipped')
    expect(avatarOf(av.root)?.avatar).toBe(av)
    expect(loadAvatar).toHaveBeenCalledTimes(1) // not again every frame
  })

  it('loads a library file through its URL, and says so when the file is gone', async () => {
    await runFrames(spec, [{ controls: { file: 'asset-7' } }], 'a2')
    const pending = await nextLoad(1)
    expect(assetStorageManager.getAssetUrl).toHaveBeenCalledWith('asset-7')
    expect(pending.url).toBe('blob:https://latch.test/1')
    expect(vi.mocked(loadAvatar).mock.calls[0][1]?.name).toBeUndefined()

    h.assetUrl = null
    await runFrames(spec, [{ controls: { file: 'asset-8' } }], 'a2')
    await vi.waitFor(async () => {
      const [out] = await runFrames(spec, [{ controls: { file: 'asset-8' } }], 'a2')
      expect(out.get('status')).toBe("Couldn't load the model: the file isn't in this browser's library")
    })
  })

  it('sets the expression every frame and puts the last one back to 0 when it changes', async () => {
    await runFrames(spec, [{ controls: { url: '/m.vrm' } }], 'a3')
    const av = fakeAvatar()
    ;(await nextLoad(1)).resolve(av)
    await settle()
    await runFrames(spec, [
      { controls: { url: '/m.vrm', expression: 'happy', amount: 0.4 } },
      { controls: { url: '/m.vrm', expression: 'happy', amount: 2 } }, // clamped
    ], 'a3')
    expect(av.values.get('happy')).toBe(1)
    await runFrames(spec, [{ controls: { url: '/m.vrm', expression: 'happy' }, inputs: { expression: 'sad', amount: 0.5 } }], 'a3')
    expect([av.values.get('happy'), av.values.get('sad')]).toEqual([0, 0.5])
    await runFrames(spec, [{ controls: { url: '/m.vrm', expression: 'happy' }, inputs: { expression: '', amount: 0.5 } }], 'a3')
    expect([av.values.get('sad'), av.values.get('happy')]).toEqual([0, 0.5]) // an empty wire leaves the chosen one
    await runFrames(spec, [{ controls: { url: '/m.vrm', expression: 'neutral' } }], 'a3')
    expect(av.values.get('sad')).toBe(0)
    expect(av.expressions.setValue).not.toHaveBeenCalledWith('neutral', expect.anything())
  })

  it('hides the named parts and shows them again as the file had them', async () => {
    await runFrames(spec, [{ controls: { url: '/m.vrm' } }], 'a4')
    const av = fakeAvatar()
    ;(await nextLoad(1)).resolve(av)
    await settle()
    await runFrames(spec, [{ controls: { url: '/m.vrm', hide: 'glasses, p3' } }], 'a4')
    expect(av.parts.map((p) => p.visible)).toEqual([false, false, false])
    await runFrames(spec, [{ controls: { url: '/m.vrm', hide: '' } }], 'a4')
    expect(av.parts.map((p) => p.visible)).toEqual([true, false, true]) // the hat stays as the file had it
  })

  it('throws away a load the node no longer wants, updates live avatars at frame end, and frees them on Stop', async () => {
    await runFrames(spec, [{ controls: { url: '/a.vrm' } }], 'a5')
    const a = await nextLoad(1)
    await runFrames(spec, [{ controls: { url: '/b.vrm' } }], 'a5')
    const b = await nextLoad(2)
    const old = fakeAvatar()
    const cur = fakeAvatar('glb')
    a.resolve(old)
    b.resolve(cur)
    await settle()
    expect(old.dispose).toHaveBeenCalled()
    expect(avatarOf(old.root)).toBeNull()
    const [out] = await runFrames(spec, [{ controls: { url: '/b.vrm' }, deltaTime: 0.02 }], 'a5')
    expect(out.get('object')).toBe(cur.root)
    expect(out.get('licence')).toBe('No licence in this file: use it as its source allows.')
    for (const l of collectedLifecycles()) l.endFrame?.() // the engine's end of frame
    expect(cur.update).toHaveBeenCalledWith(0.02)
    expect(old.update).not.toHaveBeenCalled()

    resetNodeState() // Stop
    expect(cur.dispose).toHaveBeenCalled()
    expect(avatarOf(cur.root)).toBeNull()
    expect(liveAvatarCount()).toBe(0)
  })

  it('a model still loading when the node stops is freed when it arrives', async () => {
    await runFrames(spec, [{ controls: { url: '/slow.vrm' } }], 'a6')
    const p = await nextLoad(1)
    resetNodeState()
    const late = fakeAvatar()
    p.resolve(late)
    await settle()
    expect(late.dispose).toHaveBeenCalled()
    expect(liveAvatarCount()).toBe(0)
  })

  it('a failed load shows why and is not retried every frame', async () => {
    await runFrames(spec, [{ controls: { url: '/bad.glb' } }], 'a7')
    ;(await nextLoad(1)).reject(new Error('avatar: missing required bones: hips.'))
    await settle()
    const [out] = await runFrames(spec, [{ controls: { url: '/bad.glb' } }, { controls: { url: '/bad.glb' } }], 'a7')
    expect(out.get('status')).toBe("Couldn't load the model: avatar: missing required bones: hips.")
    expect(out.get('_error')).toBe(out.get('status'))
    expect(out.get('ready')).toBe(false)
    expect(loadAvatar).toHaveBeenCalledTimes(1)
  })

  it('with nothing chosen it asks for a file', async () => {
    const [out] = await runFrames(spec, [{ controls: {} }], 'a8')
    expect([out.get('object'), out.get('status')]).toEqual([null, 'Choose a model file or give a URL'])
    expect(loadAvatar).not.toHaveBeenCalled()
  })
})
