/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

/** Node code that leans on the language itself: what QuickJS must do as V8 does. */
const snippets = [
  // Numbers as text, and arithmetic corners.
  'return [0.1 + 0.2, 1e21, 1e-7, -0, 2 ** 53 + 1, (123.456).toFixed(1), (0.000001234).toPrecision(2), (255).toString(16), String(-1e-7)]',
  'return [parseInt("08"), parseFloat("3.14abc"), Number(""), Number(" 12 "), +"0x1f", Math.round(-0.5), Math.max(), Math.min(), 7 % -3, -7 % 3]',
  'return [Math.sin(inputs.a), Math.cos(1), Math.tan(2), Math.exp(3), Math.log(10), Math.pow(1.1, 7.3), Math.atan2(1, 3), Math.hypot(3, 4), Math.sqrt(2), Math.cbrt(27), 2 ** 0.5]',
  // Strings.
  'return ["abc".padStart(6, "-"), "a,b,,c".split(","), " x ".trim(), "Hello".replace(/l/g, "L"), "é€😀".length, [..."é€😀"].length, "abc".at(-1), "x".repeat(3)]',
  'return ["b", "a", "C"].sort().concat([10, 9, 1].sort(), [3, 1, 2].sort((x, y) => x - y))',
  'return JSON.stringify({ b: 1, a: [1, { c: null }], u: undefined, n: NaN, d: -0 })',
  'return JSON.parse(\'{"b":1,"2":2,"a":3,"1":4}\')',
  'return { list: Object.keys({ b: 1, 2: 2, a: 3, 1: 4 }), entries: Object.entries({ x: 1, y: [2] }) }',
  'return /(\\d+)-(\\d+)/.exec("a 12-34 b").slice(0, 3).concat("aXbXc".split(/x/i))',
  'return [typeof inputs.a, typeof inputs.missing, Array.isArray(inputs.b), inputs.c ?? "none", controls.code === undefined]',
  'const o = { get v() { return 42 } }; return o',
  'return [1, 2, 3].map((x) => x * 2).filter((x) => x > 2).reduce((s, x) => s + x, 0)',
  'return new Array(3).fill(0).map((_, i) => i * i)',
  'return [lerp(0, 10, 0.25), clamp(5, 0, 1), map(5, 0, 10, 100, 200), time, deltaTime, frame]',
  'let s = 0; for (const k in { a: 1, b: 2 }) s += k.length; return s',
  'return [Number.MAX_SAFE_INTEGER + 2, 0.1 * 3, 1 / 3, 100 / 3, 2 / 3 * 3, 5e-324, 1.7976931348623157e308 * 10]',
  'return [String(123456789012345680000), String(0.000001), String(1.5e-10), (1e21).toFixed(2), (1.005).toFixed(2), (-1.5).toFixed(0)]',
  // Outputs: several, arrays, nothing.
  'return { x: 1, y: "two", z: [3], result: 9 }',
  'return [inputs.a, inputs.b]',
  'inputs.a',
  'return undefined',
  'return null',
  // Errors.
  'return null.x',
  'return missingName + 1',
  'throw "plain"',
  'throw { message: "obj" }',
  'throw new RangeError("range")',
  'return (',
  'return inputs.a.b.c',
  'return JSON.parse("{bad")',
]

/**
 * A game's canvas, as the holiday flows draw one: an `OffscreenCanvas` made into a texture from a
 * wired one's class, a sprite drawn into it, gradients, curves and text, uploaded each frame. `a`
 * moves the sprite, `b` resizes the canvas, `c` flags the upload twice.
 */
const GAME = `
let S = getState('S')
if (!S) {
  const c = new OffscreenCanvas(64, 32), g = c.getContext('2d')
  const tex = new inputs.d.constructor(c)
  tex.minFilter = tex.magFilter = 1006
  tex.generateMipmaps = false
  const sprite = new OffscreenCanvas(16, 16), sg = sprite.getContext('2d')
  sg.translate(8, 8); sg.fillStyle = '#f00'; sg.beginPath(); sg.arc(0, 0, 6, 0, Math.PI * 2); sg.fill()
  S = { c, g, tex, sprite, sg, n: 0 }
  setState('S', S)
  return { w: c.width, h: c.height, other: c.getContext('webgl'), same: c.getContext('2d') === g, back: g.canvas === c, kind: typeof tex }
}
const g = S.g
S.n++
if (inputs.b) S.c.width = 80
g.clearRect(0, 0, S.c.width, 32)
const lin = g.createLinearGradient(0, 0, 0, 32)
lin.addColorStop(0, '#000'); lin.addColorStop(1, 'rgba(255,255,255,.5)')
g.fillStyle = lin; g.fillRect(0, 0, 64, 32)
if (S.n === 2) { S.sg.fillStyle = 'gold'; S.sg.fillRect(-2, -2, 4, 4) }
g.save(); g.translate(inputs.a, 4); g.rotate(0.3); g.scale(1.5, 1); g.drawImage(S.sprite, -8, -8, 16, 16); g.restore()
g.globalAlpha = 0.62; g.drawImage(S.sprite, 0, 0); g.globalAlpha = 1
g.lineCap = 'round'; g.lineJoin = 'bevel'; g.lineWidth = 3; g.strokeStyle = 'white'
g.beginPath(); g.moveTo(2, 2); g.quadraticCurveTo(10, 30, 20, 2); g.bezierCurveTo(25, 10, 30, 20, 40, 2); g.closePath(); g.stroke()
g.beginPath(); g.ellipse(50, 16, 8, 4, 0.5, 0, Math.PI * 2); g.roundRect(4, 20, 20, 8, 3); g.roundRect(30, 20, 10, 8, [2, 4]); g.fill()
const rad = g.createRadialGradient(32, 16, 1, 32, 16, 12)
rad.addColorStop(0.5, 'gold')
g.fillStyle = rad; g.beginPath(); g.arc(32, 16, 10, 0, 1, true); g.lineTo('40', 16); g.fill()
g.globalCompositeOperation = 'lighter'; g.shadowColor = '#0ff'; g.shadowBlur = 4
g.font = 'bold 12px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
g.fillText('hi', 32, 12); g.strokeText('hi', 32, 12, 20)
g.globalCompositeOperation = 'source-over'; g.shadowBlur = 0
const w = g.measureText('hello').width
S.tex.needsUpdate = true
if (inputs.c) S.tex.needsUpdate = true
return { result: { overlay: S.tex, w, n: S.n, size: [S.c.width, S.c.height], version: S.tex.version, lin } }
`

/** What a canvas refuses, and what it answers. */
const SIZES = `
const out = []
for (const [w, h] of [[10, 5], [0, 0], [2.9, -0.5], [-1, 5], [NaN, 1], [Infinity, 1], [2 ** 53, 1], ['12', '3'], [null, undefined]]) {
  try { const c = new OffscreenCanvas(w, h); out.push([c.width, c.height]) } catch (e) { out.push(e.message) }
}
try { new OffscreenCanvas(5) } catch (e) { out.push(e.message) }
const c = new OffscreenCanvas(4, 4)
try { c.width = -3 } catch (e) { out.push(e.message) }
c.height = 7.8
out.push([c.width, c.height])
return out
`

/**
 * The holiday flows' Village script on a street (grid3d.ts `street3d`): the scene walked once and
 * kept, its bulbs' materials (one per material, a list's each) lit, a window's glow, the snowman
 * hopping and turning (its Euler read from its quaternion, then as set), the train moved, a
 * canvas texture made the background; and what reads back (names, classes, flags, the Euler,
 * the same material twice, a parent, a search, a material with no emissive).
 */
const VILLAGE = `
const scene = inputs.a
let V = getState('V')
if (!V || V.scene !== scene) {
  V = { scene, bulbs: [], windows: [], snowmen: [], train: null, seen: new Set(), names: [], kinds: [] }
  scene.traverse((o) => {
    V.names.push(o.name)
    V.kinds.push([o.type, o.constructor.name, !!o.isMesh, !!o.isObject3D, o.material ? (Array.isArray(o.material) ? o.material.length : o.material.type) : null])
    if (/^snowman/.test(o.name)) V.snowmen.push({ o, y: o.position.y, r: o.rotation.z, x: o.rotation.x })
    if (o.name === 'train') V.train = o
    const m = o.material
    if (!m || V.seen.has(m)) return
    V.seen.add(m)
    for (const x of Array.isArray(m) ? m : [m]) {
      const b = /bulb(\\d)$/.exec(x.name || '')
      if (b) V.bulbs.push({ m: x, i: +b[1], tree: /Festival/.test(x.name) })
      else if (/sugar_glass|Caramel_window/.test(x.name)) V.windows.push(x)
    }
  })
  const c = new OffscreenCanvas(16, 9), g = c.getContext('2d')
  g.fillStyle = '#123'; g.fillRect(0, 0, 16, 9)
  V.sky = new inputs.d.constructor(c)
  V.sky.minFilter = V.sky.magFilter = 1006
  V.sky.generateMipmaps = false
  setState('V', V)
}
const t = time
V.bulbs.forEach(({ m, i, tree }) => { m.emissive.setRGB(1, 0.25 * i, t); m.emissiveIntensity = tree ? 1.5 * t : 0.75 + Math.sin(t + i) })
for (const m of V.windows) m.emissiveIntensity = 0.5 + Math.sin(t * 0.8) * 0.04
// The turn by plain arithmetic: Math.sin is libm's natively, an ulp from V8's at some angles,
// which this nearly cancelling sum would make dozens.
V.snowmen.forEach((s, i) => {
  s.o.position.y = s.y + Math.abs(Math.sin(t * 6 + i)) * 0.35
  s.o.rotation.z = s.r + (t - 1.15) * 0.4
})
if (V.train) V.train.position.x = -75 + t * 5.2
V.sky.needsUpdate = true
if (inputs.b) scene.background = V.sky
const s = V.snowmen[0]
const kids = scene.children
return { result: scene, names: V.names, kinds: V.kinds, bulbs: V.bulbs.length, windows: V.windows.length,
  rot: s ? [s.o.rotation.x, s.o.rotation.y, s.o.rotation.z, s.x, s.r] : null, pos: s ? s.o.position.y : null,
  same: kids[0].material === kids[1].material, parent: kids[0].parent === scene, kidsSame: kids[0] === scene.children[0],
  found: scene.getObjectByName('carriage')?.name ?? null, missing: scene.getObjectByName('nope') ?? null,
  plain: kids[6].material.emissive ?? null, color: kids[2].material.color.r, has: 'emissive' in kids[2].material }
`

const paper = { $texture: 'paper' }

export default defineVectors({
  net: [
    // A game's frames: drawn on, uploaded, its sprite drawn in (taken when it changed), resized,
    // flagged twice; Stop makes new canvases, numbered on.
    [
      { inputs: { d: paper, a: 10 }, controls: { code: GAME }, net: [{ texture: ['paper', 512, 512] }] },
      { inputs: { d: paper, a: 12 }, controls: { code: GAME } },
      { inputs: { d: paper, a: 14 }, controls: { code: GAME } },
      { inputs: { d: paper, a: 16, b: 1 }, controls: { code: GAME } },
      { inputs: { d: paper, a: 18, c: 1 }, controls: { code: GAME } },
      { inputs: { d: paper, a: 20 }, controls: { code: GAME }, stop: true },
      { inputs: { d: paper, a: 22 }, controls: { code: GAME } },
    ],
    [{ inputs: {}, controls: { code: SIZES } }],
    // A Village script on a street; from the third frame the background is its canvas.
    [
      { inputs: { a: { $grid3d: 'street3d' }, d: paper }, controls: { code: VILLAGE }, net: [{ texture: ['paper', 64, 64] }] },
      { inputs: { a: { $grid3d: 'street3d' }, d: paper }, controls: { code: VILLAGE } },
      { inputs: { a: { $grid3d: 'street3d' }, b: 1, d: paper }, controls: { code: VILLAGE } },
      { inputs: { a: { $grid3d: 'street3d' }, b: 1, d: paper }, controls: { code: VILLAGE } },
    ],
  ],
  extra: snippets.map((code) => ({ inputs: { a: 0.5, b: [1, 2], c: null }, controls: { code } })),
  sequences: [
    // State across frames, and what the state holds is the same object.
    steps({ code: 'const n = getState("n", 0) + 1; setState("n", n); const l = getState("l", []); l.push(n); setState("l", l); return { n, l: l.slice() }' }, [{}, {}, {}, {}]),
    // Changing the code recompiles; state survives the change.
    [
      { inputs: { a: 1 }, controls: { code: 'setState("k", inputs.a); return 1' } },
      { inputs: { a: 2 }, controls: { code: 'return getState("k") * 10' } },
      { inputs: { a: 3 }, controls: { code: 'return (' } },
      { inputs: { a: 4 }, controls: { code: 'return getState("k") + inputs.a' } },
    ],
    // Random draws and the clock, through the recorded sources.
    steps({ code: 'return [Math.random(), Math.random() < 2, typeof Date.now(), performance.now() >= 0]' }, [{}, {}, {}]),
  ],
})
