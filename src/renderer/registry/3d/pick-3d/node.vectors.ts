/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { SHAPES_3D } from '../../../../../tests/helpers/grid3d'

/** The grid's camera moved to z = 12, looking down -Z at `shapes3d`. */
const front = { $grid3d: 'camera3d', set: { position: [0, 0, 12], quaternion: [0, 0, 0, 1] } }
const shapes = { $grid3d: 'shapes3d' }
/** Half the view's height a unit away (the camera's fov is 50°). */
const T = Math.tan((25 * Math.PI) / 180)
/** Pick's x and y (0–1, from the bottom) that look at a world point from `front`. */
const aim = ([x, y, z]: number[]) => ({ x: (x / ((12 - z) * T) + 1) / 2, y: (y / ((12 - z) * T) + 1) / 2 })
const plus = (p: number[], d: number[]) => p.map((v, i) => v + (d[i] ?? 0))
/** Points of a line, as the scene places them (its position, then its turn about Z and scale). */
const placed = (name: string, local: number[][], turn = 0, scale = 1) =>
  local.map(([x, y, z]) => plus(SHAPES_3D[name], [scale * (x * Math.cos(turn) - y * Math.sin(turn)), scale * (x * Math.sin(turn) + y * Math.cos(turn)), scale * z]))
const mid = (a: number[], b: number[]) => a.map((v, i) => (v + b[i]) / 2)

/** On each object, beside it, and off it. */
const OFFSETS = [[0, 0], [0.3, 0.2], [-0.35, -0.25], [0.55, 0], [0, -0.7], [0.8, 0.8]]
const onShapes = Object.values(SHAPES_3D).flatMap((p) => OFFSETS.map((d) => aim(plus(p, d))))
// The lines and points: on them, within the 0.05 threshold, and just past it.
const zigzag = placed('Zigzag', [[-0.8, -0.6, 0], [-0.4, 0.6, 0.2], [0, -0.6, 0], [0.4, 0.6, -0.2], [0.8, -0.6, 0]])
const square = placed('Square', [[-0.6, -0.6, 0], [0.6, -0.6, 0], [0.6, 0.6, 0], [-0.6, 0.6, 0]], 0.3)
const dashes = placed('Dashes', [[-0.8, 0, 0], [-0.2, 0, 0], [0.2, -0.5, 0], [0.2, 0.5, 0.3]])
const dots = placed('Dots', [[0, 0, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0.2], [0.5, -0.5, 0], [-0.5, -0.5, -0.2]], 0, 1.5)
const onLines = [
  ...zigzag.slice(1).map((b, i) => mid(zigzag[i], b)),
  ...square.map((a, i) => mid(a, square[(i + 1) % 4])), // the last closes the loop
  mid(dashes[0], dashes[1]), mid(dashes[1], dashes[2]), mid(dashes[2], dashes[3]), // the middle one isn't a segment
  ...dots,
].flatMap((p) => [[0, 0], [0.03, 0], [0, 0.07], [0.12, 0.05]].map((d) => aim(plus(p, d))))

/** A grid of points over the view, `n` a side. */
const sweep = (n: number) => Array.from({ length: n * n }, (_, i) => ({ x: 0.04 + 0.92 * ((i % n) / (n - 1)), y: 0.04 + 0.92 * (Math.floor(i / n) / (n - 1)) }))

export default defineVectors({
  sequences: [
    // Each kind of object, from the front: Changed fires as the point moves on, off and across.
    [...onShapes, ...onLines].map((xy) => ({ inputs: { scene: shapes, camera: front, ...xy }, controls: {} })),
    // An orthographic camera, zoomed; a perspective one zoomed, wide, and with its film offset.
    sweep(9).map((xy) => ({ inputs: { scene: shapes, camera: { $grid3d: 'ortho3d' }, ...xy }, controls: {} })),
    sweep(9).map((xy) => ({ inputs: { scene: shapes, camera: { $grid3d: 'filmcam3d' }, ...xy }, controls: {} })),
    // The grid's scene: the camera moves, the scene is hidden (nothing in it is picked) and shown,
    // a group stands in for the scene, a light for the camera, and then nothing is wired.
    [
      { scene: { $grid3d: 'scene3d' }, camera: { $grid3d: 'camera3d' }, x: 0.55, y: 0.45 },
      { scene: { $grid3d: 'scene3d', set: { visible: false } }, camera: { $grid3d: 'camera3d' }, x: 0.55, y: 0.45 },
      { scene: { $grid3d: 'scene3d', set: { visible: true } }, camera: { $grid3d: 'camera3d', set: { position: [3, 1, 4] } }, x: 0.5, y: 0.5 },
      { scene: { $grid3d: 'scene3d' }, camera: { $grid3d: 'camera3d', set: { position: [0.5, 0, 3] } }, x: 0.5, y: 0.6 },
      { scene: { $grid3d: 'group3d' }, camera: { $grid3d: 'camera3d', set: { position: [0.5, 1, 6] } }, x: 0.5, y: 0.5 },
      { scene: { $grid3d: 'group3d' }, camera: { $grid3d: 'light3d' }, x: 0.5, y: 0.5 },
      { scene: undefined, camera: undefined, x: 0.5, y: 0.5 },
    ].map((inputs) => ({ inputs, controls: {} })),
  ],
})
