/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): a model
 * found by URL, in a zip or in the library, set up by the renderer (tests/helpers/fakeLive2D.ts,
 * answering as `l2dModel` says), then moved by a face, a pose, Params and the controls, its
 * expressions and motions asked for by name.
 */
import { strToU8, zipSync } from 'fflate'
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

/** A story's frames, with no controls unless a step says. */
function story(steps: Array<Omit<Step, 'controls'> & Partial<Pick<Step, 'controls'>>>): Step[] {
  return steps.map((s) => ({ ...s, controls: s.controls ?? {} }))
}

const URL = 'https://models.test/natori/Natori.model3.json'
const SETTINGS = '{"Version":3,"FileReferences":{"Moc":"Natori.moc3","Textures":["Natori.2048/texture_00.png"]}}'

const ARMS = ['ParamArmAL01', 'ParamArmAL02', 'ParamArmAR01', 'ParamArmAR02']
const NATORI = {
  expressions: ['Angry', 'Smile', 'Smirk', 'Sad', 'Surprised'],
  motions: [
    { name: 'Idle', count: 3 },
    { name: 'TapBody', count: 2 },
    { name: 'Wave', count: 1 },
  ],
  parameters: ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeLOpen', 'ParamMouthOpenY', 'ParamCheek', ...ARMS],
  unplayable: ['TapBody_1', 'Wave_0'],
}

/** Loaded on the first frames: asked, its settings answered, set up. */
const loading = (url: string, controls: Record<string, unknown> = {}): Step[] =>
  story([
    { inputs: {}, controls: { url, ...controls }, net: [{ l2dModel: ['Natori', NATORI] }] },
    { inputs: {}, controls: { url, ...controls }, net: [{ respond: 0, status: 200, body: SETTINGS }] },
  ])

const face = {
  eyeBlinkLeft: 0.5,
  eyeBlinkRight: 0.1,
  eyeSquintLeft: 0.3,
  browInnerUp: 0.4,
  browOuterUpLeft: 0.6,
  browDownRight: 0.2,
  jawOpen: 0.5,
  mouthSmileLeft: 0.9,
  mouthSmileRight: 0.7,
  mouthFrownLeft: 0.1,
  cheekSquintLeft: 0.4,
  cheekSquintRight: 1.6,
}

/** Pose's 33 landmarks, all at the chest, with shoulders (11, 12), elbows (13, 14) and wrists (15, 16) set. */
function pose(joints: Record<number, [number, number, number?, number?]>): unknown[] {
  return Array.from({ length: 33 }, (_, i) => {
    const j = joints[i]
    if (!j) return { x: 0, y: 0.2, z: 0, visibility: 0.9 }
    const [x, y, z, visibility] = j
    return { x, y, ...(z === undefined ? {} : { z }), visibility: visibility ?? 0.95 }
  })
}

/** Arms hanging, a little bent. */
const HANGING = pose({ 11: [0.15, 0, 0], 12: [-0.15, 0, 0], 13: [0.18, 0.28, 0], 14: [-0.17, 0.28, 0], 15: [0.2, 0.55, 0], 16: [-0.15, 0.55, 0] })
/** The person's left arm out sideways and bent up; the right swung in front, folded. */
const OUT = pose({ 11: [0.15, 0, 0], 12: [-0.15, 0, 0], 13: [0.4, 0.1, 0], 14: [-0.05, 0.25, -0.05], 15: [0.45, -0.15, 0], 16: [0.1, 0.1, -0.1] })
/** The left hand raised above the shoulder; the right elbow toward the camera (end on). */
const RAISED = pose({ 11: [0.15, 0, 0], 12: [-0.15, 0, 0], 13: [0.3, -0.12, 0], 14: [-0.16, 0.05, -0.28], 15: [0.25, -0.35, 0], 16: [-0.1, 0.0, -0.4] })
/** The left hand just above the shoulder (raised only if it was); the right elbow out of sight. */
const LOWER = pose({ 11: [0.15, 0, 0], 12: [-0.15, 0, 0], 13: [0.35, -0.05, 0], 14: [-0.2, 0.2, 0, 0.2], 15: [0.3, -0.04, 0], 16: [-0.2, 0.4, 0] })

const zip = (files: Record<string, string>): number[] => [...zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))]

/** A folder as Cubism exports it, zipped on a Mac: a deeper model, the shallowest one, a folder entry. */
const ZIPPED = zip({
  '__MACOSX/model/._Top.model3.json': 'x',
  'model/sub/Deep.model3.json': '{"deep":true}',
  'model/Top.model3.json': SETTINGS,
  'model/Top.moc3': 'moc',
})

export default defineVectors({
  net: [
    // Found by URL and set up; then a face moves it (eased, Mirror on and off), lost at once; a
    // face of nothing, an array, words; Params (the ids and numbers in it); Mouth and Look
    // clamped; Zoom, X and Y clamped; the toggles; dt held to 0.1.
    [
      ...loading(URL, { width: 320, height: 240 }),
      ...story([
        { inputs: {}, controls: { url: URL, width: 320, height: 240 } },
        { inputs: { headRotation: { yaw: 20, pitch: -10, roll: 5 }, blendshapes: face }, controls: { url: URL, width: 320, height: 240 }, dt: 1 / 60 },
        { inputs: { headRotation: { yaw: 50, pitch: 40, roll: -45 }, blendshapes: { ...face, jawOpen: 1 } }, controls: { url: URL, width: 320, height: 240 }, dt: 1 / 60 },
        { inputs: { headRotation: { yaw: -12, pitch: 3, roll: 2 }, blendshapes: { eyeBlinkRight: 0.9 } }, controls: { url: URL, width: 320, height: 240, mirror: false, smoothing: 0.9 }, dt: 0.5 },
        { inputs: { headRotation: { yaw: -12 }, blendshapes: {} }, controls: { url: URL, width: 320, height: 240, smoothing: 2 }, dt: 0.02 },
        { inputs: { headRotation: [1, 2], blendshapes: [0.5] }, controls: { url: URL, width: 320, height: 240 } },
        { inputs: { headRotation: { yaw: 'x', pitch: true, roll: 100 }, blendshapes: 'smile' }, controls: { url: URL, width: 320, height: 240, smoothing: -1 }, dt: -1 },
        { inputs: { params: { ParamCheek: 1, '': 2, ParamX: 'no', 10: 3, ParamAngleX: -7 }, mouth: 1.5, lookX: -3, lookY: 0.25 }, controls: { url: URL, width: 320, height: 240 } },
        { inputs: { params: [4, 5], mouth: '0.5', lookX: 'left', lookY: -2 }, controls: { url: URL, width: 320, height: 240, zoom: 0, x: 5, y: -5 } },
        { inputs: { params: 'ParamCheek', mouth: -1 }, controls: { url: URL, width: 320, height: 240, zoom: 100, x: -0.5, y: 0.25, blink: false, breath: false, idle: false } },
        { inputs: {}, controls: { url: URL, width: 320, height: 240, zoom: 'big', blink: 0, breath: '', idle: 1 } },
      ]),
    ],
    // Expressions by name: exact (any case), the only one starting so, two starting so (none, and
    // why), too little Amount, neutral, the Expression input trimmed, the same again (not set
    // again). Motions played: numbered, numbered but its file missing, a group by the start of its
    // name, a group whose only motion is missing, no such motion, none, past the group's end;
    // the note kept until the next Play. A model with files missing says so.
    [
      ...loading(URL),
      ...story([
        { inputs: {}, controls: { url: URL, expression: 'smile' } },
        { inputs: {}, controls: { url: URL, expression: 'Sm' } },
        { inputs: {}, controls: { url: URL, expression: 'SMIR' } },
        { inputs: {}, controls: { url: URL, expression: 'Smirk', amount: 0.05 } },
        { inputs: {}, controls: { url: URL, expression: 'Neutral', amount: 1 } },
        { inputs: { expression: '  Angry ' }, controls: { url: URL, expression: 'Smile' } },
        { inputs: { expression: 'angry', amount: 0.5 }, controls: { url: URL } },
        { inputs: { play: true }, controls: { url: URL, motion: 'TapBody 1' } },
        { inputs: {}, controls: { url: URL, motion: 'tapbody 2' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'tapbody 2' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'tapbody 2' } },
        { inputs: { play: 0 }, controls: { url: URL, motion: ' tap' } },
        { inputs: { play: 1 }, controls: { url: URL, motion: ' tap' } },
        { inputs: {}, controls: { url: URL, motion: 'Wave' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'Wave' } },
        { inputs: { play: false, motion: 'Dance' }, controls: { url: URL } },
        { inputs: { play: true, motion: 'Dance' }, controls: { url: URL } },
        { inputs: {}, controls: { url: URL, motion: '' } },
        { inputs: { play: 'go' }, controls: { url: URL, motion: '' } },
        { inputs: {}, controls: { url: URL, motion: 'TapBody 3' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'TapBody 3' } },
        { inputs: {}, controls: { url: URL, motion: 'Idle 0' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'Idle 0' } },
        { inputs: {}, controls: { url: URL, motion: 'idle' } },
        { inputs: { play: true }, controls: { url: URL, motion: 'idle' } },
        {
          inputs: {},
          controls: { url: 'https://models.test/natori/Natori2.model3.json' },
          net: [{ l2dModel: ['Natori2', { ...NATORI, warnings: ['motion Wave.motion3.json: https://models.test/natori/Wave.motion3.json answered 404', 'pose x'] }] }],
        },
        { inputs: {}, controls: { url: 'https://models.test/natori/Natori2.model3.json' }, net: [{ respond: 1, status: 200, body: SETTINGS }] },
        { inputs: {}, controls: { url: 'https://models.test/natori/Natori2.model3.json' } },
      ]),
    ],
    // Pose moves Natori's arms (mirrored onto his other side, then not): hanging, out and in front,
    // a hand raised (the raised drawing shown, held while the hand is just above the shoulder, let
    // go below), an elbow toward the camera, an elbow out of sight (that arm left to the model),
    // too few landmarks, not an array; a model without the arms moves none.
    [
      ...loading(URL),
      ...story([
        { inputs: { pose: HANGING }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: OUT }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: RAISED }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: LOWER }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: HANGING }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: LOWER }, controls: { url: URL }, dt: 1 / 30 },
        { inputs: { pose: RAISED }, controls: { url: URL, mirror: false }, dt: 1 / 30 },
        { inputs: { pose: OUT.slice(0, 16) }, controls: { url: URL, mirror: false } },
        { inputs: { pose: { 11: 1 } }, controls: { url: URL } },
        {
          inputs: { pose: OUT },
          controls: { url: 'https://models.test/hiyori/Hiyori.model3.json' },
          net: [{ l2dModel: ['Hiyori', { expressions: [], motions: [{ name: 'Idle', count: 1 }], parameters: ['ParamAngleX', ...ARMS.slice(0, 3)] }] }],
        },
        { inputs: { pose: OUT }, controls: { url: 'https://models.test/hiyori/Hiyori.model3.json' }, net: [{ respond: 1, status: 200, body: '{}' }] },
        { inputs: { pose: OUT }, controls: { url: 'https://models.test/hiyori/Hiyori.model3.json' } },
      ]),
    ],
    // Where a model comes from and how it fails: a URL answering 404 (its name decoded, then the
    // error, the model let go of); a fetch that fails; a zip by URL (the shallowest .model3.json,
    // the Mac's folder skipped); a zip with none; bytes that aren't a zip; the renderer refusing
    // the model; the library's file (a zip; one it doesn't have; one that isn't a zip; a 404's
    // body); the URL input over the controls.
    story([
      { inputs: {}, controls: { url: 'https://models.test/a/Hiyori%20Pro.model3.json?v=2#x' } },
      { inputs: {}, controls: { url: 'https://models.test/a/Hiyori%20Pro.model3.json?v=2#x' }, net: [{ respond: 0, status: 404, body: 'Not Found' }] },
      { inputs: {}, controls: { url: 'https://models.test/a/Hiyori%20Pro.model3.json?v=2#x' } },
      { inputs: {}, controls: { url: 'https://models.test/b.model3.json' } },
      { inputs: {}, controls: { url: 'https://models.test/b.model3.json' }, net: [{ fail: 1, error: 'Failed to fetch' }] },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' } },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' }, net: [{ respond: 2, status: 200, bytes: ZIPPED }] },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' } },
      { inputs: {}, controls: { url: 'https://models.test/none.zip' } },
      { inputs: {}, controls: { url: 'https://models.test/none.zip' }, net: [{ respond: 3, status: 200, bytes: zip({ 'readme.txt': 'hi', 'a/b.json': '{}' }) }] },
      { inputs: {}, controls: { url: 'https://models.test/bad.zip' } },
      { inputs: {}, controls: { url: 'https://models.test/bad.zip' }, net: [{ respond: 4, status: 200, body: 'this is no zip at all, just some words' }] },
      { inputs: {}, controls: { url: 'https://models.test/gone.zip' } },
      { inputs: {}, controls: { url: 'https://models.test/gone.zip' }, net: [{ respond: 5, status: 500, body: '' }] },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' }, net: [{ l2dModel: ['Top', { error: "couldn't read Top.moc3 (made with Cubism 5.3 or later, or damaged)" }] }] },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' }, net: [{ respond: 6, status: 200, bytes: ZIPPED }] },
      { inputs: {}, controls: { url: 'https://models.test/m/Model.ZIP?dl=1' } },
      { inputs: {}, controls: { url: '', file: 'model_1' }, net: [{ asset: ['model_1', 'blob:latch/model1'] }, { l2dModel: ['Top', null] }] },
      { inputs: {}, controls: { url: '', file: 'model_1' } },
      { inputs: {}, controls: { url: '', file: 'model_1' }, net: [{ respond: 7, status: 200, bytes: ZIPPED }] },
      { inputs: {}, controls: { url: '', file: 'model_1' } },
      { inputs: {}, controls: { url: '  ', file: 'missing' }, net: [{ asset: ['missing', null] }] },
      { inputs: {}, controls: { url: '  ', file: 'missing' } },
      { inputs: {}, controls: { file: 'text' }, net: [{ asset: ['text', 'blob:latch/text'] }] },
      { inputs: {}, controls: { file: 'text' } },
      { inputs: {}, controls: { file: 'text' }, net: [{ respond: 8, status: 200, body: '{"Version":3}' }] },
      { inputs: {}, controls: { file: 'gone' }, net: [{ asset: ['gone', 'blob:latch/gone'] }] },
      { inputs: {}, controls: { file: 'gone' } },
      { inputs: {}, controls: { file: 'gone' }, net: [{ respond: 9, status: 404, bytes: [0x50, 0x4b] }] },
      { inputs: { url: ' blob:latch/model1 ' }, controls: { file: 'gone' } },
      { inputs: { url: ' blob:latch/model1 ' }, controls: { file: 'gone' }, net: [{ respond: 10, status: 200, bytes: ZIPPED }] },
      { inputs: { url: ' blob:latch/model1 ' }, controls: { file: 7 } },
      { inputs: { url: 4 }, controls: { file: 7 } },
    ]),
    // Switching models: one whose settings arrive after the next was asked for (dropped), one
    // being set up when the next was asked for (dropped); no model (the view let go of, none made
    // while there's nothing to show); one again (a new view).
    story([
      { inputs: {}, controls: { url: 'https://models.test/one.model3.json' }, net: [{ l2dModel: ['one', { expressions: ['A'] }] }, { l2dModel: ['two', { expressions: ['B'] }] }] },
      { inputs: {}, controls: { url: 'https://models.test/two.model3.json' } },
      { inputs: {}, controls: { url: 'https://models.test/two.model3.json' }, net: [{ respond: 0, status: 200, body: '{"one":1}' }] },
      { inputs: {}, controls: { url: 'https://models.test/one.model3.json' }, net: [{ respond: 1, status: 200, body: '{"two":2}' }] },
      { inputs: {}, controls: { url: 'https://models.test/one.model3.json' }, net: [{ respond: 2, status: 200, body: '{"one":1}' }] },
      { inputs: {}, controls: { url: 'https://models.test/one.model3.json' } },
      { inputs: {}, controls: { url: '' } },
      { inputs: {}, controls: { url: '' } },
      { inputs: {}, controls: { url: 'https://models.test/two.model3.json' } },
      { inputs: {}, controls: { url: 'https://models.test/two.model3.json' }, net: [{ respond: 3, status: 200, body: '{"two":2}' }] },
      { inputs: {}, controls: { url: 'https://models.test/two.model3.json' } },
    ]),
    // Stop while the library looks for the file: the load set going still fetches it once told
    // (then sees it's been stopped); the new run asks again.
    story([
      { inputs: {}, controls: { file: 'lib' }, net: [{ asset: ['lib', 'blob:latch/lib'] }, { l2dModel: ['Top', { motions: [{ name: 'Idle', count: 1 }] }] }] },
      { inputs: {}, controls: { file: 'lib' }, stop: true },
      { inputs: {}, controls: { file: 'lib' } },
      { inputs: {}, controls: { file: 'lib' }, net: [{ respond: 1, status: 200, bytes: ZIPPED }] },
      { inputs: {}, controls: { file: 'lib' }, net: [{ respond: 0, status: 200, bytes: ZIPPED }] },
      { inputs: {}, controls: { file: 'lib' } },
    ]),
    // The canvas's size: clamped, rounded, a nothing or a word the default; a new size makes a new
    // view and loads the model again; a view that can't be made says why and isn't tried again
    // until the size changes; Stop and Play make it all again.
    [
      ...loading(URL, { width: 100, height: 5000 }),
      ...story([
        { inputs: {}, controls: { url: URL, width: 100, height: 5000 } },
        { inputs: {}, controls: { url: URL, width: 640.4, height: '360' } },
        { inputs: {}, controls: { url: URL, width: 640.4, height: '360' }, net: [{ respond: 1, status: 200, body: SETTINGS }] },
        { inputs: {}, controls: { url: URL, width: 640.4, height: '360' } },
        { inputs: {}, controls: { url: URL, width: 0, height: 'tall' }, net: [{ l2dViewFail: "WebGL isn't available here" }] },
        { inputs: {}, controls: { url: URL, width: 0, height: 'tall' } },
        { inputs: {}, controls: { url: URL, width: 0, height: 'tall' }, net: [{ l2dViewFail: null }] },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 } },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 }, net: [{ respond: 2, status: 200, body: SETTINGS }] },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 } },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 }, stop: true },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 }, net: [{ respond: 3, status: 200, body: SETTINGS }] },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 }, stop: true },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 } },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 }, net: [{ respond: 4, status: 200, body: SETTINGS }] },
        { inputs: {}, controls: { url: URL, width: 1280, height: 721 } },
      ]),
    ],
  ],
})
