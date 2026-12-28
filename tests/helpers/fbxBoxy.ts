/**
 * A small character as an FBX, as Mixamo and Blender export them: in centimetres, arms resting in an A
 * pose, `mixamorig:` bones, a skinned body in two materials (Phong and Lambert, their pictures one in
 * the file and one beside it), a face with morph targets, a cape the file stores switched off, a hat
 * with no material, and a clip that waves.
 */
import { doubles, Id, ints, link, List, n, Named, properties, type FbxNode } from './fbx'
import { png } from './png'

type V3 = [number, number, number]

/** A bone, its parent, where it is from it and how it's turned (degrees). */
const BONES: Array<[name: string, parent: string | null, at: V3, turn?: V3]> = [
  ['Hips', null, [0, 92, 0]],
  ['Spine', 'Hips', [0, 10, 0]],
  ['Spine1', 'Spine', [0, 15, 0], [4, 0, 0]],
  ['Neck', 'Spine1', [0, 21, 0]],
  ['Head', 'Neck', [0, 8, 0]],
  ['LeftEye', 'Head', [6, 15, 10], [0, 20, 0]],
  ['RightEye', 'Head', [-6, 15, 10]],
  ['LeftShoulder', 'Spine1', [6, 19, 0]],
  ['LeftArm', 'LeftShoulder', [14, 0, 0], [0, 0, -40]],
  ['LeftForeArm', 'LeftArm', [26, 0, 0]],
  ['LeftHand', 'LeftForeArm', [24, 0, 0]],
  ['RightShoulder', 'Spine1', [-6, 19, 0]],
  ['RightArm', 'RightShoulder', [-14, 0, 0], [0, 0, 40]],
  ['RightForeArm', 'RightArm', [-26, 0, 0]],
  ['RightHand', 'RightForeArm', [-24, 0, 0]],
  ['LeftUpLeg', 'Hips', [10, -4, 0]],
  ['LeftLeg', 'LeftUpLeg', [0, -40, 0]],
  ['LeftFoot', 'LeftLeg', [0, -40, 0]],
  ['LeftToeBase', 'LeftFoot', [0, -6, 12]],
  ['RightUpLeg', 'Hips', [-10, -4, 0]],
  ['RightLeg', 'RightUpLeg', [0, -40, 0]],
  ['RightFoot', 'RightLeg', [0, -40, 0]],
]

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const place = ([x, y, z]: V3) => [...IDENTITY.slice(0, 12), x, y, z, 1]
/** Seconds as an FBX's key times count them. */
const ticks = (s: number) => Math.round(s * 46186158000)

/** An upright quad: its middle, half its width and half its height. */
const quad = ([x, y, z]: V3, w: number, h: number) => [x - w, y - h, z, x + w, y - h, z, x + w, y + h, z, x - w, y + h, z]

/** The file's tree; `bones` false leaves out its feet, so it isn't a body. */
export function fbxBoxy({ feet = true } = {}): FbxNode[] {
  const bones = feet ? BONES : BONES.filter(([name]) => !/Foot|Toe/.test(name))
  const id = (name: string) => 100 + bones.findIndex((b) => b[0] === name)
  // Where each bone binds, near enough: a skin's matrices needn't agree with its bones' rest.
  const world = (name: string): V3 => {
    const [, parent, at] = bones.find((b) => b[0] === name)!
    const p = parent ? world(parent) : [0, 0, 0]
    return [p[0] + at[0], p[1] + at[1], p[2] + at[2]]
  }
  const object = (kind: string, i: number, name: string, type: string, children: FbxNode[], of = kind) => n(kind, [new Id(i), new Named(of, name), type], children)
  const model = (i: number, name: string, type: string, ...ps: Parameters<typeof properties>) => object('Model', i, name, type, [n('Version', [232]), properties(...ps)])
  const layer = (kind: string, by: string, to: string, rest: FbxNode[]) =>
    n(kind, [0], [n('Version', [101]), n('Name', ['']), n('MappingInformationType', [by]), n('ReferenceInformationType', [to]), ...rest])
  const shape = (i: number, name: string, indices: number[], moves: number[]) => object('Geometry', i, name, 'Shape', [ints('Indexes', indices), doubles('Vertices', moves)])
  const channel = (i: number, name: string) => object('Deformer', i, name, 'BlendShapeChannel', [n('Version', [100]), n('DeformPercent', [0.5]), doubles('FullWeights', [100])], 'SubDeformer')
  const cluster = (i: number, indices: number[], weights: number[], bone: string) =>
    object('Deformer', i, '', 'Cluster', [n('Version', [100]), ints('Indexes', indices), doubles('Weights', weights), doubles('Transform', IDENTITY), doubles('TransformLink', place(world(bone)))], 'SubDeformer')
  const curve = (i: number, times: number[], values: number[]) =>
    object('AnimationCurve', i, '', '', [n('KeyVer', [4008]), n('KeyTime', [new List('l', times.map(ticks))]), doubles('KeyValueFloat', values)], 'AnimCurve')
  const uvs = layer('LayerElementUV', 'ByPolygonVertex', 'Direct', [doubles('UV', [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1])])

  return [
    n('FBXHeaderExtension', [], [n('FBXHeaderVersion', [1003]), n('FBXVersion', [7400])]),
    n('GlobalSettings', [], [n('Version', [1000]), properties(['UpAxis', 'int', 1], ['UnitScaleFactor', 'double', 1.5])]),
    n('Objects', [], [
      object('Geometry', 1, 'Body', 'Mesh', [
        doubles('Vertices', [...quad([0, 110, 0], 15, 25), ...quad([0, 160, 0], 12, 12)]),
        ints('PolygonVertexIndex', [0, 1, 2, -4, 4, 5, 6, -8]),
        uvs,
        layer('LayerElementMaterial', 'ByPolygon', 'IndexToDirect', [ints('Materials', [0, 1])]),
      ]),
      object('Geometry', 2, 'Face', 'Mesh', [
        doubles('Vertices', [...quad([6, 161, 12.5], 2.5, 2.5), ...quad([0, 152, 12.5], 4.5, 1)]),
        ints('PolygonVertexIndex', [0, 1, 2, -4, 4, 5, 6, -8]),
      ]),
      object('Geometry', 3, 'Cape', 'Mesh', [doubles('Vertices', quad([0, 100, -12], 20, 40)), ints('PolygonVertexIndex', [0, 1, 2, -4])]),
      object('Geometry', 4, 'Hat', 'Mesh', [doubles('Vertices', quad([0, 0, 0], 15, 2)), ints('PolygonVertexIndex', [0, 1, 2, -4])]),
      shape(5, 'Smile', [4, 5], [-1, 1, 0, 1, 1, 0]),
      shape(6, 'Blink_L', [2, 3], [0, -4.5, 0, 0, -4.5, 0]),
      shape(7, 'eyeLookUpLeft', [0], [0, 0.5, 0]),
      shape(8, 'Eye Look-Up Right', [1], [0, 0.5, 0]),
      ...bones.map(([name, , at, turn]) =>
        model(id(name), `mixamorig:${name}`, 'LimbNode', ['Lcl Translation', 'Lcl Translation', ...at], ...(turn ? [['Lcl Rotation', 'Lcl Rotation', ...turn] as [string, string, ...number[]]] : []))),
      model(10, 'Body', 'Mesh'),
      model(11, 'Face', 'Mesh'),
      model(12, 'Long cape', 'Mesh', ['Visibility', 'Visibility', 0]),
      model(13, 'Hat', 'Mesh', ['Lcl Translation', 'Lcl Translation', 0, 27, 0], ['Show', 'bool', 1]),
      object('Material', 30, 'Skin', '', [
        n('ShadingModel', ['phong']),
        properties(['DiffuseColor', 'Color', 0.9, 0.7, 0.6], ['EmissiveColor', 'Color', 0.1, 0, 0], ['EmissiveFactor', 'Number', 0.5], ['SpecularColor', 'Color', 0.3, 0.3, 0.3], ['Shininess', 'double', 30], ['BumpFactor', 'double', 0.5]),
      ]),
      object('Material', 31, 'Cloth', '', [n('ShadingModel', ['lambert']), properties(['DiffuseColor', 'Color', 0, 0, 0])]),
      object('Video', 40, 'inside', 'Clip', [n('Type', ['Clip']), n('RelativeFilename', ['art\\inside.png']), n('Content', [png(1, 1, [200, 120, 90, 255])])]),
      object('Video', 41, 'beside', 'Clip', [n('Type', ['Clip']), n('RelativeFilename', ['art\\beside.png'])]),
      object('Texture', 50, 'skin', '', [n('FileName', ['C:\\art\\inside.png'])]),
      object('Texture', 51, 'cloth', '', [n('FileName', ['C:\\art\\beside.png'])]),
      object('Texture', 52, 'bump', '', [n('FileName', ['C:\\art\\inside.png'])]),
      object('Deformer', 60, '', 'Skin', [n('Version', [101])]),
      cluster(61, [0, 1, 2, 3], [1, 1, 0.25, 0.25], 'Hips'),
      cluster(62, [2, 3], [0.75, 0.75], 'Spine1'),
      cluster(63, [4, 5, 6, 7], [1, 1, 1, 1], 'Head'),
      object('Deformer', 64, '', 'Skin', [n('Version', [101])]),
      cluster(65, [0, 1, 2, 3, 4, 5, 6, 7], [1, 1, 1, 1, 1, 1, 1, 1], 'Head'),
      object('Deformer', 66, '', 'BlendShape', [n('Version', [100])]),
      channel(70, 'Smile'), channel(71, 'Blink_L'), channel(72, 'eyeLookUpLeft'), channel(73, 'Eye Look-Up Right'),
      object('AnimationStack', 80, 'Wave', '', [properties(['LocalStop', 'KTime', String(ticks(1))])], 'AnimStack'),
      object('AnimationLayer', 81, 'Base', '', [n('Version', [100])], 'AnimLayer'),
      object('AnimationCurveNode', 82, 'R', '', [properties(['d|X', 'Number', 0])], 'AnimCurveNode'),
      curve(83, [0, 0.5, 1], [0, 60, 0]),
    ]),
    n('Connections', [], [
      ...bones.map(([name, parent]) => link(id(name), parent ? id(parent) : 0)),
      link(10, 0), link(11, 0), link(12, 0), link(13, id('Head')),
      link(1, 10), link(2, 11), link(3, 12), link(4, 13),
      link(30, 10), link(31, 10), link(30, 11), link(31, 12),
      link(40, 50), link(41, 51), link(40, 52),
      // The skin's colour is its own alpha, as exporters often leave it.
      link(50, 30, 'DiffuseColor'), link(50, 30, 'TransparentColor'), link(52, 30, 'Bump'), link(51, 31, 'DiffuseColor'),
      link(60, 1), link(61, 60), link(62, 60), link(63, 60), link(id('Hips'), 61), link(id('Spine1'), 62), link(id('Head'), 63),
      link(64, 2), link(65, 64), link(id('Head'), 65),
      link(66, 2), ...[70, 71, 72, 73].flatMap((c, i) => [link(c, 66), link(5 + i, c)]),
      link(81, 80), link(82, 81), link(82, id('RightForeArm'), 'Lcl Rotation'), link(83, 82, 'd|Z'),
    ]),
  ]
}
