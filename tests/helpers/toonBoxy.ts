/**
 * Boxy in the materials the VRMs people make come in: MToon with every texture, outlines, moving
 * UVs and see-through parts, beside a standard and an unlit one; and faces that recolour them and
 * slide their textures. Its parts keep Boxy's shapes, which have no UVs: this is what the loader
 * makes of the file, not how it's drawn (tests/pixels/three.ts draws MToon).
 */
import { buildBoxy } from '../../scripts/avatar-glb.mjs'
import { png } from './png'
import { editGlb, type Gltf } from './richBoxy'

const uri = (bytes: Uint8Array) => `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`
const dot = (r: number, g: number, b: number) => png(1, 1, [r, g, b, 255])

const mtoon = (more: Gltf, specVersion = '1.0') => ({ VRMC_materials_mtoon: { specVersion, ...more } })
const moved = (more: Gltf) => ({ extensions: { KHR_texture_transform: more } })

/** By glTF material: 0 Body, 1 Skin, 2 Shoes, 3 Eyes, 4 Mouth, 5 Hat, 6 Antenna. */
function materials(json: Gltf): void {
  json.images = [
    ...[[200, 40, 40], [40, 200, 40], [40, 40, 200], [120, 120, 250], [90, 90, 90]].map(([r, g, b]) => ({ uri: uri(dot(r, g, b)), mimeType: 'image/png' })),
    { uri: uri(new TextEncoder().encode('not a picture')), mimeType: 'image/png' },
  ]
  json.samplers = [{ magFilter: 9728, wrapS: 33071 }]
  json.textures = [{ source: 0 }, { source: 1, sampler: 0 }, { source: 2 }, { source: 3 }, { source: 4 }, { source: 5 }]
  const [body, skin, shoes, eyes, mouth, hat, antenna] = json.materials as Gltf[]

  Object.assign(body.pbrMetallicRoughness, { baseColorTexture: { index: 0, ...moved({ offset: [0.25, 0], scale: [0.5, 2] }) }, metallicRoughnessTexture: { index: 4 } })
  Object.assign(body, {
    alphaMode: 'MASK',
    alphaCutoff: 0.3,
    normalTexture: { index: 3, scale: 0.7 },
    occlusionTexture: { index: 4, strength: 0.5 },
    emissiveFactor: [0.1, 0.2, 0.3],
    emissiveTexture: { index: 2, texCoord: 1 },
    extensions: {
      KHR_materials_unlit: {},
      ...mtoon({
        shadeColorFactor: [0.4, 0.1, 0.2],
        shadeMultiplyTexture: { index: 1 },
        shadingShiftFactor: -0.1,
        shadingShiftTexture: { index: 4, scale: 0.6 },
        shadingToonyFactor: 0.8,
        giEqualizationFactor: 0.5,
        matcapFactor: [0.5, 0.6, 0.7],
        matcapTexture: { index: 2 },
        parametricRimColorFactor: [0.2, 0.3, 0.4],
        rimMultiplyTexture: { index: 1, ...moved({ rotation: 0.5, scale: [2, 2] }) },
        rimLightingMixFactor: 0.3,
        parametricRimFresnelPowerFactor: 4,
        parametricRimLiftFactor: 0.1,
        outlineWidthMode: 'worldCoordinates',
        outlineWidthFactor: 0.004,
        // Also the shading shift's (a colour there, a number here), moved for this one.
        outlineWidthMultiplyTexture: { index: 4, ...moved({ offset: [0.1, 0.2] }) },
        outlineColorFactor: [0.05, 0.02, 0.01],
        outlineLightingMixFactor: 0.4,
        uvAnimationMaskTexture: { index: 3 },
        uvAnimationScrollXSpeedFactor: 0.2,
        uvAnimationScrollYSpeedFactor: -0.3,
        uvAnimationRotationSpeedFactor: 0.7,
        renderQueueOffsetNumber: -2,
      }),
    },
  })
  Object.assign(skin, {
    alphaMode: 'BLEND',
    doubleSided: true,
    extensions: mtoon({ transparentWithZWrite: true, renderQueueOffsetNumber: 3, matcapTexture: { index: 5 }, outlineWidthMode: 'screenCoordinates', outlineWidthFactor: 0.01, shadeMultiplyTexture: { index: 0 } }, '1.0-beta'),
  })
  shoes.extensions = mtoon({ shadeColorFactor: [1, 0, 0] }, '2.0')
  Object.assign(eyes, {
    alphaMode: 'BLEND',
    extensions: { VRMC_materials_hdr_emissiveMultiplier: { emissiveMultiplier: 4 }, ...mtoon({ outlineWidthMode: 'worldCoordinates', outlineWidthFactor: 0, uvAnimationRotationSpeedFactor: 0.5 }) },
  })
  // A black colour under a picture, which LATCH puts right.
  Object.assign(mouth, {
    pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], baseColorTexture: { index: 1 } },
    emissiveFactor: [0.5, 0.5, 0],
    extensions: { VRMC_materials_hdr_emissiveMultiplier: { emissiveMultiplier: 2.5 } },
  })
  Object.assign(hat, { extensions: { KHR_materials_unlit: {}, VRMC_materials_hdr_emissiveMultiplier: { emissiveMultiplier: 9 } } })
  Object.assign(hat.pbrMetallicRoughness, { baseColorTexture: { index: 2 } })
  delete antenna.name
  antenna.extensions = mtoon({ outlineWidthMode: 'worldCoordinates', outlineWidthFactor: 0.002 })
}

/** The bytes of a `.vrm` (1.0) of toon materials. */
export function toonBoxy(edit?: (json: Gltf) => void): Uint8Array {
  return editGlb(buildBoxy({ variant: 'vrm' }), (json) => {
    json.extensionsUsed.push('KHR_materials_unlit')
    materials(json)
    // The antenna's shape again on another mesh: one geometry, which each outline divides.
    const nodes = json.nodes as Gltf[]
    const antenna = (json.meshes as Gltf[]).findIndex((m) => m.name === 'Antenna')
    json.meshes.push({ ...json.meshes[antenna], name: 'Antenna twin' })
    nodes.push({ name: 'Antenna twin', mesh: json.meshes.length - 1, skin: 0 })
    nodes.find((n) => n.name === 'Boxy')!.children.push(nodes.length - 1)

    const color = (material: number, type: string, targetValue: number[]) => ({ material, type, targetValue })
    const slide = (material: number, more: Gltf) => ({ material, ...more })
    Object.assign(json.extensions.VRMC_vrm.expressions.preset, {
      angry: {
        materialColorBinds: [
          color(0, 'color', [1, 0.5, 0, 0.5]), color(0, 'emissionColor', [1, 0, 0, 1]), color(0, 'shadeColor', [0, 0, 0, 1]),
          color(0, 'matcapColor', [1, 1, 1, 1]), color(0, 'rimColor', [0, 1, 0, 1]), color(0, 'outlineColor', [1, 0, 1, 1]),
          color(2, 'emissionColor', [0.2, 0.1, 0]), color(2, 'rimColor', [1, 1, 1, 0.5]), color(5, 'color', [0, 0, 0, 0]),
          color(6, 'color', [0.1, 0.2, 0.3, 1]), color(99, 'color', [1, 1, 1, 1]),
        ],
        textureTransformBinds: [slide(0, { scale: [1, 1], offset: [0.5, 0.25] }), slide(4, { offset: [0.5, 0] }), slide(5, { scale: [2, 2] })],
      },
      relaxed: {
        materialColorBinds: [color(0, 'color', [0, 0, 1, 1])],
        textureTransformBinds: [slide(0, { offset: [0, 0.5] }), slide(2, { offset: [1, 1] })],
      },
    })
    edit?.(json)
  })
}
