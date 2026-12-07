/**
 * WebXR (5.12) on a fake `navigator.xr`, session, frames and renderer: entering and leaving from
 * Render 3D's buttons, the session's own draw loop, and XR Input reading controllers and hands.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('@/services/visual/ThreeRenderer', async () => {
  const THREE = await import('three')
  const canvas = { width: 64, height: 64 }
  return {
    THREE,
    getThreeRenderer: () => ({
      render: () => {
        h.calls.push('target')
        return { texture: 'tex', depthTexture: 'depth' }
      },
      renderToCanvas: () => h.calls.push('canvas'),
      getCanvas: () => canvas,
      getRenderer: () => ({}),
    }),
  }
})

import * as THREE from 'three'
import spec from './node'
import inputSpec from '../../inputs/xr-input/node'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'
import { __setXREnvForTest, HAND_JOINTS, xrPresenting, type XREnv } from '@/services/visual/xrSession'

const flush = () => new Promise((r) => setTimeout(r, 0))

/** A pose matrix at (x, y, z), turned `yawDeg` about Y. */
function pose(x: number, y: number, z: number, yawDeg = 0) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (yawDeg * Math.PI) / 180, 0)),
    new THREE.Vector3(1, 1, 1),
  )
  return { transform: { matrix: new Float32Array(m.elements) } }
}

class FakeSession extends EventTarget {
  inputSources: unknown[] = []
  enabledFeatures = ['local-floor', 'hand-tracking']
  ended = 0
  async end() {
    this.ended++
    this.dispatchEvent(new Event('end'))
  }
}

let session: FakeSession
let resolveRequest: ((s: FakeSession) => void) | null
let rejectRequest: ((e: Error) => void) | null
let requests: { mode: string; init: unknown; sync: boolean }[]
let inClick = false
let loop: ((t: number, f?: unknown) => void) | null
let draws: { scene: THREE.Scene; xr: boolean; background: unknown; target: unknown; camera: THREE.Camera }[]
let drives: number
let target: unknown
let gl: {
  xr: Record<string, unknown> & { enabled: boolean }
  getRenderTarget(): unknown
  setRenderTarget(t: unknown): void
  render(s: THREE.Scene, c: THREE.Camera): void
}
let support: { vr: boolean; ar: boolean }
const ref = {}
/** Whether the fake page has `navigator.xr` right now. */
let xrHere = true

function install(xr = true) {
  xrHere = xr
  session = new FakeSession()
  requests = []
  loop = null
  draws = []
  drives = 0
  target = 'headset'
  resolveRequest = null
  rejectRequest = null
  gl = {
    xr: {
      enabled: false,
      setReferenceSpaceType: vi.fn(),
      setSession: vi.fn(async () => {}),
      setAnimationLoop: (cb: typeof loop) => (loop = cb),
      getReferenceSpace: () => ref,
    },
    getRenderTarget: () => target,
    setRenderTarget: (t) => (target = t),
    render: (scene, camera) => draws.push({ scene, xr: gl.xr.enabled, background: scene.background, target, camera }),
  }
  const env: XREnv = {
    xr: () =>
      xrHere
        ? ({
            isSessionSupported: async (m: string) => (m === 'immersive-vr' ? support.vr : support.ar),
            requestSession: (mode: string, init: unknown) => {
              requests.push({ mode, init, sync: inClick })
              return new Promise((res, rej) => {
                resolveRequest = res as (s: FakeSession) => void
                rejectRequest = rej
              })
            },
          } as unknown as XRSystem)
        : undefined,
    renderer: () => gl as unknown as THREE.WebGLRenderer,
    drive: () => {
      drives++
      target = 'something else' // an engine frame binds its own targets
    },
  }
  __setXREnvForTest(env)
}

/** Press a button the way NodeView does: synchronously inside the click. */
function press(action: 'enterVR' | 'enterAR', nodeId = 'r') {
  inClick = true
  try {
    return Promise.resolve(spec.actions![action](nodeId))
  } finally {
    inClick = false
  }
}

const scene = new THREE.Scene()
scene.background = new THREE.Color('red')
const camera = new THREE.PerspectiveCamera()
const frame = (nodeId = 'r') => runNode(spec, { nodeId, inputs: { scene, camera } })

beforeEach(() => {
  resetNodeState()
  h.calls = []
  support = { vr: true, ar: false }
  camera.position.set(0, 0, 0)
  camera.rotation.set(0, 0, 0)
  install()
})
afterEach(() => __setXREnvForTest(null))

describe('Render 3D in VR and AR', () => {
  it('says whether VR or AR is here', async () => {
    let o = await frame()
    expect(o.get('xr')).toBe('Looking for VR and AR…')
    await flush()
    o = await frame()
    expect(o.get('xr')).toBe('VR ready')
  })

  it('finds WebXR added after the page loaded (a polyfill, an emulator)', async () => {
    install(false)
    expect((await frame()).get('xr')).toMatch(/^No VR or AR here/)
    xrHere = true // installed after the page loaded
    await frame()
    await flush()
    expect((await frame()).get('xr')).toBe('VR ready')
  })

  it('asks for the session inside the click, before anything is awaited, and only after Play', async () => {
    expect(await press('enterVR')).toBe('Press Play first, then Enter VR')
    expect(requests).toEqual([])
    await frame()
    void press('enterVR')
    expect(requests).toEqual([{ mode: 'immersive-vr', init: { optionalFeatures: ['local-floor', 'hand-tracking'] }, sync: true }])
  })

  it('presents: the session draws the scene from its own loop, and Render 3D holds its texture', async () => {
    await frame()
    expect(h.calls).toEqual(['canvas'])
    const entered = press('enterVR')
    resolveRequest!(session)
    expect(await entered).toBe('In VR')
    expect(gl.xr.setReferenceSpaceType).toHaveBeenCalledWith('local-floor')
    expect(gl.xr.setSession).toHaveBeenCalledWith(session)
    expect(gl.xr.enabled).toBe(false) // on only while the loop draws

    h.calls = []
    const o = await frame()
    expect([h.calls, o.get('xr')]).toEqual([[], 'In VR'])

    loop!(0)
    expect(drives).toBe(1) // the loop runs the engine: the headset stops the page's rAF
    expect(draws).toHaveLength(1)
    expect(draws[0]).toMatchObject({ scene, xr: true, target: 'headset', background: scene.background })
    expect(gl.xr.enabled).toBe(false)
  })

  it('in AR the room shows through: no background while drawing, put back after', async () => {
    support.ar = true
    await frame()
    const entered = press('enterAR')
    expect(requests[0].mode).toBe('immersive-ar')
    resolveRequest!(session)
    expect(await entered).toBe('In AR')
    const bg = scene.background
    loop!(0)
    expect(draws[0].background).toBe(null)
    expect(scene.background).toBe(bg)
  })

  it('pressing again, the headset ending it, Stop and deleting the node all leave', async () => {
    for (const leave of ['press', 'headset', 'stop', 'delete'] as const) {
      resetNodeState()
      install()
      await frame()
      const entered = press('enterVR')
      resolveRequest!(session)
      await entered
      expect(xrPresenting()).toBe(true)
      if (leave === 'press') expect(await press('enterAR')).toBe('Left VR')
      else if (leave === 'headset') await session.end()
      else if (leave === 'stop') resetNodeState()
      else await runNode(spec, { nodeId: 'r', inputs: {} }) // unwired: no scene to show
      await flush()
      expect([leave, xrPresenting(), loop]).toEqual([leave, false, null])
      if (leave !== 'headset') expect(session.ended).toBe(1)
      h.calls = []
      await frame()
      expect(h.calls).toEqual(['canvas']) // drawing again
    }
  })

  it('a session that arrives after Stop is ended, and a refusal says why', async () => {
    await frame()
    const entered = press('enterVR')
    resetNodeState() // Stop while the headset asks
    resolveRequest!(session)
    expect(await entered).toBe('Left VR')
    expect([session.ended, xrPresenting()]).toEqual([1, false])

    install()
    await frame()
    const refused = press('enterVR')
    rejectRequest!(new Error('The user declined'))
    expect(await refused).toBe('Couldn’t enter VR: The user declined')
    expect(xrPresenting()).toBe(false)
    expect((await frame()).get('xr')).toBe('Couldn’t enter VR: The user declined')
  })

  it('stands you below the camera, on the ground, facing its way', async () => {
    camera.position.set(3, 1.6, 5)
    camera.rotation.set(-0.3, Math.PI / 2, 0) // looking down a little, toward -X
    await frame()
    const entered = press('enterVR')
    resolveRequest!(session)
    await entered
    const xrFrame = {
      session,
      getViewerPose: () => pose(0, 1.7, -1), // a step forward, standing
      getPose: () => null,
    }
    loop!(0, xrFrame)
    const o = await runNode(inputSpec, { nodeId: 'in', controls: {} })
    expect(o.get('headX')).toBeCloseTo(2, 5) // forward is -X now
    expect(o.get('headY')).toBeCloseTo(1.7, 5)
    expect(o.get('headZ')).toBeCloseTo(5, 5)
    expect(o.get('headRotY')).toBeCloseTo(90, 3)
  })
})

describe('XR Input', () => {
  async function enter() {
    await frame()
    const entered = press('enterVR')
    resolveRequest!(session)
    await entered
  }

  it('reads a controller: where it is, trigger, squeeze, thumbstick and buttons', async () => {
    await enter()
    const grip = {}
    const button = (value: number, pressed = value > 0.5) => ({ value, pressed })
    session.inputSources = [
      {
        handedness: 'right',
        gripSpace: grip,
        gamepad: { buttons: [button(0.8), button(0.3), button(0), button(0), button(1), button(0)], axes: [0, 0, 0.5, -1] },
      },
    ]
    loop!(0, { session, getViewerPose: () => pose(0, 1.6, 0), getPose: (s: unknown) => (s === grip ? pose(0.2, 1.1, -0.4, 30) : null) })
    const o = await runNode(inputSpec, { nodeId: 'in', controls: { side: 'right' } })
    expect(Object.fromEntries(['x', 'y', 'z', 'trigger', 'select', 'squeeze', 'stickX', 'stickY', 'buttonA', 'buttonB', 'tracked', 'status'].map((k) => [k, o.get(k)]))).toEqual({
      x: expect.closeTo(0.2, 5), y: expect.closeTo(1.1, 5), z: expect.closeTo(-0.4, 5),
      trigger: 0.8, select: true, squeeze: 0.3, stickX: 0.5, stickY: 1, buttonA: true, buttonB: false,
      tracked: true, status: 'Right controller',
    })
    expect(o.get('rotY')).toBeCloseTo(30, 3)
    const left = await runNode(inputSpec, { nodeId: 'in2', controls: { side: 'left' } })
    expect([left.get('tracked'), left.get('status')]).toEqual([false, 'Left hand not seen'])
  })

  it('reads a hand: 21 joints in Hand Tracking’s order, and a pinch that holds until fingers part', async () => {
    await enter()
    let gap = 0.01
    const joints = new Map(HAND_JOINTS.map((n) => [n, { name: n }]))
    session.inputSources = [{ handedness: 'left', hand: { get: (n: XRHandJoint) => joints.get(n) } }]
    const at = (j: { name: string }) => {
      if (j.name === 'thumb-tip') return pose(0, 1, 0)
      if (j.name === 'index-finger-tip') return pose(gap, 1, 0)
      if (j.name === 'wrist') return pose(0, 0.9, 0.1)
      return pose(0.05, 0.95, 0)
    }
    const xrFrame = { session, getViewerPose: () => pose(0, 1.6, 0), getPose: () => null, getJointPose: at }
    const read = async () => {
      loop!(0, xrFrame)
      return runNode(inputSpec, { nodeId: 'in', controls: { side: 'left' } })
    }
    let o = await read()
    const lm = o.get('landmarks') as { x: number; y: number }[]
    expect([lm.length, lm[4].x, lm[8].x, o.get('y'), o.get('status')]).toEqual([21, 0, expect.closeTo(0.01, 5), expect.closeTo(0.9, 5), 'Left hand'])
    expect([o.get('select'), o.get('trigger')]).toEqual([true, 1])
    gap = 0.03 // parting, but not yet apart
    o = await read()
    expect(o.get('select')).toBe(true)
    gap = 0.04
    o = await read()
    expect(o.get('select')).toBe(false)
    expect(o.get('trigger')).toBeCloseTo(0.4 / 0.6, 5)
  })

  it('outside VR and AR reads nothing', async () => {
    const o = await runNode(inputSpec, { nodeId: 'in', controls: {} })
    expect([o.get('tracked'), o.get('x'), o.get('status')]).toEqual([false, 0, 'Not in VR or AR: press Enter VR on a Render 3D'])
  })
})
