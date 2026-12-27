/**
 * The Live2D node with its renderer stood in for (the real one needs WebGL and Cubism Core; the
 * browser check in the 1.14.0 handoff covers it): what it loads, when, what drives the model, and
 * what it lets go of.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import type { Live2DDrive, Live2DInfo } from './runtime'
import type { ModelFiles } from './files'

const h = vi.hoisted(() => {
  const views: FakeView[] = []
  const textures: Array<{ dispose: ReturnType<typeof vi.fn> }> = []
  const state = {
    info: null as Live2DInfo | null,
    hold: false,
    failSize: '',
    made: 0,
    failLoad: '',
  }
  class FakeView {
    canvas = { width: 0, height: 0 }
    ready = false
    info: Live2DInfo = { expressions: [], motions: [], parameters: [], warnings: [] }
    loads: Array<{ files: ModelFiles; finish: () => void }> = []
    frame = vi.fn(
      (_dt: number, _drive: Live2DDrive, _view: { zoom: number; x: number; y: number }) => {}
    )
    play = vi.fn(() => true)
    unload = vi.fn(() => {
      this.ready = false
      this.info = { expressions: [], motions: [], parameters: [], warnings: [] }
    })
    setExpression = vi.fn()
    dispose = vi.fn(() => {
      this.ready = false
    })
    constructor(width: number, height: number) {
      state.made++
      if (`${width}x${height}` === state.failSize) throw new Error("WebGL isn't available here")
      this.canvas = { width, height }
      views.push(this)
    }
    load = vi.fn((files: ModelFiles, isCurrent: () => boolean) => {
      if (state.failLoad && files.name === state.failLoad)
        return Promise.reject(new Error("couldn't read it"))
      return new Promise<void>((resolve) => {
        const finish = () => {
          // As the real one: a model whose load was overtaken isn't kept.
          if (isCurrent()) {
            this.ready = true
            this.info = state.info!
          }
          resolve()
        }
        this.loads.push({ files, finish })
        if (!state.hold) finish()
      })
    })
  }
  return { views, textures, state, FakeView }
})

vi.mock('./core', () => ({ loadCore: async () => 0x05010000 }))
vi.mock('./runtime', () => ({ Live2DView: h.FakeView, startLive2D: async () => 0x05010000 }))
vi.mock('./files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./files')>()),
  filesFromUrl: vi.fn(async (url: string) => ({
    name: url
      .split('/')
      .pop()!
      .replace(/\.model3\.json$/, ''),
    settings: new ArrayBuffer(0),
    read: async () => new ArrayBuffer(0),
  })),
}))
vi.mock('@/services/visual/ThreeShaderRenderer', () => ({
  getThreeShaderRenderer: () => ({
    createTexture: vi.fn(() => {
      const t = { dispose: vi.fn() }
      h.textures.push(t)
      return t
    }),
    updateTexture: vi.fn(),
  }),
}))
const getAssetUrl = vi.hoisted(() => vi.fn(async (_id: string): Promise<string | null> => null))
vi.mock('@/services/assets/AssetStorage', () => ({ assetStorageManager: { getAssetUrl } }))

import spec from '@latch/engine-ts/nodes/characters/live2d'
import { loadLive2D } from './renderer'

const HIYORI = 'https://example.com/Hiyori/Hiyori.model3.json'
const INFO: Live2DInfo = {
  expressions: ['Angry', 'Happy'],
  motions: [
    { name: 'Idle', count: 3 },
    { name: 'TapBody', count: 1 },
  ],
  parameters: ['ParamAngleX', 'ParamCheek'],
  warnings: [],
}
const flush = () => new Promise((r) => setTimeout(r, 0))
let n = 0
let id = 'l2d0'
const frame = (inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: id, inputs, controls: { url: HIYORI, ...controls }, deltaTime: 1 / 60 })
const lastView = () => h.views[h.views.length - 1]
const lastDrive = () => lastView().frame.mock.calls.at(-1)![1]

/** A node with Hiyori loaded. */
async function loaded(controls: Record<string, unknown> = {}) {
  await frame({}, controls)
  await flush()
  return frame({}, controls)
}

beforeEach(() => {
  resetNodeState()
  h.views.length = 0
  h.textures.length = 0
  h.state.info = INFO
  h.state.hold = false
  h.state.failSize = ''
  h.state.made = 0
  h.state.failLoad = ''
  id = `l2d${++n}`
})

describe('Live2D', () => {
  it('waits for its renderer, then loads the model and says what it has', async () => {
    // The first frame starts Core and the Framework loading.
    expect((await frame()).get('status')).toBe('Loading Live2D…')
    await loadLive2D()

    h.state.hold = true
    const loading = await frame()
    expect(loading.get('status')).toBe('Loading…')
    expect(loading.get('ready')).toBe(false)
    expect(h.views).toHaveLength(1)
    expect(lastView().canvas).toEqual({ width: 1280, height: 720 })
    await flush()
    expect(lastView().load).toHaveBeenCalledTimes(1)

    lastView().loads[0].finish()
    await flush()
    const out = await frame()
    expect(out.get('ready')).toBe(true)
    expect(out.get('texture')).toBe(h.textures[0])
    expect(out.get('expressions')).toEqual(['Angry', 'Happy'])
    expect(out.get('motions')).toEqual(['Idle 1', 'Idle 2', 'Idle 3', 'TapBody'])
    expect(out.get('parameters')).toEqual(['ParamAngleX', 'ParamCheek'])
    expect(out.get('status')).toBe('Hiyori: 4 motions, 2 expressions')
    expect(lastView().load).toHaveBeenCalledTimes(1) // not again for the same source
  })

  it('turns with a tracked head, eased, and lets go at once when the face is lost', async () => {
    await loaded()
    await frame({ headRotation: { yaw: 20, pitch: 0, roll: 0 } }, { mirror: false, smoothing: 0.9 })
    expect(new Map(lastDrive().values).get('ParamAngleX')).toBe(20) // the first value is taken as it is
    await frame({ headRotation: { yaw: 0, pitch: 0, roll: 0 } }, { mirror: false, smoothing: 0.9 })
    const eased = new Map(lastDrive().values).get('ParamAngleX')!
    expect(eased).toBeGreaterThan(0)
    expect(eased).toBeLessThan(20)
    await frame({}, { mirror: false, smoothing: 0.9 })
    expect(new Map(lastDrive().values).has('ParamAngleX')).toBe(false)
    // Found again: from where the head is now, not where it was when lost.
    await frame(
      { headRotation: { yaw: -10, pitch: 0, roll: 0 } },
      { mirror: false, smoothing: 0.9 }
    )
    expect(new Map(lastDrive().values).get('ParamAngleX')).toBe(-10)
  })

  it("moves the arms of a model it knows from Pose's landmarks, and no others", async () => {
    // Pose's 33 landmarks with the person's left arm straight out (to the image's right).
    const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
    Object.assign(pose, { 11: { x: 0.6, y: 0.4 }, 13: { x: 0.75, y: 0.4 }, 15: { x: 0.9, y: 0.4 } })
    await loaded()
    await frame({ pose }, { smoothing: 0 })
    expect(lastDrive().values.some(([k]) => k.startsWith('ParamArm'))).toBe(false)

    id = `l2d${++n}`
    h.state.info = {
      ...INFO,
      parameters: ['ParamArmAL01', 'ParamArmAL02', 'ParamArmAR01', 'ParamArmAR02'],
    }
    await loaded()
    await frame({ pose }, { smoothing: 0 })
    expect(new Map(lastDrive().values).get('ParamArmAR01')).toBeCloseTo(30) // mirrored: his right
  })

  it('switches an arm drawing at once while it eases the joints', async () => {
    h.state.info = {
      ...INFO,
      parameters: ['ParamArmAL01', 'ParamArmAL02', 'ParamArmAR01', 'ParamArmAR02'],
    }
    const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
    Object.assign(pose, { 11: { x: 0.6, y: 0.4 }, 13: { x: 0.6, y: 0.55 }, 15: { x: 0.6, y: 0.7 } })
    await loaded()
    await frame({ pose }, { smoothing: 0.9 })
    // the hand goes up: his right shows its raised drawing now, not once its old one has eased away
    // (Cubism's pose shows the first of a group above 0, and fades between them itself)
    Object.assign(pose, { 13: { x: 0.75, y: 0.4 }, 15: { x: 0.75, y: 0.25 } })
    await frame({ pose }, { smoothing: 0.9 })
    const raised = new Map(lastDrive().values)
    expect([raised.get('PartArmAR'), raised.get('PartArmBR')]).toEqual([0, 1])
    // lowered to just over the shoulder, it stays raised (it wouldn't be raised there from below)
    Object.assign(pose, { 15: { x: 0.75, y: 0.37 } })
    await frame({ pose }, { smoothing: 0.9 })
    expect(new Map(lastDrive().values).get('PartArmBR')).toBe(1)
    // down again, out to the side: set A shows at once, its shoulder eased from where it is
    Object.assign(pose, { 13: { x: 0.75, y: 0.4 }, 15: { x: 0.9, y: 0.4 } })
    await frame({ pose }, { smoothing: 0.9 })
    await frame({ pose }, { smoothing: 0.9 })
    const down = new Map(lastDrive().values)
    expect([down.get('PartArmAR'), down.get('PartArmBR')]).toEqual([1, 0])
    expect(down.get('ParamArmAR01')).toBeLessThan(30)
  })

  it('stops blinking by itself while the eyes are tracked, and takes Params after the face', async () => {
    await loaded()
    await frame(
      { blendshapes: { eyeBlinkLeft: 0.2 }, params: { ParamCheek: 1, ParamEyeLOpen: 0.5 } },
      { smoothing: 0 }
    )
    const d = lastDrive()
    expect(d.blink).toBe(false)
    const ids = d.values.map(([k]) => k)
    expect(ids.indexOf('ParamCheek')).toBeGreaterThan(ids.indexOf('ParamMouthOpenY'))
    expect(ids.lastIndexOf('ParamEyeLOpen')).toBe(ids.length - 1) // Params wins over the face
    await frame({ mouth: 3, lookX: -2, lookY: 0.5 }, { blink: true, breath: false, idle: false })
    expect(lastDrive()).toMatchObject({
      blink: true,
      breath: false,
      idle: false,
      mouth: 1,
      look: [-1, 0.5],
    })
  })

  it('sets an expression by name, once, clears it below 0.1 or on "neutral", and says when there is none', async () => {
    await loaded()
    const v = lastView()
    await frame({ expression: 'happy' })
    await frame({ expression: 'happy' })
    expect(v.setExpression.mock.calls).toEqual([['Happy']])
    await frame({ expression: 'happy', amount: 0.05 })
    expect(v.setExpression.mock.calls.at(-1)).toEqual([null])
    await frame({ expression: 'Angry' })
    await frame({ expression: 'neutral' })
    expect(v.setExpression.mock.calls.slice(-2)).toEqual([['Angry'], [null]])
    const out = await frame({ expression: 'Surprised' })
    expect(out.get('status')).toBe(
      'Hiyori: 4 motions, 2 expressions; no expression called "Surprised"'
    )
    expect(v.setExpression).toHaveBeenCalledTimes(4)
  })

  it("plays a motion on Play, and says until the next Play when there's no such motion", async () => {
    await loaded()
    const v = lastView()
    await frame({ motion: 'idle 2', play: 1 })
    expect(v.play.mock.calls).toEqual([['Idle', 1]])
    await frame({ motion: 'Wave', play: 0 })
    await frame({ motion: 'Wave', play: 1 })
    expect(v.play).toHaveBeenCalledTimes(1)
    expect((await frame({ motion: 'Wave', play: 0 })).get('status')).toMatch(
      /; no motion called "Wave"$/
    )
    expect((await frame({ motion: 'Wave', play: 0 })).get('status')).toMatch(
      /no motion called "Wave"/
    )
    await frame({ motion: 'tap', play: 1 })
    expect(v.play.mock.calls.at(-1)).toEqual(['TapBody', null])
    expect((await frame({ motion: 'tap', play: 0 })).get('status')).toBe(
      'Hiyori: 4 motions, 2 expressions'
    )
    // Another model starts without the last one's note.
    const mao = { url: 'https://example.com/Mao/Mao.model3.json' }
    await frame({ motion: 'Wave', play: 1 })
    await frame({ motion: 'Wave', play: 0 }, mao)
    await flush()
    expect((await frame({ motion: 'Wave', play: 0 }, mao)).get('status')).toBe(
      'Mao: 4 motions, 2 expressions'
    )
  })

  it('makes a new canvas when its size changes, loads into it, and lets go of everything when deleted', async () => {
    await loaded()
    const first = lastView()
    const firstTexture = h.textures[0]
    await loaded({ width: 512 })
    expect(first.dispose).toHaveBeenCalledTimes(1)
    expect(firstTexture.dispose).toHaveBeenCalledTimes(1)
    expect(lastView()).not.toBe(first)
    expect(lastView().canvas).toEqual({ width: 512, height: 720 })
    expect(lastView().load).toHaveBeenCalledTimes(1)

    const second = lastView()
    resetNodeState()
    expect(second.dispose).toHaveBeenCalledTimes(1)
    expect(h.textures[1].dispose).toHaveBeenCalledTimes(1)
  })

  it('lets go of the model when the source is cleared', async () => {
    await loaded()
    const v = lastView()
    const out = await frame({}, { url: '' })
    expect(v.dispose).toHaveBeenCalledTimes(1)
    expect(out.get('ready')).toBe(false)
    expect(out.get('status')).toBe('')
  })

  it('throws away a load that a newer source overtook', async () => {
    h.state.hold = true
    await frame()
    await flush()
    await frame({}, { url: 'https://example.com/Mao/Mao.model3.json' })
    await flush()
    const v = lastView()
    expect(v.loads).toHaveLength(2)
    v.loads[1].finish() // Mao first
    await flush()
    v.loads[0].finish() // then the overtaken Hiyori
    await flush()
    const out = await frame({}, { url: 'https://example.com/Mao/Mao.model3.json' })
    expect(out.get('status')).toBe('Mao: 4 motions, 2 expressions')
  })

  it('opens a .zip URL as a zip, and asks for a zip from the library', async () => {
    const zip = zipSync({
      'Natori/Natori.model3.json': strToU8('{}'),
      'Natori/Natori.moc3': strToU8('moc'),
    })
    const fetchMock = vi.fn(async (u: string) =>
      u.endsWith('.zip') ? new Response(zip) : new Response('{"Version":3}')
    )
    vi.stubGlobal('fetch', fetchMock)
    try {
      const out = await loaded({ url: 'https://example.com/natori.zip' })
      expect(out.get('status')).toBe('Natori: 4 motions, 2 expressions')
      expect(new TextDecoder().decode(await lastView().loads[0].files.read('Natori.moc3'))).toBe(
        'moc'
      )

      getAssetUrl.mockResolvedValueOnce('blob:library-file')
      id = `l2d${++n}`
      const fromLibrary = await loaded({ url: '', file: 'asset-1' })
      expect(getAssetUrl).toHaveBeenCalledWith('asset-1')
      expect(fromLibrary.get('status')).toMatch(
        /^Couldn't load it: a model from the library has to be a \.zip/
      )
      expect(fromLibrary.get('_error')).toBe(fromLibrary.get('status'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("says why it couldn't make its canvas, and tries again only at another size", async () => {
    h.state.failSize = '1280x720'
    const out = await frame()
    await frame()
    expect(out.get('status')).toBe("Couldn't load it: WebGL isn't available here")
    expect(h.state.made).toBe(1)
    await loaded({ width: 800 })
    expect(h.views).toHaveLength(1)
    expect(lastView().canvas.width).toBe(800)
  })

  it("doesn't go on showing the last model when the next one fails to load", async () => {
    await loaded()
    h.state.failLoad = 'Broken'
    const broken = { url: 'https://example.com/Broken/Broken.model3.json' }
    await frame({}, broken)
    await flush()
    const out = await frame({}, broken)
    expect(lastView().unload).toHaveBeenCalledTimes(1)
    expect(out.get('ready')).toBe(false)
    expect(out.get('texture')).toBe(null)
    expect(out.get('expressions')).toEqual([])
    expect(out.get('status')).toBe("Couldn't load it: couldn't read it")
  })

  it("says when a motion's file didn't load", async () => {
    await loaded()
    lastView().play.mockReturnValueOnce(false)
    await frame({ motion: 'TapBody', play: 1 })
    expect((await frame({ motion: 'TapBody', play: 0 })).get('status')).toMatch(
      /couldn't play "TapBody" \(its file didn't load\)$/
    )
  })
})
