/**
 * Boxy as a VRM 0.x (scripts/avatar-glb.mjs's `vrm0`, which faces the other way), with what the ones
 * people make carry: its materials as Unity's shader properties, faces that recolour and slide them,
 * eyes that look, and spring bones with colliders, by the format's older names.
 */
import { buildBoxy } from '../../scripts/avatar-glb.mjs'
import { png } from './png'
import { editGlb, type Gltf } from './richBoxy'

const picture = (r: number, g: number, b: number) => ({ uri: `data:image/png;base64,${btoa(String.fromCharCode(...png(1, 1, [r, g, b, 255])))}`, mimeType: 'image/png' })

/** By glTF material: 0 Body, 1 Skin, 2 Shoes, 3 Eyes, 4 Mouth, 5 Hat, 6 Antenna. */
const SHADERS: Gltf[] = [
  {
    name: 'Body',
    shader: 'VRM/MToon',
    renderQueue: 2450,
    keywordMap: { _ALPHATEST_ON: true },
    floatProperties: {
      _Cutoff: 0.4, _BumpScale: 0.7, _ShadeShift: -0.2, _ShadeToony: 0.8, _IndirectLightIntensity: 0.3, _RimLightingMix: 0.5, _RimFresnelPower: 4, _RimLift: 0.1,
      _OutlineWidthMode: 1, _OutlineWidth: 0.4, _OutlineColorMode: 1, _OutlineLightingMix: 0.6, _UvAnimScrollX: 0.2, _UvAnimScrollY: 0.3, _UvAnimRotation: 0.5, _CullMode: 0, _ZWrite: 1,
    },
    vectorProperties: { _Color: [0.8, 0.5, 0.4, 0.9], _ShadeColor: [0.5, 0.2, 0.3, 1], _EmissionColor: [0.1, 0.2, 0, 1], _RimColor: [0.2, 0.3, 0.4, 1], _OutlineColor: [0.1, 0, 0.2, 1], _MainTex: [0.25, 0.5, 2, 0.5] },
    textureProperties: { _MainTex: 0, _ShadeTexture: 1, _BumpMap: 2, _EmissionMap: 1, _SphereAdd: 2, _RimTexture: 0, _OutlineWidthTexture: 1, _UvAnimMaskTexture: 2 },
  },
  // See-through, one step behind the next; its defaults everywhere else.
  { name: 'Skin', shader: 'VRM/MToon', renderQueue: 2999, keywordMap: { _ALPHABLEND_ON: true }, floatProperties: { _OutlineWidthMode: 2, _OutlineWidth: 0.5, _IndirectLightIntensity: 0 }, vectorProperties: {}, textureProperties: { _MainTex: 1 } },
  { name: 'Shoes', shader: 'VRM/UnlitTransparent', renderQueue: 3000, vectorProperties: { _Color: [1, 1, 1, 0.5], _MainTex: [0, 0, 1, 1] }, textureProperties: { _MainTex: 0 } },
  { name: 'Eyes', shader: 'VRM/UnlitTransparentZWrite', renderQueue: 2501 },
  { name: 'Mouth', shader: 'VRM/UnlitCutout', floatProperties: { _Cutoff: 0.25 }, textureProperties: { _MainTex: 2 } },
  { name: 'Hat', shader: 'VRM_USE_GLTFSHADER' },
  { name: 'Antenna', shader: 'VRM/MToon', renderQueue: 2502, keywordMap: { _ALPHABLEND_ON: true }, floatProperties: { _ZWrite: 1, _OutlineWidthMode: 7 } },
]

export interface OldBoxy {
  /** How its eyes look: by their bones, or by expressions. */
  lookAt?: 'Bone' | 'BlendShape'
  /** `meta.licenseName`. */
  licence?: string
}

/** The bytes of a `.vrm` (0.x). */
export function oldBoxy({ lookAt = 'Bone', licence }: OldBoxy = {}): Uint8Array {
  return editGlb(buildBoxy({ variant: 'vrm0', clips: true }), (json) => {
    const nodes = json.nodes as Gltf[]
    const node = (name: string) => nodes.findIndex((n) => n.name === name)
    const add = (parent: string, name: string, translation: number[], more: Gltf = {}) => {
      nodes.push({ name, translation, ...more })
      ;(nodes[node(parent)].children ??= []).push(nodes.length - 1)
    }
    add('head', 'leftEye', [-0.06, 0.15, -0.1], { rotation: [0, 0.6, 0, 0.8] })
    add('head', 'rightEye', [0.06, 0.15, -0.1])
    add('hips', 'tail1', [0, 0, 0.1], { rotation: [0.6, 0, 0, 0.8] })
    add('tail1', 'tail2', [0, 0.02, 0.2])
    add('tail2', 'tailTip', [0, 0, 0.2])
    add('leftHand', 'leftThumb', [-0.03, 0, -0.02])
    // A second pair of eyes on another node: a face moves both.
    nodes.push({ ...nodes[node('Eyes')], name: 'Eyes again' })
    nodes[node('Boxy')].children.push(nodes.length - 1)

    json.images = [picture(200, 40, 40), picture(40, 200, 40), picture(120, 120, 250)]
    json.textures = json.images.map((_: unknown, source: number) => ({ source }))
    json.materials[5].extensions = { KHR_materials_unlit: {} }
    json.extensionsUsed.push('KHR_materials_unlit')

    const vrm = json.extensions.VRM
    vrm.materialProperties = SHADERS
    if (licence !== undefined) vrm.meta.licenseName = licence
    const bone = (bone: string, node: number) => ({ bone, node })
    vrm.humanoid.humanBones.push(bone('leftEye', node('leftEye')), bone('rightEye', node('rightEye')), bone('leftThumbProximal', node('leftThumb')), bone('jaw', -1), bone('head', node('neck')))

    const eyes = (json.meshes as Gltf[]).findIndex((m) => m.name === 'Eyes')
    const value = (materialName: string, propertyName: string, targetValue: number[]) => ({ materialName, propertyName, targetValue })
    vrm.blendShapeMaster.blendShapeGroups.push(
      { name: 'Look up', presetName: 'lookup', binds: [{ mesh: eyes, index: 0, weight: 25 }], isBinary: false },
      {
        name: 'Angry',
        presetName: 'angry',
        isBinary: true,
        binds: [{ mesh: eyes, index: 9, weight: 100 }, { mesh: 99, index: 0, weight: 100 }, { mesh: eyes, index: 1 }],
        materialValues: [
          value('Body', '_Color', [1, 0.2, 0, 0.5]), value('Body', '_ShadeColor', [0, 0, 0, 1]), value('Body', '_RimColor', [0, 1, 0, 1]), value('Body', '_OutlineColor', [1, 0, 1, 1]),
          value('Body', '_EmissionColor', [1, 0, 0]), value('Body', '_MainTex_ST', [1, 0.5, 0.5, 0.25]), value('Shoes', '_Color', [0, 0, 1, 1]), value('Hat', '_Color', [0, 0, 0, 1]),
          value('Body', '_Cutoff', [1]), value('Nobody', '_Color', [1, 1, 1, 1]),
        ],
      },
      { name: 'Angry too', presetName: 'angry', binds: [] },
      { name: 'Wink', presetName: 'unknown', binds: [{ mesh: eyes, index: 2, weight: 100 }] },
      { presetName: 'unknown', binds: [] },
    )
    Object.assign(vrm.firstPerson, { lookAtTypeName: lookAt, lookAtHorizontalInner: { curve: [0, 0, 0, 1, 1, 1, 1, 0], xRange: 60, yRange: 12 } })
    const down = { stiffiness: 0.4, gravityPower: 0.4, gravityDir: { x: 0.2, y: -1, z: 0 }, dragForce: 0.2, hitRadius: 0.02 }
    vrm.secondaryAnimation = {
      boneGroups: [
        { comment: 'Tail', ...down, center: -1, bones: [node('tail1')], colliderGroups: [0, 7] },
        { comment: 'Antenna', ...down, gravityDir: { x: 1, y: 0 }, center: node('chest'), bones: [node('antenna1'), 999], colliderGroups: [1, 0] },
        { comment: 'Nothing' },
      ],
      colliderGroups: [
        { node: node('hips'), colliders: [{ offset: { x: 0, y: -0.1, z: -0.3 }, radius: 0.15 }, { radius: 0.05 }] },
        { node: node('antenna2'), colliders: [{ offset: { x: 0.05, y: 0.1, z: 0 }, radius: 0.06 }] },
        { node: 999, colliders: [{ radius: 1 }] },
      ],
    }
  })
}
