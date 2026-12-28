/**
 * What the Motion node makes of a motion file (`avatar-motion/motions.ts`), recorded for the native
 * port: every format, an avatar's own clips, and files it can't use. Written to
 * `<LATCH_VECTORS>/_motions/motions.json` with the files themselves; latch-nodes' `tests/motions.rs`
 * replays it. Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { buildBoxy } from '../../../scripts/avatar-glb.mjs'
import { loadMotions } from '@/registry/characters/avatar-motion/motions'
import { asciiFbx, binaryFbx } from '../../helpers/fbx'
import { fbxBoxy } from '../../helpers/fbxBoxy'
import { vmd, vrma } from '../../helpers/motionFiles'
import { plainBoxy } from '../../helpers/plainBoxy'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS

const text = (s: string) => new TextEncoder().encode(s)
const turn = (degrees: number, axis: 0 | 1 | 2): [number, number, number, number] => {
  const q: [number, number, number, number] = [0, 0, 0, Math.cos((degrees * Math.PI) / 360)]
  q[axis] = Math.sin((degrees * Math.PI) / 360)
  return q
}

/** Each file: what it's called, and its bytes. */
const FILES: Array<[what: string, name: string | undefined, bytes: Uint8Array]> = [
  ['a VMD: arms, a step by its foot IK, eased', 'dance/wave.vmd', vmd([
    { bone: 'センター', frame: 0 }, { bone: 'センター', frame: 12, at: [1, -0.5, 2], ease: [64, 0, 64, 127] },
    { bone: '上半身', frame: 6, turn: turn(10, 0) },
    { bone: '頭', frame: 0 }, { bone: '頭', frame: 9, turn: turn(-25, 1) },
    { bone: '左腕', frame: 12, turn: turn(50, 2) }, { bone: '左腕', frame: 0, turn: turn(-20, 2) },
    { bone: '左ひじ', frame: 4, turn: turn(70, 1), ease: [0, 90, 30, 127] }, { bone: '左ひじ', frame: 0 },
    { bone: '右腕', frame: 0, turn: turn(15, 2) },
    { bone: '左足ＩＫ', frame: 0 }, { bone: '左足ＩＫ', frame: 12, at: [0.5, 2, 3], turn: turn(20, 0) },
  ])],
  ['a VMD with no name to go by', undefined, vmd([{ bone: '頭', frame: 0 }, { bone: '頭', frame: 3, turn: turn(30, 0) }])],
  ['a VMD cut short', 'short.vmd', text('Vocaloid Motion Data 0002')],
  ['a VRMA', 'moves.final.vrma', vrma()],
  ['a VRMA without its table of bones', 'moves.vrma', vrma({ humanoid: false })],
  ['a VRMA that is still', 'still.vrma', vrma({ clips: false })],
  ['a GLB with two clips', 'boxy.glb', plainBoxy({ clips: true })],
  ['a GLB in centimetres, one clip unnamed', 'boxy.glb', plainBoxy({ clips: true, centimetres: true, edit: (json) => delete json.animations[1].name })],
  ['a VRM with clips of its own', 'boxy.vrm', buildBoxy({ variant: 'vrm', clips: true })],
  ['a GLB without clips', 'boxy.glb', plainBoxy()],
  ['a GLB that is no body', 'pegs.glb', plainBoxy({
    clips: true,
    edit: (json) => (json.nodes as Array<{ name: string }>).forEach((n, i) => (n.name = `Peg ${i}`)),
  })],
  ['an FBX, binary', 'C:\\motions\\wave.fbx', binaryFbx(fbxBoxy())],
  ['an FBX, text', 'wave.fbx', text(asciiFbx(fbxBoxy()))],
  ['an FBX without feet', 'pegs.fbx', binaryFbx(fbxBoxy({ feet: false }))],
  ['something else', 'notes.txt', text('Dear diary')],
  ['something else called a VMD', 'notes.vmd', text('Dear diary')],
]

describe.skipIf(!dir)('motion files', () => {
  it('records what each becomes', async () => {
    const cases = []
    for (const [what, name, bytes] of FILES) {
      const result = await loadMotions(bytes.slice().buffer, name).then(
        (motions) => ({
          motions: motions.map(({ name, duration, motion }) => ({
            name,
            duration: encodeValue(duration),
            times: encodeValue([...motion.times]),
            rotations: Object.entries(motion.rotations).map(([bone, q]) => [bone, encodeValue([...q!])]),
            hips: motion.hips ? encodeValue([...motion.hips]) : null,
          })),
        }),
        (e: Error) => ({ error: e.message }),
      )
      cases.push({ what, name: name ?? null, bytes: Buffer.from(bytes).toString('hex'), ...result })
    }
    // (a fixture that doesn't move would prove nothing)
    expect(cases.filter((c) => 'motions' in c).map((c) => c.what)).toHaveLength(8)
    fs.mkdirSync(path.join(dir!, '_motions'), { recursive: true })
    fs.writeFileSync(path.join(dir!, '_motions/motions.json'), JSON.stringify({ format: VECTOR_FORMAT, cases }))
  })
})
