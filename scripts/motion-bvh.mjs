/**
 * "Wave", a small original motion LATCH ships (scripts/make-motion-demo.mjs writes it to
 * public/samples/wave.bvh, CC0): a BVH skeleton with Boxy's proportions in centimetres, facing +Z,
 * T pose at rest; over two seconds, looping, the right arm is up and the forearm waves while the left
 * arm hangs down and the hips sway. Pure: returns the BVH text.
 */

// [name, parent, offset from the parent in cm]; End Sites follow the joints that end a chain.
const JOINTS = [
  ['Hips', null, [0, 0, 0]], // the height is in the position channels, as most files have it
  ['Spine', 'Hips', [0, 10, 0]],
  ['Spine1', 'Spine', [0, 15, 0]],
  ['Neck', 'Spine1', [0, 21, 0]],
  ['Head', 'Neck', [0, 8, 0]],
  ['LeftArm', 'Spine1', [20, 19, 0]],
  ['LeftForeArm', 'LeftArm', [26, 0, 0]],
  ['LeftHand', 'LeftForeArm', [24, 0, 0]],
  ['RightArm', 'Spine1', [-20, 19, 0]],
  ['RightForeArm', 'RightArm', [-26, 0, 0]],
  ['RightHand', 'RightForeArm', [-24, 0, 0]],
  ['LeftUpLeg', 'Hips', [10, -4, 0]],
  ['LeftLeg', 'LeftUpLeg', [0, -40, 0]],
  ['LeftFoot', 'LeftLeg', [0, -40, 0]],
  ['RightUpLeg', 'Hips', [-10, -4, 0]],
  ['RightLeg', 'RightUpLeg', [0, -40, 0]],
  ['RightFoot', 'RightLeg', [0, -40, 0]],
]
const END = { Head: [0, 20, 0], LeftHand: [10, 0, 0], RightHand: [-10, 0, 0], LeftFoot: [0, -5, 12], RightFoot: [0, -5, 12] }

/** Degrees per joint at time t (seconds): [Z, X, Y] rotations, the order the channels list. */
function pose(name, t) {
  const w = Math.sin(t * Math.PI * 2) // one wave a second
  const sway = Math.sin(t * Math.PI) // once over the two seconds
  switch (name) {
    case 'RightArm': return [-100, 0, 0] // up: the arm runs along −X, so −Z turns it toward +Y
    case 'RightForeArm': return [25 * w, 0, 0]
    case 'LeftArm': return [-75, 0, 0] // down
    case 'Spine': return [3 * sway, 0, 0]
    case 'Head': return [-6 * sway, 0, 8 * w]
    default: return [0, 0, 0]
  }
}

/** @param {{ seconds?: number, fps?: number }} [opts] */
export function buildWaveBvh({ seconds = 2, fps = 30 } = {}) {
  const children = (p) => JOINTS.filter(([, parent]) => parent === p)
  const lines = ['HIERARCHY']
  const order = []
  const f = (n) => n.toFixed(4)
  function joint([name, , off], depth, root) {
    const pad = '  '.repeat(depth)
    lines.push(`${pad}${root ? 'ROOT' : 'JOINT'} ${name}`, `${pad}{`, `${pad}  OFFSET ${off.map(f).join(' ')}`)
    lines.push(`${pad}  CHANNELS ${root ? '6 Xposition Yposition Zposition ' : '3 '}Zrotation Xrotation Yrotation`)
    order.push(name)
    for (const c of children(name)) joint(c, depth + 1, false)
    if (END[name]) lines.push(`${pad}  End Site`, `${pad}  {`, `${pad}    OFFSET ${END[name].map(f).join(' ')}`, `${pad}  }`)
    lines.push(`${pad}}`)
  }
  joint(JOINTS[0], 0, true)
  const frames = Math.round(seconds * fps)
  lines.push('MOTION', `Frames: ${frames}`, `Frame Time: ${f(1 / fps)}`)
  for (let i = 0; i < frames; i++) {
    const t = i / fps
    const values = []
    for (const name of order) {
      if (name === 'Hips') values.push(2 * Math.sin(t * Math.PI), 92, 0) // a little sway, in cm
      values.push(...pose(name, t))
    }
    lines.push(values.map(f).join(' '))
  }
  return `${lines.join('\n')}\n`
}
