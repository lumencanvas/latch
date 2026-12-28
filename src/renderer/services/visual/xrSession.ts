/**
 * WebXR (roadmap 5.12, `docs/agents/plans/WEBXR_5.12_2026-12-06.md`): one immersive session for
 * the page, entered from a Render 3D node's Enter VR / Enter AR button.
 *
 * A headset takes drawing only inside its session's frame callback, synchronously, and the engine's
 * frames are async, so the session draws from its own loop: each XR frame reads the controllers and
 * hands, posts an engine frame to run after it (a headset stops the page's requestAnimationFrame
 * while it presents, and the page isn't hidden, so nothing else would), then draws the presenting
 * node's scene as it is now, at the headset's rate with fresh head tracking. A slow graph slows how things move, never the
 * head tracking.
 *
 * three swaps its XR camera into every render while `renderer.xr.enabled`, and refuses to resize
 * while presenting, so XR is enabled only around this loop's draw, and Render 3D holds its texture
 * while a session runs (`xrPresenting`).
 */
import * as THREE from 'three'
import { getThreeRenderer } from './ThreeRenderer'
import { setXREntry } from './xrEntry'

export type XRMode = 'vr' | 'ar'

/** One controller or hand, in the scene's space (metres, Y up), as XR Input reports it. */
export interface XRHandInput {
  tracked: boolean
  /** A hand (hand tracking) rather than a controller. */
  hand: boolean
  x: number
  y: number
  z: number
  /** Degrees, XYZ order, as Transform 3D takes them. */
  rotX: number
  rotY: number
  rotZ: number
  /** 0–1: the trigger, or for a hand how close thumb and index are. */
  trigger: number
  /** The trigger pulled, or thumb and index pinched. */
  select: boolean
  squeeze: number
  stickX: number
  stickY: number
  buttonA: boolean
  buttonB: boolean
  /** A hand's 21 joints in MediaPipe Hand Tracking's order ({x, y, z} in metres); empty for a controller. */
  landmarks: { x: number; y: number; z: number }[]
}

export interface XRInputState {
  /** The session's mode, or null when none runs. */
  mode: XRMode | null
  head: { tracked: boolean; x: number; y: number; z: number; rotX: number; rotY: number; rotZ: number }
  left: XRHandInput
  right: XRHandInput
}

/** What the session needs from the page; tests replace it. */
export interface XREnv {
  xr(): XRSystem | undefined
  renderer(): THREE.WebGLRenderer
  /** Run an engine frame now (the XR loop stands in for the page's). */
  drive(now: number): void
}

let engineDrive: ((now: number) => void) | null = null
function loadEngineDrive(): void {
  if (engineDrive) return
  // Node files load before the engine, so it comes in lazily, as in engineAwake.ts.
  void import('@/services/engine')
    .then((m) => {
      const e = m.getExecutionEngine()
      engineDrive = (now) => void e.drive(now)
    })
    .catch(() => {})
}

const browserEnv: XREnv = {
  xr: () => (typeof navigator !== 'undefined' ? navigator.xr : undefined),
  renderer: () => getThreeRenderer().getRenderer(),
  drive: (now) => engineDrive?.(now),
}
let env: XREnv = browserEnv

interface View {
  scene: THREE.Scene
  camera: THREE.Camera
}
/** Each Render 3D node's scene and camera this frame: what a session would show. */
const views = new Map<string, View>()
/** A message for a node after its button was pressed ("Couldn't enter VR: …"), until the next press. */
const messages = new Map<string, string>()

let session: XRSession | null = null
/** The canvas's pixel ratio and size as the session began, to put back if three can't. */
let saved: { ratio: number; size: THREE.Vector2 } | null = null
/** An engine frame is posted to run after the XR frame. */
let drivePosted = false
/** The node presenting, from the press until the session ends. */
let current: { nodeId: string; mode: XRMode } | null = null

const support: Partial<Record<XRMode, boolean>> = {}
let supportAsked = false

/** Where the player stands in the scene: below the camera when the session began, facing its way. */
const rig = new THREE.Group()
const eye = new THREE.PerspectiveCamera()
rig.add(eye)

const LABEL: Record<XRMode, string> = { vr: 'VR', ar: 'AR' }

// ── views ─────────────────────────────────────────────────────────────────────────────────────

/** Render 3D, every frame it has a scene and a camera. */
export function setXRView(nodeId: string, scene: THREE.Scene, camera: THREE.Camera): void {
  const v = views.get(nodeId)
  if (v) {
    v.scene = scene
    v.camera = camera
  } else views.set(nodeId, { scene, camera })
}

/** Render 3D lost its scene or camera, was deleted or stopped: a session it presents ends. */
export function dropXRView(nodeId: string): void {
  views.delete(nodeId)
  messages.delete(nodeId)
  if (current?.nodeId === nodeId) exitXR()
}

/** A session is running (or starting): Render 3D nodes hold their textures. */
export function xrPresenting(): boolean {
  return current !== null
}

// ── status ────────────────────────────────────────────────────────────────────────────────────

function askSupport(): void {
  if (supportAsked) return
  supportAsked = true
  const xr = env.xr()
  if (!xr) return
  for (const mode of ['vr', 'ar'] as const)
    xr.isSessionSupported(mode === 'vr' ? 'immersive-vr' : 'immersive-ar').then(
      (ok) => (support[mode] = ok),
      () => (support[mode] = false),
    )
}

/** What Render 3D's XR output says for `nodeId`. */
export function xrStatus(nodeId: string): string {
  if (current?.nodeId === nodeId) return session ? `In ${LABEL[current.mode]}` : `Starting ${LABEL[current.mode]}…`
  const said = messages.get(nodeId)
  if (said) return said
  if (current) return `Another Render 3D is in ${LABEL[current.mode]}`
  if (!env.xr()) return 'No VR or AR here: open LATCH in a headset’s browser'
  askSupport()
  if (support.vr === undefined || support.ar === undefined) return 'Looking for VR and AR…'
  if (support.vr && support.ar) return 'VR and AR ready'
  if (support.vr) return 'VR ready'
  if (support.ar) return 'AR ready'
  return 'No VR or AR here: open LATCH in a headset’s browser'
}

// ── entering and leaving ──────────────────────────────────────────────────────────────────────

/**
 * Enter VR or AR from `nodeId`'s button, or leave if a session is running. Call it straight from
 * the click: the browser allows a session only inside the click's user activation, so the request
 * is made before anything is awaited. Resolves to what the button shows.
 */
export function enterXR(nodeId: string, mode: XRMode): string | Promise<string> {
  messages.delete(nodeId)
  if (current) {
    const leaving = `Left ${LABEL[current.mode]}`
    exitXR()
    return leaving
  }
  // Before Play the node has no view and its status isn't shown: the button says why, nothing is kept.
  const xr = env.xr()
  if (!xr) return 'No VR or AR here: open LATCH in a headset’s browser'
  const view = views.get(nodeId)
  if (!view) return `Press Play first, then Enter ${LABEL[mode]}`
  if (env === browserEnv) loadEngineDrive()
  current = { nodeId, mode }
  let request: Promise<XRSession>
  try {
    request = xr.requestSession(mode === 'vr' ? 'immersive-vr' : 'immersive-ar', { optionalFeatures: ['local-floor', 'hand-tracking'] })
  } catch (err) {
    current = null
    return say(nodeId, `Couldn’t enter ${LABEL[mode]}: ${reason(err)}`)
  }
  return request.then(
    (s) => begin(s, nodeId, mode),
    (err: unknown) => {
      if (current?.nodeId === nodeId && !session) current = null
      return say(nodeId, `Couldn’t enter ${LABEL[mode]}: ${reason(err)}`)
    },
  )
}

setXREntry(enterXR)

/** Leave the session, if one runs. */
export function exitXR(): void {
  const s = session
  if (s) void s.end().catch(() => ended(s))
  else current = null // still starting: begin() ends it when it arrives
}

async function begin(s: XRSession, nodeId: string, mode: XRMode): Promise<string> {
  // Left (or Stopped, or the node lost its view) while the headset was asking.
  const view = views.get(nodeId)
  if (current?.nodeId !== nodeId || !view) {
    void s.end().catch(() => {})
    return `Left ${LABEL[mode]}`
  }
  session = s
  s.addEventListener('end', () => ended(s))
  const r = env.renderer()
  saved = { ratio: r.getPixelRatio(), size: r.getSize(new THREE.Vector2()) }
  try {
    const floor = !s.enabledFeatures || s.enabledFeatures.includes('local-floor')
    placeRig(view.camera, floor)
    r.xr.setReferenceSpaceType(floor ? 'local-floor' : 'local')
    r.xr.enabled = false
    await r.xr.setSession(s)
    r.xr.setAnimationLoop(draw)
  } catch (err) {
    void s.end().catch(() => ended(s))
    return say(nodeId, `Couldn’t enter ${LABEL[mode]}: ${reason(err)}`)
  }
  return `In ${LABEL[mode]}`
}

function ended(s: XRSession): void {
  if (session !== s) return
  session = null
  current = null
  const r = env.renderer()
  r.xr.setAnimationLoop(null)
  r.xr.enabled = false
  resetInput()
  // three's own end handler runs after this one. It restarts the renderer's animation loop, empty
  // for good (LATCH draws from the engine), and when the session ended before three had saved the
  // canvas's size (while making the context XR-compatible) it sets the pixel ratio to null and the
  // size to 0 × 0, which leaves every later 3D render blank. Tidy both once it has run.
  const before = saved
  saved = null
  setTimeout(() => {
    if (session) return
    r.setAnimationLoop(null)
    if (before && !(r.getPixelRatio() > 0)) {
      r.setPixelRatio(before.ratio)
      r.setSize(before.size.x, before.size.y, false)
    }
  }, 0)
}

function say(nodeId: string, message: string): string {
  messages.set(nodeId, message)
  return message
}

function reason(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  return m || 'the browser said no'
}

// ── the loop ──────────────────────────────────────────────────────────────────────────────────

const _p = new THREE.Vector3()
const _d = new THREE.Vector3()

/**
 * Stand the player below `camera`, on Y 0, facing its way (turned about Y only). Once, as the
 * session begins: a camera that moves (orbits, rides) would carry the player with it, which makes
 * people sick.
 */
function placeRig(camera: THREE.Camera, floor: boolean): void {
  camera.updateMatrixWorld()
  camera.getWorldPosition(_p)
  camera.getWorldDirection(_d)
  // `local-floor` starts at the floor below the head; plain `local` starts at the head itself.
  rig.position.set(_p.x, floor ? 0 : _p.y, _p.z)
  rig.rotation.set(0, Math.atan2(-_d.x, -_d.z), 0)
  rig.updateMatrixWorld(true)
  if (camera instanceof THREE.PerspectiveCamera) {
    eye.near = camera.near
    eye.far = camera.far
  }
}

function draw(_time: number, frame?: XRFrame): void {
  const r = env.renderer()
  // three has bound the headset's framebuffer; an engine frame may bind others.
  const target = r.getRenderTarget()
  if (frame) readInput(frame, r)
  // The engine frame runs as a task of its own after this one, so a slow graph never holds up the
  // headset's frame (the draw below shows the scene as the last engine frame left it).
  if (!drivePosted) {
    drivePosted = true
    setTimeout(() => {
      drivePosted = false
      if (session) env.drive(performance.now())
    }, 0)
  }
  const v = current && views.get(current.nodeId)
  if (!v || !current) return
  const background = v.scene.background
  if (current.mode === 'ar') v.scene.background = null // the room shows through
  r.setRenderTarget(target)
  r.xr.enabled = true
  try {
    r.render(v.scene, eye)
  } finally {
    r.xr.enabled = false
    v.scene.background = background
  }
}

// ── input ─────────────────────────────────────────────────────────────────────────────────────

/** WebXR's joints for MediaPipe's 21 hand landmarks, in its order (the metacarpals at the wrist end are left out). */
const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'] as const
export const HAND_JOINTS: readonly XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  ...FINGERS.flatMap(
    (f) => [`${f}-phalanx-proximal`, `${f}-phalanx-intermediate`, `${f}-phalanx-distal`, `${f}-tip`] as XRHandJoint[],
  ),
]
/** Thumb and index tips closer than this pinch; further than PINCH_OFF let go (metres). */
const PINCH_ON = 0.02
const PINCH_OFF = 0.035
/** Trigger: 0 at this distance or more, 1 at PINCH_ON. */
const PINCH_FAR = 0.08

function emptyHand(): XRHandInput {
  return {
    tracked: false, hand: false, x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0,
    trigger: 0, select: false, squeeze: 0, stickX: 0, stickY: 0, buttonA: false, buttonB: false, landmarks: [],
  }
}

const input: XRInputState = {
  mode: null,
  head: { tracked: false, x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 },
  left: emptyHand(),
  right: emptyHand(),
}

function resetInput(): void {
  input.mode = null
  input.head = { tracked: false, x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 }
  input.left = emptyHand()
  input.right = emptyHand()
}

/** The latest XR frame's head, controllers and hands, for XR Input. */
export function latestXRInput(): XRInputState {
  return input
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _e = new THREE.Euler()
const DEG = 180 / Math.PI

/** A pose in the reference space → the scene (through the rig): position, and rotation in degrees. */
function place(matrix: Float32Array, out: { x: number; y: number; z: number; rotX: number; rotY: number; rotZ: number }): void {
  _m.fromArray(matrix).premultiply(rig.matrixWorld).decompose(_p, _q, _s)
  _e.setFromQuaternion(_q, 'XYZ')
  out.x = _p.x
  out.y = _p.y
  out.z = _p.z
  out.rotX = _e.x * DEG
  out.rotY = _e.y * DEG
  out.rotZ = _e.z * DEG
}

function readInput(frame: XRFrame, r: THREE.WebGLRenderer): void {
  const ref = r.xr.getReferenceSpace()
  if (!ref) return
  input.mode = current?.mode ?? null
  const viewer = frame.getViewerPose(ref)
  input.head.tracked = !!viewer
  if (viewer) place(viewer.transform.matrix, input.head)

  const seen = { left: false, right: false }
  const pinching: Partial<Record<'left' | 'right', XRInputSource>> = {}
  for (const src of frame.session.inputSources) {
    const side = src.handedness === 'left' || src.handedness === 'right' ? src.handedness : null
    if (!side) continue
    // Vision Pro adds a transient pointer for a hand while it pinches (look and pinch), beside the
    // hand itself when hand tracking is granted. It is the pinch, not a controller.
    if (src.targetRayMode === 'transient-pointer') {
      pinching[side] = src
      continue
    }
    seen[side] = true
    const h = input[side]
    if (src.hand && frame.getJointPose) readHand(frame, src.hand, ref, h)
    else readController(frame, src, ref, h)
  }
  for (const side of ['left', 'right'] as const) {
    const pinch = pinching[side]
    if (pinch) {
      const h = input[side]
      if (!seen[side]) {
        // No hand tracking: where the pinching hand is, and the pinch.
        readController(frame, pinch, ref, h)
        h.trigger = 1
      }
      h.select = true
    } else if (!seen[side]) input[side] = emptyHand()
  }
}

function readController(frame: XRFrame, src: XRInputSource, ref: XRReferenceSpace, h: XRHandInput): void {
  h.hand = false
  h.landmarks = []
  const pose = frame.getPose(src.gripSpace ?? src.targetRaySpace, ref)
  h.tracked = !!pose
  if (pose) place(pose.transform.matrix, h)
  const pad = src.gamepad
  const b = pad?.buttons ?? []
  const a = pad?.axes ?? []
  h.trigger = b[0]?.value ?? 0
  h.select = b[0]?.pressed ?? false
  h.squeeze = b[1]?.value ?? 0
  // xr-standard: the thumbstick is axes 2 and 3 (0 and 1 are a touchpad); some controllers have only it.
  const [sx, sy] = a.length >= 4 ? [a[2], a[3]] : [a[0] ?? 0, a[1] ?? 0]
  h.stickX = sx
  h.stickY = -sy // up is +1, as on a joystick node
  h.buttonA = b[4]?.pressed ?? false
  h.buttonB = b[5]?.pressed ?? false
}

function readHand(frame: XRFrame, hand: XRHand, ref: XRReferenceSpace, h: XRHandInput): void {
  h.hand = true
  h.squeeze = 0
  h.stickX = 0
  h.stickY = 0
  h.buttonA = false
  h.buttonB = false
  const points: { x: number; y: number; z: number }[] = []
  for (const name of HAND_JOINTS) {
    const joint = hand.get(name)
    const pose = joint && frame.getJointPose!(joint, ref)
    if (!pose) {
      h.tracked = false
      h.landmarks = []
      h.trigger = 0
      h.select = false
      return
    }
    _m.fromArray(pose.transform.matrix).premultiply(rig.matrixWorld)
    _p.setFromMatrixPosition(_m)
    points.push({ x: _p.x, y: _p.y, z: _p.z })
    if (name === 'wrist') place(pose.transform.matrix, h)
  }
  h.tracked = true
  h.landmarks = points
  const d = Math.hypot(points[4].x - points[8].x, points[4].y - points[8].y, points[4].z - points[8].z)
  h.trigger = Math.min(1, Math.max(0, (PINCH_FAR - d) / (PINCH_FAR - PINCH_ON)))
  h.select = h.select ? d < PINCH_OFF : d < PINCH_ON
}

// ── tests ─────────────────────────────────────────────────────────────────────────────────────

/** Test seam: a fake `navigator.xr`, renderer and engine; and back to a clean state. */
export function __setXREnvForTest(e: XREnv | null): void {
  env = e ?? browserEnv
  views.clear()
  messages.clear()
  session = null
  current = null
  saved = null
  drivePosted = false
  supportAsked = false
  delete support.vr
  delete support.ar
  resetInput()
}
