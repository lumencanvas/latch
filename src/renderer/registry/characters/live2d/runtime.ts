/**
 * The Live2D node's renderer: Live2D's Cubism Web Framework 5-r.4 (vendored,
 * `@/vendor/cubism-framework`) drawing one model into the node's own WebGL canvas, which the node
 * hands on as a texture. Loaded on first use, after Cubism Core (`core.ts`).
 *
 * The model is set up and moved as Live2D's own sample does it (`CubismWebSamples` 5-r.4,
 * `lappmodel.ts`): settings, moc, expressions, physics, pose, blinking, breathing, layout, motions,
 * then the renderer and textures; each frame its motion, blinking, expression, where it looks,
 * breathing, physics, lip sync and pose, in that order. LATCH's values (a tracked face, Params) are
 * written after the expression and before the rest, so hair and clothes follow a tracked head.
 *
 * 5-r.4 is the last Framework for the Core Live2D serves on its CDN (5.1); later ones need the Core
 * from the SDK download. It reads every model up to Cubism 5.2.
 */
import { CubismFramework, LogLevel, Option } from '@/vendor/cubism-framework/live2dcubismframework'
import { CubismModelSettingJson } from '@/vendor/cubism-framework/cubismmodelsettingjson'
import type { ICubismModelSetting } from '@/vendor/cubism-framework/icubismmodelsetting'
import { CubismDefaultParameterId } from '@/vendor/cubism-framework/cubismdefaultparameterid'
import type { CubismIdHandle } from '@/vendor/cubism-framework/id/cubismid'
import { CubismUserModel } from '@/vendor/cubism-framework/model/cubismusermodel'
import type { CubismModel } from '@/vendor/cubism-framework/model/cubismmodel'
import { CubismMatrix44 } from '@/vendor/cubism-framework/math/cubismmatrix44'
import { BreathParameterData, CubismBreath } from '@/vendor/cubism-framework/effect/cubismbreath'
import { CubismEyeBlink } from '@/vendor/cubism-framework/effect/cubismeyeblink'
import { ACubismMotion } from '@/vendor/cubism-framework/motion/acubismmotion'
import type { CubismMotion } from '@/vendor/cubism-framework/motion/cubismmotion'
import { CubismShaderManager_WebGL } from '@/vendor/cubism-framework/rendering/cubismshader_webgl'
import { csmMap } from '@/vendor/cubism-framework/type/csmmap'
import { csmVector } from '@/vendor/cubism-framework/type/csmvector'
import { loadCore } from './core'
import type { ModelFiles } from './files'
import { idleGroup, pickMotion, type MotionGroup } from './drive'

const PRIORITY_IDLE = 1
const PRIORITY_FORCE = 3

let started: Promise<number> | null = null

/** Load Cubism Core and start the Framework, once. Resolves to Core's version. */
export function startLive2D(): Promise<number> {
  if (!started) {
    const p = loadCore().then((version) => {
      const option = new Option()
      option.logFunction = (message: string) => console.debug('[Live2D]', message.trim())
      option.loggingLevel = LogLevel.LogLevel_Warning
      CubismFramework.startUp(option)
      CubismFramework.initialize()
      return version
    })
    started = p
    p.catch(() => {
      if (started === p) started = null
    })
  }
  return started
}

const ids = (name: string): CubismIdHandle => CubismFramework.getIdManager().getId(name)

function vector<T>(items: readonly T[]): csmVector<T> {
  const v = new csmVector<T>()
  for (const item of items) v.pushBack(item)
  return v
}

export interface Live2DInfo {
  expressions: string[]
  motions: MotionGroup[]
  parameters: string[]
  /** Files the model names that couldn't be read or used (it shows without them). */
  warnings: string[]
}

export interface Live2DDrive {
  /** Parameter values to write this frame (ids as in the model). */
  values: Array<[string, number]>
  /** 0–1, for the model's lip-sync parameters (or ParamMouthOpenY). */
  mouth: number
  /** Where it looks, −1–1 each way (right and up positive). */
  look: [number, number]
  blink: boolean
  breath: boolean
  idle: boolean
}

class LatchModel extends CubismUserModel {
  setting: ICubismModelSetting | null = null
  readonly expressions = new Map<string, ACubismMotion>()
  readonly motions = new Map<string, ACubismMotion>()
  eyeBlinkIds: CubismIdHandle[] = []
  lipSyncIds: CubismIdHandle[] = []
  textures: WebGLTexture[] = []

  model(): CubismModel {
    return this._model
  }
  matrix() {
    return this._modelMatrix
  }
  setEffects(blink: CubismEyeBlink | null, breath: CubismBreath): void {
    this._eyeBlink = blink as CubismEyeBlink
    this._breath = breath
  }
  stopMotions(): void {
    this._motionManager.stopAllMotions()
  }

  play(group: string, index: number | null, priority: number): boolean {
    // Any of the group's motions that loaded (a missing file leaves a gap), or the one asked for.
    const count = this.setting?.getMotionCount(group) ?? 0
    const loaded = Array.from({ length: count }, (_, i) => this.motions.has(`${group}_${i}`))
    const i = pickMotion(loaded, index)
    const motion = i === null ? undefined : this.motions.get(`${group}_${i}`)
    if (!motion) return false
    if (priority === PRIORITY_FORCE) this._motionManager.setReservePriority(priority)
    else if (!this._motionManager.reserveMotion(priority)) return false
    this._motionManager.startMotionPriority(motion, false, priority)
    return true
  }

  setExpression(name: string | null): void {
    const motion = name ? this.expressions.get(name) : undefined
    if (motion) this._expressionManager.startMotion(motion, false)
    else this._expressionManager.stopAllMotions()
  }

  step(dt: number, d: Live2DDrive, idle: string | null): void {
    const model = this._model
    this._dragManager.set(d.look[0], d.look[1])
    this._dragManager.update(dt)
    const dragX = this._dragManager.getX()
    const dragY = this._dragManager.getY()

    model.loadParameters()
    let motionUpdated = false
    if (this._motionManager.isFinished()) {
      if (d.idle && idle) this.play(idle, null, PRIORITY_IDLE)
    } else {
      motionUpdated = this._motionManager.updateMotion(model, dt)
    }
    model.saveParameters()

    // Cubism blinks only when no motion moved the parameters this frame (its sample's rule).
    if (!motionUpdated && d.blink && this._eyeBlink) this._eyeBlink.updateParameters(model, dt)
    this._expressionManager?.updateMotion(model, dt)

    for (const [id, v] of d.values) model.setParameterValueById(ids(id), v)

    model.addParameterValueById(ids(CubismDefaultParameterId.ParamAngleX), dragX * 30)
    model.addParameterValueById(ids(CubismDefaultParameterId.ParamAngleY), dragY * 30)
    model.addParameterValueById(ids(CubismDefaultParameterId.ParamAngleZ), dragX * dragY * -30)
    model.addParameterValueById(ids(CubismDefaultParameterId.ParamBodyAngleX), dragX * 10)
    model.addParameterValueById(ids(CubismDefaultParameterId.ParamEyeBallX), dragX)
    model.addParameterValueById(ids(CubismDefaultParameterId.ParamEyeBallY), dragY)

    if (d.breath && this._breath) this._breath.updateParameters(model, dt)
    this._physics?.evaluate(model, dt)
    if (d.mouth > 0) {
      if (this.lipSyncIds.length)
        for (const id of this.lipSyncIds) model.addParameterValueById(id, d.mouth)
      else model.setParameterValueById(ids(CubismDefaultParameterId.ParamMouthOpenY), d.mouth)
    }
    this._pose?.updateParameters(model, dt)
    model.update()
  }

  release(): void {
    for (const m of this.expressions.values()) ACubismMotion.delete(m)
    for (const m of this.motions.values()) ACubismMotion.delete(m)
    this.expressions.clear()
    this.motions.clear()
    super.release()
  }
}

async function imageFrom(bytes: ArrayBuffer): Promise<ImageBitmap> {
  // Premultiplied, as Live2D's sample uploads them (an ImageBitmap ignores the unpack flags).
  return createImageBitmap(new Blob([bytes]), { premultiplyAlpha: 'premultiply' })
}

/** One model in its own canvas. */
export class Live2DView {
  readonly canvas: HTMLCanvasElement
  readonly gl: WebGL2RenderingContext | WebGLRenderingContext
  info: Live2DInfo = { expressions: [], motions: [], parameters: [], warnings: [] }
  private model: LatchModel | null = null
  private idle: string | null = null
  private disposed = false

  constructor(width: number, height: number) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    const attrs: WebGLContextAttributes = {
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: true,
    }
    const gl = this.canvas.getContext('webgl2', attrs) ?? this.canvas.getContext('webgl', attrs)
    if (!gl) throw new Error("WebGL isn't available here")
    this.gl = gl
  }

  get ready(): boolean {
    return !!this.model
  }

  /** Read the model's files and set it up; throws what went wrong. */
  async load(files: ModelFiles, isCurrent: () => boolean = () => true): Promise<void> {
    const m = new LatchModel()
    const warnings: string[] = []
    const optional = async (what: string, path: string): Promise<ArrayBuffer | null> => {
      try {
        return await files.read(path)
      } catch (e) {
        warnings.push(`${what} ${path}: ${e instanceof Error ? e.message : String(e)}`)
        return null
      }
    }
    const stale = () => !isCurrent() || this.disposed
    try {
      const setting = new CubismModelSettingJson(files.settings, files.settings.byteLength)
      m.setting = setting
      const mocFile = setting.getModelFileName()
      if (!mocFile) throw new Error('its .model3.json names no .moc3')
      const moc = await files.read(mocFile)
      if (stale()) return this.releaseLatch(m)
      m.loadModel(moc, true)
      if (!m.model())
        throw new Error(`couldn't read ${mocFile} (made with Cubism 5.3 or later, or damaged)`)

      const expressionNames: string[] = []
      for (let i = 0; i < setting.getExpressionCount(); i++) {
        const name = setting.getExpressionName(i)
        const bytes = await optional('expression', setting.getExpressionFileName(i))
        const motion = bytes ? m.loadExpression(bytes, bytes.byteLength, name) : null
        if (motion) {
          m.expressions.set(name, motion)
          expressionNames.push(name)
        }
      }

      const physicsFile = setting.getPhysicsFileName()
      const physics = physicsFile ? await optional('physics', physicsFile) : null
      if (physics) m.loadPhysics(physics, physics.byteLength)

      const poseFile = setting.getPoseFileName()
      const pose = poseFile ? await optional('pose', poseFile) : null
      if (pose) m.loadPose(pose, pose.byteLength)

      const blink = setting.getEyeBlinkParameterCount() > 0 ? CubismEyeBlink.create(setting) : null
      const breath = CubismBreath.create()
      breath.setParameters(
        vector([
          new BreathParameterData(
            ids(CubismDefaultParameterId.ParamAngleX),
            0.0,
            15.0,
            6.5345,
            0.5
          ),
          new BreathParameterData(ids(CubismDefaultParameterId.ParamAngleY), 0.0, 8.0, 3.5345, 0.5),
          new BreathParameterData(
            ids(CubismDefaultParameterId.ParamAngleZ),
            0.0,
            10.0,
            5.5345,
            0.5
          ),
          new BreathParameterData(
            ids(CubismDefaultParameterId.ParamBodyAngleX),
            0.0,
            4.0,
            15.5345,
            0.5
          ),
          new BreathParameterData(ids(CubismDefaultParameterId.ParamBreath), 0.5, 0.5, 3.2345, 1),
        ])
      )
      m.setEffects(blink, breath)

      for (let i = 0; i < setting.getEyeBlinkParameterCount(); i++)
        m.eyeBlinkIds.push(setting.getEyeBlinkParameterId(i))
      for (let i = 0; i < setting.getLipSyncParameterCount(); i++)
        m.lipSyncIds.push(setting.getLipSyncParameterId(i))

      const layout = new csmMap<string, number>()
      setting.getLayoutMap(layout)
      m.matrix().setupFromLayout(layout)

      const eyeBlinkIds = vector(m.eyeBlinkIds)
      const lipSyncIds = vector(m.lipSyncIds)
      const groups: MotionGroup[] = []
      for (let g = 0; g < setting.getMotionGroupCount(); g++) {
        const group = setting.getMotionGroupName(g)
        let loaded = 0
        for (let i = 0; i < setting.getMotionCount(group); i++) {
          const bytes = await optional('motion', setting.getMotionFileName(group, i))
          if (stale()) return this.releaseLatch(m)
          const motion: CubismMotion | null = bytes
            ? m.loadMotion(
                bytes,
                bytes.byteLength,
                `${group}_${i}`,
                undefined,
                undefined,
                setting,
                group,
                i,
                true
              )
            : null
          if (!motion) continue
          motion.setEffectIds(eyeBlinkIds, lipSyncIds)
          m.motions.set(`${group}_${i}`, motion)
          loaded++
        }
        if (loaded) groups.push({ name: group, count: setting.getMotionCount(group) })
      }
      m.model().saveParameters()
      m.stopMotions()
      // Before the renderer: it registers this canvas's context with the Framework's shaders.
      if (stale()) return this.releaseLatch(m)

      m.createRenderer()
      const renderer = m.getRenderer()
      renderer.startUp(this.gl as WebGLRenderingContext)
      const gl = this.gl
      for (let i = 0; i < setting.getTextureCount(); i++) {
        const file = setting.getTextureFileName(i)
        if (!file) continue
        const image = await imageFrom(await files.read(file))
        if (stale()) {
          image.close()
          return this.releaseLatch(m)
        }
        const tex = gl.createTexture()
        if (!tex) throw new Error('the GPU ran out of textures')
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.bindTexture(gl.TEXTURE_2D, null)
        image.close()
        m.textures.push(tex)
        renderer.bindTexture(i, tex)
      }
      renderer.setIsPremultipliedAlpha(true)

      const model = m.model()
      const parameters: string[] = []
      for (let i = 0; i < model.getParameterCount(); i++)
        parameters.push(model.getParameterId(i).getString().s)
      if (stale()) return this.releaseLatch(m)
      this.info = { expressions: expressionNames, motions: groups, parameters, warnings }
      this.releaseModel()
      this.idle = idleGroup(groups)
      this.model = m
    } catch (e) {
      this.releaseLatch(m)
      throw e
    }
  }

  play(group: string, index: number | null): boolean {
    return this.model?.play(group, index, PRIORITY_FORCE) ?? false
  }

  setExpression(name: string | null): void {
    this.model?.setExpression(name)
  }

  /**
   * Move the model on by `dt` seconds and draw it. `zoom` enlarges it about the frame's centre;
   * `x` and `y` move it before that, in the units of the frame at zoom 1 (−1–1 edge to edge), so
   * the same offset keeps the same part of it centred at any zoom.
   */
  frame(dt: number, drive: Live2DDrive, view: { zoom: number; x: number; y: number }): void {
    const gl = this.gl
    const m = this.model
    if (this.disposed || gl.isContextLost()) return
    const { width, height } = this.canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.clearColor(0, 0, 0, 0)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.clearDepth(1.0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    if (!m) return

    m.step(dt, drive, this.idle)

    // As Live2D's sample frames it, then zoomed and moved in the frame.
    const projection = new CubismMatrix44()
    if (m.model().getCanvasWidth() > 1.0 && width < height) {
      m.matrix().setWidth(2.0)
      projection.scale(1.0, width / height)
    } else {
      projection.scale(height / width, 1.0)
    }
    const mvp = new CubismMatrix44()
    mvp.scale(view.zoom, view.zoom)
    mvp.translate(view.x * view.zoom, view.y * view.zoom)
    mvp.multiplyByMatrix(projection)
    mvp.multiplyByMatrix(m.matrix())
    const renderer = m.getRenderer()
    renderer.setMvpMatrix(mvp)
    renderer.setRenderState(null as unknown as WebGLFramebuffer, [0, 0, width, height])
    renderer.drawModel()
  }

  private releaseLatch(m: LatchModel): void {
    for (const t of m.textures) this.gl.deleteTexture(t)
    m.textures = []
    try {
      m.release()
    } catch (e) {
      console.warn('[Live2D] release failed:', e)
    }
  }

  /** Let go of the model (a model that failed to load in its place isn't shown as it). */
  unload(): void {
    this.releaseModel()
    this.info = { expressions: [], motions: [], parameters: [], warnings: [] }
  }

  private releaseModel(): void {
    if (this.model) this.releaseLatch(this.model)
    this.model = null
    this.idle = null
  }

  /** Free the model, the Framework's shaders for this canvas, and the GPU context. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.releaseModel()
    const gl = this.gl
    // The shader manager keeps one entry per context and has no call to drop one.
    type Entry = { first: unknown; second: { release(): void } }
    type Iter = { notEqual(o: Iter): boolean; preIncrement(): Iter; ptr(): Entry }
    const map = (
      CubismShaderManager_WebGL.getInstance() as unknown as {
        _shaderMap: { begin(): Iter; end(): Iter; erase(i: Iter): Iter }
      }
    )._shaderMap
    for (let it = map.begin(); it.notEqual(map.end()); it.preIncrement()) {
      if (it.ptr().first !== gl) continue
      try {
        it.ptr().second.release()
      } catch {
        /* context already gone */
      }
      map.erase(it)
      break
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
