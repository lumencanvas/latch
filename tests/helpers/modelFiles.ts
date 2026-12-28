/**
 * An OBJ, an FBX and a USD with one of most of what three.js's loaders make of them, for 3D Model's
 * stories (src/renderer/registry/3d/gltf-loader/node.vectors.ts).
 */
import { strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { doubles, Id, ints, link, List, n, Named, properties, type FbxNode } from './fbx'
import { png } from './png'

const picture = () => png(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128])

/** Two objects: one of two materials with normals, UVs and a smooth face, one of vertex colours; a line and points. */
export const OBJ = `# a kit
mtllib kit.mtl
o Panel
v -1 0 0
v 1 0 0
v 1 2 0
v -1 2 0
vt 0 0
vt 1 0
vt 1 1
vt 0 1
vn 0 0 1
usemtl red
s 1
f 1/1/1 2/2/1 3/3/1 4/4/1
usemtl blue
s off
f 1//1 3//1 4//1
o Tinted patch
v 0 0 1 1 0 0
v 1 0 1 0 1 0
v 0 1 1 0 0 1
f -3 -2 -1
o Wire
l 1 2 3
g Dots
p 1 2 3 4
`

/** Seconds as an FBX's key times count them. */
const ticks = (s: number) => Math.round(s * 46186158000)
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const at = (x: number, y: number, z: number) => [...IDENTITY.slice(0, 12), x, y, z, 1]

/**
 * A quad and a triangle on two bones, with a morph target and two materials (one with a picture
 * inside the file, one with a picture beside it); a mesh with no material and vertex colours, set
 * off by pivots, a pre-rotation and an odd rotation order; a curve; a camera, a lamp, and a spot
 * aimed at an object; a clip moving a bone, turning a mesh more than half a turn, and morphing.
 */
export function fbx(): FbxNode[] {
  const object = (kind: string, id: number, name: string, type: string, children: FbxNode[], of = kind) => n(kind, [new Id(id), new Named(of, name), type], children)
  const layer = (kind: string, of: string, by: string, to: string, rest: FbxNode[]) =>
    n(kind, [0], [n('Version', [101]), n('Name', [of]), n('MappingInformationType', [by]), n('ReferenceInformationType', [to]), ...rest])
  const curve = (id: number, times: number[], values: number[]) =>
    object('AnimationCurve', id, '', '', [n('KeyVer', [4008]), n('KeyTime', [new List('l', times.map(ticks))]), doubles('KeyValueFloat', values)], 'AnimCurve')
  const cluster = (id: number, indices: number[], weights: number[], where: number[]) =>
    object('Deformer', id, '', 'Cluster', [n('Version', [100]), ints('Indexes', indices), doubles('Weights', weights), doubles('Transform', IDENTITY), doubles('TransformLink', where)], 'SubDeformer')
  const model = (id: number, name: string, type: string, ...ps: Parameters<typeof properties>) => object('Model', id, name, type, [n('Version', [232]), properties(...ps)])

  return [
    n('FBXHeaderExtension', [], [n('FBXHeaderVersion', [1003]), n('FBXVersion', [7400])]),
    n('GlobalSettings', [], [
      n('Version', [1000]),
      properties(['UpAxis', 'int', 1], ['UnitScaleFactor', 'double', 2.5], ['AmbientColor', 'ColorRGB', 0.1, 0.2, 0.3]),
    ]),
    n('Objects', [], [
      object('Geometry', 1, 'Body', 'Mesh', [
        doubles('Vertices', [-1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 2, 0, 0, 3, 0]),
        ints('PolygonVertexIndex', [0, 1, 2, -4, 3, 2, -5]),
        layer('LayerElementNormal', '', 'ByPolygonVertex', 'Direct', [doubles('Normals', new Array(7).fill([0, 0, 1]).flat() as number[])]),
        layer('LayerElementUV', 'map1', 'ByPolygonVertex', 'IndexToDirect', [doubles('UV', [0, 0, 1, 0, 1, 1, 0, 1, 0.5, 0.25]), ints('UVIndex', [0, 1, 2, 3, 3, 2, 4])]),
        layer('LayerElementMaterial', '', 'ByPolygon', 'IndexToDirect', [ints('Materials', [0, 1])]),
      ]),
      object('Geometry', 2, 'Lift', 'Shape', [ints('Indexes', [2, 3]), doubles('Vertices', [0, 0.5, 0, 0, 0.75, 0.125])]),
      object('Geometry', 3, 'Shard', 'Mesh', [
        doubles('Vertices', [0, 0, 0, 1, 0, 0, 0, 1, 0]),
        ints('PolygonVertexIndex', [0, 1, -3]),
        layer('LayerElementColor', '', 'ByVertice', 'Direct', [doubles('Colors', [1, 0, 0, 1, 0, 0.5, 0, 1, 0.25, 0.5, 1, 1])]),
      ]),
      object('Geometry', 4, 'Arc', 'NurbsCurve', [
        n('Order', [3]), n('Dimension', [3]), n('Form', ['Open']), n('Rational', [0]),
        doubles('Points', [0, 0, 0, 1, 1, 2, 0, 1, 2, 0, 0, 1]), doubles('KnotVector', [0, 0, 0, 1, 1, 1]),
      ]),
      model(10, 'Body.001', 'Mesh', ['Lcl Translation', 'Lcl Translation', 0.5, 0, 0], ['GeometricTranslation', 'Vector3D', 0, 0.25, 0]),
      model(11, 'Hip', 'LimbNode', ['Lcl Translation', 'Lcl Translation', 0, 1, 0]),
      model(12, 'Knee joint', 'LimbNode', ['Lcl Translation', 'Lcl Translation', 0, 1, 0], ['Lcl Rotation', 'Lcl Rotation', 0, 0, 30]),
      model(13, 'Shard', 'Mesh',
        ['RotationOrder', 'enum', 4], ['InheritType', 'enum', 1], ['PreRotation', 'Vector3D', -90, 0, 0], ['PostRotation', 'Vector3D', 0, 15, 0],
        ['RotationPivot', 'Vector3D', 0.5, 0, 0], ['ScalingPivot', 'Vector3D', 0, 0.5, 0], ['RotationOffset', 'Vector3D', 0, 0, 0.25],
        ['Lcl Translation', 'Lcl Translation', 3, 1, -2], ['Lcl Rotation', 'Lcl Rotation', 10, 20, 30], ['Lcl Scaling', 'Lcl Scaling', 1, 2, 0.5]),
      model(14, 'Arc', 'NurbsCurve'),
      model(15, 'Eye', 'Camera', ['Lcl Translation', 'Lcl Translation', 0, 2, 10]),
      model(16, 'Bulb', 'Light', ['Lcl Translation', 'Lcl Translation', 1, 4, 1]),
      model(17, 'Beam', 'Light', ['Lcl Translation', 'Lcl Translation', -2, 5, 2], ['LookAtProperty', 'object']),
      model(18, 'Mark', 'Null', ['Lcl Translation', 'Lcl Translation', 0, 1, 0]),
      object('NodeAttribute', 20, 'Eye', 'Camera', [properties(['FieldOfView', 'FieldOfView', 40], ['NearPlane', 'double', 100], ['FarPlane', 'double', 500000])]),
      object('NodeAttribute', 21, 'Bulb', 'Light', [properties(['LightType', 'enum', 0], ['Color', 'Color', 1, 0.5, 0.25], ['Intensity', 'Number', 250], ['CastShadows', 'bool', 1])]),
      object('NodeAttribute', 22, 'Beam', 'Light', [properties(['LightType', 'enum', 2], ['InnerAngle', 'Number', 20], ['OuterAngle', 'Number', 40], ['EnableFarAttenuation', 'bool', 1], ['FarAttenuationEnd', 'Number', 30])]),
      object('Material', 30, 'Paint', '', [
        n('ShadingModel', ['phong']),
        properties(['DiffuseColor', 'Color', 0.8, 0.4, 0.2], ['EmissiveColor', 'Color', 0.1, 0, 0], ['EmissiveFactor', 'Number', 0.5], ['SpecularColor', 'Color', 0.3, 0.3, 0.3], ['Shininess', 'double', 45], ['ReflectionFactor', 'Number', 0.25], ['BumpFactor', 'double', 0.5]),
      ]),
      object('Material', 31, 'Felt', '', [n('ShadingModel', ['lambert']), properties(['DiffuseColor', 'Color', 0.2, 0.6, 0.4], ['TransparencyFactor', 'Number', 0.25])]),
      object('Video', 40, 'inside', 'Clip', [n('Type', ['Clip']), n('Filename', ['C:\\art\\inside.png']), n('RelativeFilename', ['art\\inside.png']), n('Content', [picture()])]),
      object('Video', 41, 'beside', 'Clip', [n('Type', ['Clip']), n('Filename', ['C:\\art\\beside.png']), n('RelativeFilename', ['art\\beside.png'])]),
      object('Texture', 50, 'inside', '', [n('FileName', ['C:\\art\\inside.png']), properties(['WrapModeU', 'enum', 1], ['Scaling', 'Vector3D', 2, 3, 1], ['Translation', 'Vector3D', 0.25, 0.5, 0])]),
      object('Texture', 51, 'beside', '', [n('FileName', ['C:\\art\\beside.png'])]),
      object('Texture', 52, 'bump', '', [n('FileName', ['C:\\art\\inside.png'])]),
      object('Deformer', 60, '', 'Skin', [n('Version', [101])]),
      cluster(61, [0, 1, 2, 3], [1, 1, 0.25, 0.25], at(0, 1, 0)),
      cluster(62, [2, 3, 4], [0.75, 0.75, 1], at(0, 2, 0)),
      object('Deformer', 63, '', 'BlendShape', [n('Version', [100])]),
      object('Deformer', 64, 'Lift', 'BlendShapeChannel', [n('Version', [100]), n('DeformPercent', [50.5]), doubles('FullWeights', [100])], 'SubDeformer'),
      object('Pose', 70, 'Bind', 'BindPose', [n('Type', ['BindPose']), n('NbPoseNodes', [2]),
        n('PoseNode', [], [n('Node', [11]), doubles('Matrix', at(0, 1, 0))]), n('PoseNode', [], [n('Node', [12]), doubles('Matrix', at(0, 2, 0))])]),
      object('AnimationStack', 80, 'Dance', '', [properties(['LocalStop', 'KTime', String(ticks(2))])], 'AnimStack'),
      object('AnimationLayer', 81, 'Base', '', [n('Version', [100])], 'AnimLayer'),
      object('AnimationCurveNode', 82, 'T', '', [properties(['d|X', 'Number', 0])], 'AnimCurveNode'),
      object('AnimationCurveNode', 83, 'R', '', [properties(['d|X', 'Number', 0])], 'AnimCurveNode'),
      object('AnimationCurveNode', 84, 'DeformPercent', '', [properties(['d|DeformPercent', 'Number', 0])], 'AnimCurveNode'),
      curve(85, [0, 1, 2], [0, 0.5, 0]),
      curve(86, [0, 2], [1, 1.5]),
      curve(87, [0, 1, 2], [10, 20, 30]),
      curve(88, [0, 1, 2], [0, 270, -90]),
      curve(89, [0, 0.5, 1], [0, 100, 25]),
    ]),
    n('Connections', [], [
      link(10, 0), link(11, 0), link(12, 11), link(13, 0), link(14, 0), link(15, 0), link(16, 0), link(17, 0), link(18, 0),
      link(1, 10), link(30, 10), link(31, 10), link(3, 13), link(4, 14), link(20, 15), link(21, 16), link(22, 17), link(18, 17, 'LookAtProperty'),
      link(40, 50), link(41, 51), link(40, 52), link(50, 30, 'DiffuseColor'), link(52, 30, 'Bump'), link(51, 31, 'DiffuseColor'),
      link(60, 1), link(61, 60), link(62, 60), link(11, 61), link(12, 62), link(63, 1), link(64, 63), link(2, 64),
      link(81, 80), link(82, 81), link(83, 81), link(84, 81), link(82, 12, 'Lcl Translation'), link(83, 13, 'Lcl Rotation'), link(84, 64, 'DeformPercent'),
      link(85, 82, 'd|X'), link(86, 82, 'd|Y'), link(87, 83, 'd|X'), link(88, 83, 'd|Y'), link(89, 84, 'd|DeformPercent'),
    ]),
  ]
}

/**
 * A stage (`#usda`): a mesh of two materials with a picture each (`pictures`, by name), every shape
 * and light, a camera, a skinned mesh on two joints that a clip bends (one shares its name with a
 * prim before it), and a prim that moves.
 */
export const usda = (pictures: { paint: string; missing: string }) => `#usda 1.0
(
    defaultPrim = "Stage"
    upAxis = "Z"
    metersPerUnit = 0.5
    startTimeCode = 0
    endTimeCode = 24
    timeCodesPerSecond = 24
)

def Xform "Stage"
{
    double3 xformOp:translate.timeSamples = {
        0: (0, 0, 0),
        12: (0, 1, 0),
        24: (0, 0, 0),
    }
    uniform token[] xformOpOrder = ["xformOp:translate"]

    def Mesh "Panel" (
        prepend apiSchemas = ["MaterialBindingAPI"]
    )
    {
        uniform bool doubleSided = 1
        int[] faceVertexCounts = [4, 3]
        int[] faceVertexIndices = [0, 1, 2, 3, 3, 2, 4]
        point3f[] points = [(-1, 0, 0), (1, 0, 0), (1, 2, 0), (-1, 2, 0), (0, 3, 0)]
        normal3f[] normals = [(0, 0, 1), (0, 0, 1), (0, 0, 1), (0, 0, 1), (0, 0, 1)] (
            interpolation = "vertex"
        )
        texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1), (0.5, 0.5)] (
            interpolation = "vertex"
        )
        double3 xformOp:translate = (0.5, 0, 0.25)
        float3 xformOp:rotateXYZ = (10, 20, 30)
        float3 xformOp:scale = (1, 2, 0.5)
        uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateXYZ", "xformOp:scale"]
        rel material:binding = </Stage/Looks/Paint>

        def GeomSubset "one" (
            prepend apiSchemas = ["MaterialBindingAPI"]
        )
        {
            uniform token elementType = "face"
            int[] indices = [0]
            rel material:binding = </Stage/Looks/Paint>
        }
        def GeomSubset "two" (
            prepend apiSchemas = ["MaterialBindingAPI"]
        )
        {
            uniform token elementType = "face"
            int[] indices = [1]
            rel material:binding = </Stage/Looks/Glass>
        }
    }

    def Cube "Box"
    {
        double size = 0.5
        color3f[] primvars:displayColor = [(0.2, 0.4, 0.8)]
        double3 xformOp:translate = (3, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }
    def Sphere "Ball"
    {
        double radius = 0.4
    }
    def Cylinder "Rod"
    {
        uniform token axis = "X"
        double height = 3
        double radius = 0.1
    }
    def Cone "Tip"
    {
        uniform token axis = "Z"
        double height = 1
        double radius = 0.5
    }
    def Capsule "Pill"
    {
        double height = 1
        double radius = 0.25
    }

    def SphereLight "Bulb"
    {
        float inputs:intensity = 3
        color3f inputs:color = (1, 0.8, 0.6)
        bool inputs:enableColorTemperature = 1
        float inputs:colorTemperature = 3200
        double3 xformOp:translate = (0, 4, 0)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }
    def SphereLight "Spot"
    {
        float inputs:intensity = 5
        float shaping:cone:angle = 30
        float shaping:cone:softness = 0.2
    }
    def DistantLight "Sun"
    {
        float inputs:intensity = 2
        float3 xformOp:rotateXYZ = (-45, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:rotateXYZ"]
    }
    def RectLight "Window"
    {
        float inputs:intensity = 4
        float inputs:width = 2
        float inputs:height = 1.5
    }
    def Camera "Eye"
    {
        float2 clippingRange = (0.1, 200)
        float focalLength = 35
        float horizontalAperture = 36
        float verticalAperture = 24
        double3 xformOp:translate = (0, 1, 8)
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }

    def Xform "Knee"
    {
    }
    def SkelRoot "Puppet" (
        prepend apiSchemas = ["SkelBindingAPI"]
    )
    {
        rel skel:skeleton = </Stage/Puppet/Rig>
        def Skeleton "Rig" (
            prepend apiSchemas = ["SkelBindingAPI"]
        )
        {
            uniform token[] joints = ["Hip", "Hip/Knee"]
            uniform matrix4d[] bindTransforms = [((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)), ((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 1, 0, 1))]
            uniform matrix4d[] restTransforms = [((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)), ((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 1, 0, 1))]
            rel skel:animationSource = </Stage/Puppet/Rig/Bend>

            def SkelAnimation "Bend"
            {
                uniform token[] joints = ["Hip", "Hip/Knee"]
                quatf[] rotations.timeSamples = {
                    0: [(1, 0, 0, 0), (1, 0, 0, 0)],
                    24: [(1, 0, 0, 0), (0.7071068, 0, 0, 0.7071068)],
                }
                float3[] translations.timeSamples = {
                    0: [(0, 0, 0), (0, 1, 0)],
                    24: [(0, 0.5, 0), (0, 1, 0)],
                }
                half3[] scales = [(1, 1, 1), (1, 1, 1)]
            }
        }
        def Mesh "Leg" (
            prepend apiSchemas = ["SkelBindingAPI"]
        )
        {
            int[] faceVertexCounts = [3]
            int[] faceVertexIndices = [0, 1, 2]
            point3f[] points = [(-0.5, 0, 0), (0.5, 0, 0), (0, 2, 0)]
            int[] primvars:skel:jointIndices = [0, 0, 1] (
                elementSize = 1
                interpolation = "vertex"
            )
            float[] primvars:skel:jointWeights = [1, 1, 1] (
                elementSize = 1
                interpolation = "vertex"
            )
            matrix4d primvars:skel:geomBindTransform = ((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))
            rel skel:skeleton = </Stage/Puppet/Rig>
        }
    }

    def Scope "Looks"
    {
        def Material "Paint"
        {
            token outputs:surface.connect = </Stage/Looks/Paint/Surface.outputs:surface>
            def Shader "Surface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor.connect = </Stage/Looks/Paint/Tex.outputs:rgb>
                color3f inputs:emissiveColor = (0.1, 0.05, 0)
                float inputs:metallic = 0.25
                float inputs:roughness = 0.4
                float inputs:clearcoat = 0.5
                token outputs:surface
            }
            def Shader "Reader"
            {
                uniform token info:id = "UsdPrimvarReader_float2"
                string inputs:varname = "st"
                float2 outputs:result
            }
            def Shader "Move"
            {
                uniform token info:id = "UsdTransform2d"
                float2 inputs:in.connect = </Stage/Looks/Paint/Reader.outputs:result>
                float inputs:rotation = 15
                float2 inputs:scale = (2, 3)
                float2 inputs:translation = (0.25, 0.5)
                float2 outputs:result
            }
            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @${pictures.paint}@
                float2 inputs:st.connect = </Stage/Looks/Paint/Move.outputs:result>
                token inputs:wrapS = "repeat"
                token inputs:wrapT = "mirror"
                token inputs:sourceColorSpace = "sRGB"
                color3f outputs:rgb
            }
        }
        def Material "Glass"
        {
            token outputs:surface.connect = </Stage/Looks/Glass/Surface.outputs:surface>
            def Shader "Surface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.9, 0.95, 1)
                float inputs:opacity = 0.4
                float inputs:ior = 1.4
                normal3f inputs:normal.connect = </Stage/Looks/Glass/Bumps.outputs:rgb>
                token outputs:surface
            }
            def Shader "Bumps"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @${pictures.missing}@
                token inputs:wrapS = "clamp"
                float4 inputs:scale = (2, 2, 2, 2)
                float4 inputs:bias = (-1, -1, -1, -1)
                float3 outputs:rgb
            }
        }
    }
}
`

/** The stage and its picture in a package, stored as USDZ has them. */
export const usdz = (): Uint8Array =>
  zipSync({ 'stage.usda': strToU8(usda({ paint: 'art/paint.png', missing: 'art/bumps.png' })), 'art/paint.png': picture() }, { level: 0, mtime: new Date(2026, 0, 1) })
