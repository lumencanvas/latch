/** The Live2D node's pure parts: face → parameters, names, a model's files, Cubism Core loading. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import {
  armParams,
  armPose,
  eyesTracked,
  faceParams,
  findMotion,
  idleGroup,
  matchName,
  motionNames,
  paramValues,
  pickMotion,
  MAX_PARAMS,
} from './drive'
import { filesFromUrl, filesFromZip, isZip, joinPath } from './files'
import { coreVersionText, loadCore } from './core'

const text = (b: ArrayBuffer) => new TextDecoder().decode(b)

describe('faceParams', () => {
  it("turns, nods and tilts the way Live2D's Hiyori does (+X to the viewer's right, +Y up, +Z clockwise)", () => {
    // Not mirrored: the camera's view. Yaw toward the image's right, pitch down, roll counterclockwise.
    expect(faceParams(null, { yaw: 20, pitch: 10, roll: 15 }, false)).toMatchObject({
      ParamAngleX: 20,
      ParamAngleY: -10,
      ParamAngleZ: -15,
    })
    // Mirrored: like a reflection, turn and tilt the other way; a nod is a nod.
    expect(faceParams(null, { yaw: 20, pitch: 10, roll: 15 }, true)).toMatchObject({
      ParamAngleX: -20,
      ParamAngleY: -10,
      ParamAngleZ: 15,
    })
  })

  it('keeps the head within ±30 and the body turning a third as far', () => {
    const p = faceParams(null, { yaw: 80, pitch: -90, roll: Number.NaN }, false)
    expect(p).toMatchObject({
      ParamAngleX: 30,
      ParamAngleY: 30,
      ParamAngleZ: -0,
      ParamBodyAngleX: 10,
    })
  })

  it("closes the character's own eye: your left one, or the reflection's", () => {
    const shapes = { eyeBlinkLeft: 1, eyeBlinkRight: 0 }
    expect(faceParams(shapes, null, false)).toMatchObject({ ParamEyeLOpen: 0, ParamEyeROpen: 1 })
    expect(faceParams(shapes, null, true)).toMatchObject({ ParamEyeLOpen: 1, ParamEyeROpen: 0 })
  })

  it('opens the mouth with the jaw, smiles and frowns with its form, and leaves out what is not tracked', () => {
    const p = faceParams({ jawOpen: 0.5, mouthSmileLeft: 1, mouthSmileRight: 1 }, null, false)
    expect(p.ParamMouthOpenY).toBeCloseTo(0.65)
    expect(p.ParamMouthForm).toBe(1)
    expect(
      faceParams({ mouthFrownLeft: 0.4, mouthFrownRight: 0.4 }, null, false).ParamMouthForm
    ).toBeCloseTo(-0.6)
    expect(faceParams(null, null, true)).toEqual({})
    expect('ParamAngleX' in faceParams({ jawOpen: 1 }, null, true)).toBe(false)
  })

  it('says when the eyes are tracked (the model then stops blinking by itself)', () => {
    expect(eyesTracked({ eyeBlinkLeft: 0 })).toBe(true)
    expect(eyesTracked({ jawOpen: 1 })).toBe(false)
    expect(eyesTracked(null)).toBe(false)
  })
})

describe('names', () => {
  it('Params takes finite numbers by id, and at most MAX_PARAMS', () => {
    expect(paramValues({ ParamCheek: 1, Bad: 'x', Nan: Number.NaN, ParamAngleX: -5 })).toEqual([
      ['ParamCheek', 1],
      ['ParamAngleX', -5],
    ])
    expect(paramValues([1, 2])).toEqual([])
    expect(paramValues(null)).toEqual([])
    const many = Object.fromEntries(Array.from({ length: MAX_PARAMS + 10 }, (_, i) => [`P${i}`, i]))
    expect(paramValues(many)).toHaveLength(MAX_PARAMS)
  })

  it('an expression by its name in any case, or the only one starting so', () => {
    const names = ['Angry', 'Happy', 'HappyTears', 'Sad']
    expect(matchName(names, 'happy')).toBe('Happy')
    expect(matchName(names, 'ang')).toBe('Angry')
    expect(matchName(names, 'hap')).toBe(null) // two start so
    expect(matchName(names, '')).toBe(null)
  })

  it('motions by name, a group alone being any of its motions', () => {
    const groups = [
      { name: 'Idle', count: 3 },
      { name: 'TapBody', count: 1 },
    ]
    expect(motionNames(groups)).toEqual(['Idle 1', 'Idle 2', 'Idle 3', 'TapBody'])
    expect(findMotion(groups, 'Idle 2')).toEqual({ group: 'Idle', index: 1 })
    expect(findMotion(groups, 'idle')).toEqual({ group: 'Idle', index: null })
    expect(findMotion(groups, 'tap')).toEqual({ group: 'TapBody', index: null })
    expect(findMotion(groups, 'Idle 9')).toBe(null) // there's no 9th: the status says so
    expect(findMotion(groups, 'Wave')).toBe(null)
    expect(idleGroup(groups)).toBe('Idle')
    expect(idleGroup([{ name: 'TapBody', count: 1 }])).toBe(null)
  })
})

describe('pickMotion', () => {
  it('never picks a motion whose file was missing', () => {
    const loaded = [true, false, true]
    expect(pickMotion(loaded, 1)).toBe(null)
    expect(pickMotion(loaded, 2)).toBe(2)
    expect(pickMotion(loaded, null, () => 0.5)).toBe(2) // of [0, 2]
    expect(pickMotion(loaded, null, () => 0)).toBe(0)
    expect(pickMotion(loaded, null, () => 0.99)).toBe(2)
    expect(pickMotion([false, false], null)).toBe(null)
  })
})

describe('arms from Pose', () => {
  // The camera's image, y down: the person faces it, so their left side is on the image's right.
  type P = { x: number; y: number; z?: number; visibility?: number }
  const body = (over: Record<number, P> = {}) => {
    const lms: P[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }))
    Object.assign(lms, {
      11: { x: 0.6, y: 0.4 }, // left shoulder
      13: { x: 0.6, y: 0.55 }, // left elbow: hanging
      15: { x: 0.6, y: 0.7 },
      12: { x: 0.4, y: 0.4 },
      14: { x: 0.4, y: 0.55 },
      16: { x: 0.4, y: 0.7 },
      ...over,
    })
    return lms
  }
  /** The left upper arm at `deg` out from hanging (negative: in front of the body), 0.15 long. */
  const leftArm = (deg: number) => ({
    x: 0.6 + 0.15 * Math.sin(deg / 57.29578),
    y: 0.4 + 0.15 * Math.cos(deg / 57.29578),
  })
  const left = (lms: P[]) => armPose(lms, 11, 13, 15, 1)!
  const natori = new Set(['ParamArmAL01', 'ParamArmAL02', 'ParamArmAR01', 'ParamArmAR02'])

  it('reads the upper arm from hanging: out to the side, in front, and up', () => {
    expect(left(body())).toMatchObject({ shoulder: 0, elbow: 0 })
    expect(left(body()).lift).toBeCloseTo(-2) // the hand two upper-arm lengths below the shoulder
    expect(left(body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.9, y: 0.4 } })).shoulder).toBeCloseTo(90)
    // the right arm reaching across the body (toward the image's right) is negative
    expect(armPose(body({ 14: { x: 0.5, y: 0.5 } }), 12, 14, 16, -1)!.shoulder).toBeLessThan(0)
    // straight up and a little in toward the head is still up (it read as across the body)
    expect(
      left(body({ 13: { x: 0.59, y: 0.25 }, 15: { x: 0.58, y: 0.1 } })).shoulder
    ).toBeGreaterThan(90)
  })

  it('an upper arm pointing at the camera reads as in front of the body, not by its jitter in the picture', () => {
    for (const dx of [-0.01, 0.01]) {
      const lms = body({
        11: { x: 0.6, y: 0.4, z: 0 },
        13: { x: 0.6 + dx, y: 0.41, z: -0.25 },
        15: { x: 0.6 + dx, y: 0.41, z: -0.5 },
      })
      expect(left(lms).shoulder).toBeCloseTo(-88, 0)
      // its forearm folds in, whichever way it jitters
      expect(left({ ...lms, 15: { x: 0.6 - 4 * dx, y: 0.3, z: -0.3 } } as P[]).elbow).toBeLessThan(-45)
    }
    // pointing away from the camera, it hangs
    expect(left(body({ 11: { x: 0.6, y: 0.4, z: 0 }, 13: { x: 0.61, y: 0.45, z: 0.25 } })).shoulder).toBe(0)
  })

  it('reads the elbow signed: folded in toward the body, or bent out', () => {
    // hanging, the forearm turned in across the waist, then folded up to the chest
    expect(left(body({ 15: { x: 0.45, y: 0.55 } })).elbow).toBeCloseTo(-90)
    expect(left(body({ 15: { x: 0.5, y: 0.45 } })).elbow).toBeLessThan(-130)
    // a wave: the arm out to the side, the forearm up
    expect(left(body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.75, y: 0.25 } })).elbow).toBeCloseTo(90)
    // hands on hips: the arm out and down, the forearm in toward the hip
    expect(left(body({ 13: { x: 0.7, y: 0.5 }, 15: { x: 0.62, y: 0.6 } })).elbow).toBeLessThan(0)
    // the right arm reads the same way round
    expect(
      armPose(body({ 14: { x: 0.25, y: 0.4 }, 16: { x: 0.25, y: 0.25 } }), 12, 14, 16, -1)!.elbow
    ).toBeCloseTo(90)
  })

  it('a forearm bent toward the camera folds in, whichever way it jitters', () => {
    for (const dx of [-0.005, 0.005]) {
      const lms = body({ 13: { x: 0.6, y: 0.55, z: 0 }, 15: { x: 0.6 + dx, y: 0.55, z: -0.15 } })
      expect(left(lms).elbow).toBeCloseTo(-90, -1)
    }
  })

  it("draws Natori's arms in front of him, not flung out, when your elbows come forward", () => {
    // At a desk, World Landmarks in metres: elbows forward and a little down, hands further forward.
    const desk = body({
      11: { x: 0.17, y: -0.45, z: 0 },
      13: { x: 0.19, y: -0.36, z: -0.27 },
      15: { x: 0.15, y: -0.33, z: -0.5 },
      12: { x: -0.17, y: -0.45, z: 0 },
      14: { x: -0.19, y: -0.36, z: -0.27 },
      16: { x: -0.15, y: -0.33, z: -0.5 },
    })
    const arms = armParams(desk, true, natori)
    expect(arms.ParamArmAL01).toBe(-30)
    expect(arms.ParamArmAR01).toBe(-30)
    expect(arms.ParamArmAL02).toBeLessThanOrEqual(0)
    expect(arms.PartArmAL).toBe(1)
  })

  it("draws Natori's arm at your arm's angle, as far as his drawing goes", () => {
    const at = (deg: number, over: Record<number, P> = {}) =>
      armParams(body({ 13: leftArm(deg), ...over }), false, natori)
    expect(at(0).ParamArmAL01).toBeCloseTo(0)
    expect(at(22.5).ParamArmAL01).toBeCloseTo(15) // half way to the 45° his 30 draws
    expect(at(45).ParamArmAL01).toBeCloseTo(30)
    expect(at(90).ParamArmAL01).toBeCloseTo(30) // held at his furthest
    expect(at(-7.5).ParamArmAL01).toBeCloseTo(-15) // in front: his -30 swings 15°
  })

  it("folds Natori's forearm in, or bends it out, as yours", () => {
    // hand to chest: his -40 folds 130°
    expect(armParams(body({ 15: { x: 0.5, y: 0.45 } }), false, natori).ParamArmAL02).toBe(-40)
    expect(armParams(body({ 15: { x: 0.45, y: 0.55 } }), false, natori).ParamArmAL02).toBeCloseTo(
      (-40 * 90) / 130
    )
    // the arm out and down, the forearm out level, the hand below the shoulder: his bends out, to
    // his furthest (10, 25°)
    const out = armParams(
      body({ 13: { x: 0.73, y: 0.475 }, 15: { x: 0.83, y: 0.475 } }),
      false,
      natori
    )
    expect([out.ParamArmAL01, out.ParamArmAL02]).toEqual([30, 10])
  })

  it('shows the raised hand he is drawn with while yours is up, and his arm again when it is down', () => {
    const wave = body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.75, y: 0.25 } })
    // mirrored, your left is his right: B raises his hand by his head
    const right = armParams(wave, true, natori)
    expect(right).toMatchObject({ PartArmBR: 1, PartArmAR: 0, PartArmER: 0, PartArmAL: 1 })
    expect(right.ParamArmAR01).toBe(30) // set A follows, hidden, so it comes back where your arm is
    // not mirrored, his left: D, a hand held out
    expect(armParams(wave, false, natori)).toMatchObject({ PartArmDL: 1, PartArmAL: 0, PartArmCL: 0 })
    // arms out level (the hand at the shoulder) aren't raised
    const level = body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.9, y: 0.4 } })
    expect(armParams(level, true, natori)).toMatchObject({ PartArmAR: 1, PartArmBR: 0, ParamArmAR01: 30 })
    // a hand just over the shoulder: raised only if it already was, so it doesn't flicker at the line
    const just = body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.75, y: 0.37 } })
    expect(armParams(just, true, natori).PartArmBR).toBe(0)
    expect(armParams(just, true, natori, new Map([['PartArmBR', 1]])).PartArmBR).toBe(1)
    expect(armParams(level, true, natori, new Map([['PartArmBR', 1]])).PartArmBR).toBe(0)
  })

  it("moves Natori's arms, like a reflection when mirrored", () => {
    const leftOut = body({ 13: { x: 0.75, y: 0.4 }, 15: { x: 0.9, y: 0.4 } })
    // mirrored: your left arm is his right one
    expect(armParams(leftOut, true, natori)).toMatchObject({
      ParamArmAR01: 30,
      ParamArmAR02: 0,
      ParamArmAL01: 0,
    })
    // not mirrored: your left arm is his left one
    expect(armParams(leftOut, false, natori)).toMatchObject({ ParamArmAL01: 30, ParamArmAR01: 0 })
    const leftBent = body({ 15: { x: 0.6, y: 0.4 } })
    expect(armParams(leftBent, false, natori)).toMatchObject({ ParamArmAL02: -40, ParamArmAR02: 0 })
    expect(armParams(leftBent, true, natori)).toMatchObject({ ParamArmAR02: -40, ParamArmAL02: 0 })
  })

  it('keeps showing the arms it moves while its motions would draw others', () => {
    expect(armParams(body(), true, natori)).toMatchObject({
      PartArmAL: 1,
      PartArmCL: 0,
      PartArmDL: 0,
      PartArmAR: 1,
      PartArmBR: 0,
      PartArmER: 0,
    })
  })

  it("leaves out an arm it can't see, and models whose arms it doesn't know", () => {
    // your left arm unseen, mirrored: his right arm and its parts are left to his motions
    const hidden = body({ 13: { x: 0.75, y: 0.4, visibility: 0.2 } })
    expect(Object.keys(armParams(hidden, true, natori)).sort()).toEqual([
      'ParamArmAL01',
      'ParamArmAL02',
      'PartArmAL',
      'PartArmCL',
      'PartArmDL',
    ])
    expect(armParams(body(), true, new Set(['ParamArmLA', 'ParamArmRA']))).toEqual({})
    expect(armParams(body(), true, new Set(['ParamArmAL01', 'ParamArmAR01']))).toEqual({}) // not all of a rig
    expect(armParams(null, true, natori)).toEqual({})
    expect(armParams(body().slice(0, 12), true, natori)).toEqual({})
  })
})

describe("a model's files", () => {
  const zip = (files: Record<string, string>) =>
    zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))

  it('from a zip: the shallowest .model3.json, its files read relative to it (any case)', async () => {
    const files = filesFromZip(
      zip({
        'Mao/Mao.model3.json': '{"settings":1}',
        'Mao/Mao.moc3': 'moc',
        'Mao/textures/Tex_00.png': 'png',
        'Mao/extra/Other.model3.json': '{}',
        'shared/motion.json': 'shared',
        '__MACOSX/Mao/._Mao.moc3': 'junk',
      })
    )
    expect(files.name).toBe('Mao')
    expect(text(files.settings)).toBe('{"settings":1}')
    expect(text(await files.read('Mao.moc3'))).toBe('moc')
    expect(text(await files.read('textures/tex_00.png'))).toBe('png')
    expect(text(await files.read('./../shared/motion.json'))).toBe('shared')
    await expect(files.read('../../outside.json')).rejects.toThrow(/isn't in the zip/)
    await expect(files.read('missing.png')).rejects.toThrow(/"missing.png" isn't in the zip/)
  })

  it('a zip without a model, or not a zip, says so', () => {
    expect(() => filesFromZip(zip({ 'readme.txt': 'hi' }))).toThrow(/no .model3.json/)
    expect(() => filesFromZip(new Uint8Array([1, 2, 3, 4]))).toThrow(/couldn't open the zip/)
    expect(isZip(zip({ a: 'b' }).buffer as ArrayBuffer)).toBe(true)
    expect(isZip(strToU8('{"Version":3}').buffer as ArrayBuffer)).toBe(false)
  })

  it('joinPath resolves . and .., and refuses to climb out', () => {
    expect(joinPath('a/b', '../c/./d.png')).toBe('a/c/d.png')
    expect(joinPath('', 'x\\y.png')).toBe('x/y.png')
    expect(joinPath('a', '../../x')).toBe(null)
  })

  it('from a URL: the other files beside the .model3.json', async () => {
    const asked: string[] = []
    const fetchFn = vi.fn(async (u: string) => {
      asked.push(u)
      return u.endsWith('missing.png') ? new Response('', { status: 404 }) : new Response(u)
    })
    const files = await filesFromUrl(
      'https://example.com/models/Hiyori/Hiyori.model3.json',
      fetchFn
    )
    expect(files.name).toBe('Hiyori')
    expect(text(await files.read('Hiyori.2048/texture_00.png'))).toBe(
      'https://example.com/models/Hiyori/Hiyori.2048/texture_00.png'
    )
    await expect(files.read('missing.png')).rejects.toThrow(/answered 404/)
    expect(asked[0]).toBe('https://example.com/models/Hiyori/Hiyori.model3.json')
  })
})

describe('Cubism Core', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).Live2DCubismCore
  })

  it('reads its version as Live2D writes it', () => {
    expect(coreVersionText(0x05010000)).toBe('5.1.0')
    expect(coreVersionText(0x06000001)).toBe('6.0.1')
  })

  it('is ready only once its runtime answers (it starts after the script has run)', async () => {
    let calls = 0
    ;(globalThis as Record<string, unknown>).Live2DCubismCore = {
      Version: {
        csmGetVersion: () => {
          if (++calls < 3)
            throw new TypeError("Cannot read properties of undefined (reading 'apply')")
          return 0x05010000
        },
      },
    }
    const waits: number[] = []
    await expect(loadCore({ wait: async (ms) => void waits.push(ms) })).resolves.toBe(0x05010000)
    expect(waits).toEqual([16, 16])
  })

  it("gives up when its runtime doesn't start", async () => {
    ;(globalThis as Record<string, unknown>).Live2DCubismCore = {
      Version: { csmGetVersion: () => 0 },
    }
    await expect(loadCore({ wait: async () => {}, timeoutMs: 64 })).rejects.toThrow(/didn't start/)
  })
})
