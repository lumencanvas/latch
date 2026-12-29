/**
 * A three.js object as the vector files write it (`{ $three: … }`, see `encodeValue`): its kind and
 * what changes the picture, which a native 3D node must build the same (docs/agents/plans/
 * N9_3D_2026-12-18.md, step 3). Objects are numbered on first sight in a case (`id`), so a node
 * that hands on the object it was given, or two meshes sharing a material, read as such; a later
 * sight of an object already written in the same value is `{ id }` alone.
 *
 * Numbers are written as `encodeValue` writes them. Colours are their linear floats: `Color.set`
 * converts sRGB through `Math.pow`, which V8 takes from the platform's libm, so a replay compares
 * them within the node's ulps. A large array is its length and an FNV-1a hash of its bytes.
 *
 * A geometry made from parameters is described by them, and by what was applied to it since
 * (`applied`, the matrix's elements: `rotateX`, `translate` and the rest go through
 * `applyMatrix4`, which is watched here), so a native node need not build its vertices. One made
 * from shapes (Text 3D's `TextGeometry`, whose parameters are its glyphs' shapes and its font) is
 * described by its attributes, which the native node builds.
 */
import * as THREE from 'three'
import { copyOf, isFakeCanvas, peekOps } from './fakeCanvas'

type Enc = (v: unknown) => unknown

/** What `applyMatrix4` has done to each geometry since it was made: the product, three's way. */
const applied = new WeakMap<object, THREE.Matrix4>()
const applyMatrix4 = THREE.BufferGeometry.prototype.applyMatrix4
THREE.BufferGeometry.prototype.applyMatrix4 = function (this: THREE.BufferGeometry, m: THREE.Matrix4) {
  const before = applied.get(this)
  applied.set(this, before ? m.clone().multiply(before) : m.clone())
  return applyMatrix4.call(this, m)
}

/** Arrays of up to this many numbers are written out; longer ones are hashed. */
const INLINE = 48

const MATERIAL_NUMBERS = [
  'opacity', 'alphaTest', 'roughness', 'metalness', 'emissiveIntensity', 'envMapIntensity', 'clearcoat',
  'clearcoatRoughness', 'transmission', 'thickness', 'ior', 'iridescence', 'sheen', 'sheenRoughness',
  'specularIntensity', 'shininess', 'reflectivity', 'refractionRatio', 'size', 'linewidth', 'rotation',
  'aoMapIntensity', 'normalScale', 'bumpScale', 'displacementScale', 'displacementBias', 'lightMapIntensity',
  'iridescenceIOR', 'anisotropy', 'anisotropyRotation', 'dispersion', 'diffuseRoughness', 'attenuationDistance', 'clearcoatNormalScale',
] as const
const MATERIAL_FLAGS = [
  'transparent', 'wireframe', 'flatShading', 'depthTest', 'depthWrite', 'colorWrite', 'vertexColors',
  'sizeAttenuation', 'toneMapped', 'fog', 'visible', 'dithering', 'premultipliedAlpha', 'alphaToCoverage',
] as const
const MATERIAL_ENUMS = ['side', 'shadowSide', 'blending', 'combine'] as const
const MATERIAL_COLORS = ['color', 'emissive', 'specular', 'specularColor', 'sheenColor', 'attenuationColor'] as const
const MATERIAL_MAPS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'envMap', 'bumpMap',
  'displacementMap', 'lightMap', 'specularMap', 'gradientMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'specularIntensityMap',
  'specularColorMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap', 'diffuseRoughnessMap',
] as const
/** What three-vrm's MToonMaterial has beside three's own fields (a shader material's: its uniforms, read by name). */
const MTOON_NUMBERS = [
  'shadingShiftFactor', 'shadingShiftTextureScale', 'shadingToonyFactor', 'giEqualizationFactor', 'rimLightingMixFactor',
  'parametricRimFresnelPowerFactor', 'parametricRimLiftFactor', 'outlineWidthFactor', 'outlineLightingMixFactor',
  'uvAnimationScrollXSpeedFactor', 'uvAnimationScrollYSpeedFactor', 'uvAnimationRotationSpeedFactor',
  'uvAnimationScrollXOffset', 'uvAnimationScrollYOffset', 'uvAnimationRotationPhase', 'isOutline',
] as const
const MTOON_COLORS = ['shadeColorFactor', 'matcapFactor', 'parametricRimColorFactor', 'outlineColorFactor'] as const
const MTOON_MAPS = [
  'shadeMultiplyTexture', 'shadingShiftTexture', 'matcapTexture', 'rimMultiplyTexture', 'outlineWidthMultiplyTexture',
  'uvAnimationMaskTexture',
] as const
const LIGHT_NUMBERS = ['intensity', 'distance', 'decay', 'angle', 'penumbra', 'width', 'height'] as const
const CAMERA_NUMBERS = ['fov', 'aspect', 'near', 'far', 'zoom', 'focus', 'filmGauge', 'filmOffset', 'left', 'right', 'top', 'bottom'] as const
const TEXTURE_NUMBERS = ['wrapS', 'wrapT', 'magFilter', 'minFilter', 'format', 'type', 'anisotropy', 'rotation', 'mapping'] as const
const TEXTURE_FLAGS = ['flipY', 'generateMipmaps', 'premultiplyAlpha'] as const
const SCENE_NUMBERS = ['backgroundBlurriness', 'backgroundIntensity', 'environmentIntensity'] as const

/** FNV-1a over an array's bytes, as eight hex digits. */
function hashBytes(a: ArrayBufferView): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
  let h = 0x811c9dc5
  for (const b of bytes) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** The bytes of V8's NaN (0x7ff8000000000000), little-endian: how a hash writes every NaN. */
const NAN_BYTES = [0, 0, 0, 0, 0, 0, 0xf8, 0x7f]

/**
 * Floats as a long array hashes them: each on a grid of 2^-20 (about a millionth), `Math.round` of
 * it scaled, -0 as 0, and every NaN as V8's one NaN. V8's `Math.sin` and `Math.cos` aren't the
 * native libm's, so a rotation's quaternion can differ in its last bit, and a matrix element that
 * cancels to ~1e-17 then differs in its bytes; the description is about what's drawn, and nothing
 * drawn differs at a millionth. A NaN keeps its sign through the arithmetic, and the sign is the
 * processor's (x86's NaN from Infinity - Infinity is negative, Arm's positive), so a recording made
 * on one would differ from a replay on the other in bits no JavaScript reads.
 */
function gridded(a: ArrayLike<number>): Uint8Array {
  const out = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = Math.round(a[i] * 1048576) + 0
  const bytes = new Uint8Array(out.buffer)
  for (let i = 0; i < out.length; i++) if (Number.isNaN(out[i])) bytes.set(NAN_BYTES, i * 8)
  return bytes
}

/** Numbers in an array (a typed one or a plain one), written out or hashed (whole numbers exactly). */
export function numbers(a: ArrayLike<number> & Partial<ArrayBufferView>, enc: Enc): unknown {
  if (a.length <= INLINE) return Array.from(a, (x) => enc(x))
  const float = !ArrayBuffer.isView(a) || a instanceof Float32Array || a instanceof Float64Array
  return { length: a.length, hash: hashBytes(float ? gridded(a) : (a as ArrayBufferView)) }
}

/**
 * A clip (`object.animations`, a loaded model's), inline: its tracks' times and values as
 * `numbers` writes them, a bool or string track's values as they are. A track GLTFLoader made
 * for a cubic spline has no interpolation constant (`getInterpolation()` is undefined).
 */
function describeClip(c: THREE.AnimationClip, enc: Enc): unknown {
  return {
    name: c.name,
    duration: enc(c.duration),
    blendMode: c.blendMode,
    tracks: c.tracks.map((t) => ({
      name: t.name,
      type: (t as unknown as { ValueTypeName: string }).ValueTypeName,
      interpolation: t.getInterpolation() ?? null,
      times: numbers(t.times, enc),
      values: ArrayBuffer.isView(t.values)
        ? numbers(t.values, enc)
        : Array.from(t.values as ArrayLike<unknown>, (x) => enc(x)),
    })),
  }
}

const vec = (v: { x: number; y: number; z?: number; w?: number }, enc: Enc) =>
  [v.x, v.y, ...(v.z === undefined ? [] : [v.z]), ...(v.w === undefined ? [] : [v.w])].map((x) => enc(x))
const color = (c: THREE.Color, enc: Enc) => [enc(c.r), enc(c.g), enc(c.b)]

/**
 * A uniform's value: a number or flag, a colour (its linear floats), a vector, a matrix (its
 * elements), a texture (described), null; anything else by its constructor's name. By three's
 * `is…` flags, not `instanceof`: a library can bring its own copy of three (three.quarks' sprite
 * batch makes its `mapTransform` with one, under vitest).
 */
function uniformValue(x: unknown, enc: Enc, d: (o: object) => unknown): unknown {
  if (x === null || x === undefined) return null
  if (typeof x === 'number' || typeof x === 'boolean') return enc(x)
  const t = x as Record<string, unknown>
  if (t.isColor) return color(x as THREE.Color, enc)
  if (t.isVector2 || t.isVector3 || t.isVector4) return vec(x as THREE.Vector4, enc)
  if (t.isMatrix3 || t.isMatrix4) return (x as THREE.Matrix4).elements.map((e) => enc(e))
  if (t.isTexture) return d(x as object)
  if (Array.isArray(x)) return x.map((e) => uniformValue(e, enc, d))
  return { kind: (x as object).constructor.name }
}

/** Numbers and flags `obj` has, of those named. */
function pick(obj: object, names: readonly string[], enc: Enc, into: Record<string, unknown>): void {
  const o = obj as Record<string, unknown>
  for (const k of names) {
    const v = o[k]
    if (typeof v === 'number' || typeof v === 'boolean') into[k] = enc(v)
    else if (v instanceof THREE.Vector2) into[k] = vec(v, enc)
  }
}

/**
 * What `encodeValue` writes as `{ $three: … }` on a wire: scene objects, materials and geometries.
 * A texture on a wire stays as it was (a recorder handle, or opaque); inside a material it is
 * described.
 */
export function isThree(v: object): boolean {
  const t = v as Record<string, unknown>
  return !!(t.isObject3D || t.isMaterial || t.isBufferGeometry)
}

/** Numbers objects per case: `describe` with the same `seen` map across a case's values. */
export class ThreeIds {
  private ids = new WeakMap<object, number>()
  private next = 1
  private worlds = new WeakMap<object, number>()
  private nextWorld = 1
  id(o: object): [number, boolean] {
    const known = this.ids.get(o)
    if (known !== undefined) return [known, false]
    this.ids.set(o, this.next)
    return [this.next++, true]
  }
  /** A Physics World's number, from 1 as they are met (each the frame it is made). */
  world(o: object): number {
    let n = this.worlds.get(o)
    if (n === undefined) this.worlds.set(o, (n = this.nextWorld++))
    return n
  }
}

/**
 * An object's `userData` but for what libraries keep there of their own: a spring centre's inverse
 * (three-vrm), and the parent's matrices themselves (FBXLoader, beside an object's transform).
 */
function ownData(o: THREE.Object3D): Record<string, unknown> {
  const without = (data: Record<string, unknown>, ...own: string[]) => Object.fromEntries(Object.entries(data).filter(([k]) => !own.includes(k)))
  const data = without(o.userData, 'inverseCacheProxy')
  const t = data.transformData as Record<string, unknown> | undefined
  return t ? { ...data, transformData: without(t, 'parentMatrix', 'parentMatrixWorld') } : data
}

/**
 * `v` described. `enc` writes the numbers and anything else (a texture with a recorder handle, an
 * image, userData). `written` holds what this value has already written in full.
 */
export function describeThree(v: object, ids: ThreeIds, enc: Enc, written = new Set<object>()): Record<string, unknown> {
  const t = v as Record<string, unknown>
  if (t.isColor) return { kind: 'Color', rgb: color(v as THREE.Color, enc) }
  const [id] = ids.id(v)
  if (written.has(v)) return { id }
  written.add(v)
  const d = (o: object) => describeThree(o, ids, enc, written)
  const out: Record<string, unknown> = { id }

  if (t.isTexture) {
    const tex = v as THREE.Texture
    out.kind = tex.constructor.name
    const img = tex.image as unknown
    if (tex instanceof THREE.DataTexture) {
      const data = tex.image as { width: number; height: number; data: ArrayLike<number> | null }
      out.size = [data.width, data.height]
      if (data.data) out.data = numbers(data.data, enc)
    } else if (img && isFakeCanvas(img) && copyOf(img) === null) {
      // A canvas drawn for the texture (Points 3D's dot): its size and what was drawn on it.
      out.image = { canvas: [img.width, img.height], ops: peekOps(img).map((op) => op.map((x) => enc(x))) }
    } else if (img) out.image = enc(img)
    pick(tex, TEXTURE_NUMBERS, enc, out)
    pick(tex, TEXTURE_FLAGS, enc, out)
    out.colorSpace = tex.colorSpace
    out.repeat = vec(tex.repeat, enc)
    out.offset = vec(tex.offset, enc)
    out.version = tex.version
    // What a glTF's textures set (written only when set): a name, the UV set (`channel`), its
    // extras, and the matrix a turned KHR_texture_transform sets in place of three's own.
    if (tex.name) out.name = tex.name
    if (tex.channel) out.channel = enc(tex.channel)
    if (Object.keys(tex.userData).length) out.userData = enc(tex.userData)
    if (!tex.matrixAutoUpdate) out.matrix = tex.matrix.elements.map((x) => enc(x))
    return out
  }

  if (t.isFog) {
    const f = v as THREE.Fog & THREE.FogExp2
    out.kind = f.isFogExp2 ? 'FogExp2' : 'Fog'
    out.color = color(f.color, enc)
    if (f.isFogExp2) out.density = enc(f.density)
    else Object.assign(out, { near: enc(f.near), far: enc(f.far) })
    return out
  }

  if (t.isBufferGeometry) {
    const g = v as THREE.BufferGeometry & { parameters?: Record<string, unknown> }
    out.kind = g.type
    if (g.parameters && !('shapes' in g.parameters)) {
      const p: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(g.parameters)) {
        if (x instanceof THREE.Vector2 || x instanceof THREE.Vector3) p[k] = vec(x, enc)
        else if (Array.isArray(x)) p[k] = x.map((e) => (e instanceof THREE.Vector2 || e instanceof THREE.Vector3 ? vec(e, enc) : enc(e)))
        else if (x && typeof x === 'object') p[k] = { kind: (x as object).constructor.name }
        else p[k] = enc(x)
      }
      out.parameters = p
      const m = applied.get(g)
      if (m) out.applied = m.elements.map((x) => enc(x))
    } else {
      const attribute = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
        const attr = a as THREE.BufferAttribute
        return { itemSize: attr.itemSize, count: attr.count, normalized: attr.normalized, array: numbers(attr.array, enc) }
      }
      const attrs: Record<string, unknown> = {}
      for (const [name, a] of Object.entries(g.attributes)) attrs[name] = attribute(a)
      out.attributes = attrs
      if (g.index) out.index = numbers(g.index.array, enc)
      out.drawRange = [g.drawRange.start, enc(g.drawRange.count)]
      // three.quarks' batches draw this many particles of their buffer.
      if ((g as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) out.instanceCount = enc((g as THREE.InstancedBufferGeometry).instanceCount)
      if (g.groups.length) out.groups = g.groups.map((gr) => [gr.start, gr.count, gr.materialIndex ?? 0])
      // Morph targets (a glTF's): each kind's targets, and whether they're offsets.
      if (Object.keys(g.morphAttributes).length) {
        const morphs: Record<string, unknown> = {}
        for (const [name, list] of Object.entries(g.morphAttributes)) morphs[name] = list.map(attribute)
        out.morphAttributes = morphs
        out.morphTargetsRelative = g.morphTargetsRelative
      }
    }
    return out
  }

  if (t.isMaterial) {
    const m = v as THREE.Material & Record<string, unknown>
    out.kind = m.type
    // A glTF's names its materials (written only when set): a script finds one by it.
    if (m.name) out.name = m.name
    pick(m, MATERIAL_NUMBERS, enc, out)
    pick(m, MATERIAL_FLAGS, enc, out)
    pick(m, MATERIAL_ENUMS, enc, out)
    for (const k of MATERIAL_COLORS) if (m[k] instanceof THREE.Color) out[k] = color(m[k], enc)
    for (const k of MATERIAL_MAPS) if (m[k]) out[k] = d(m[k] as object)
    // A shader's own inputs (Depth to 3D's point size and colour, a particle batch's sprite).
    const sm = m as unknown as THREE.ShaderMaterial
    // (written only when it isn't what its kind of material starts with)
    if (sm.forceSinglePass !== !!sm.isShaderMaterial) out.forceSinglePass = sm.forceSinglePass
    const { iridescenceThicknessMinimum: thin, iridescenceThicknessMaximum: thick } = m as unknown as Record<string, unknown>
    if (thin !== undefined && (thin !== 100 || thick !== 400)) out.iridescenceThicknessRange = [enc(thin), enc(thick)]
    if (m.isMToonMaterial) {
      out.kind = 'MToonMaterial'
      pick(m, MTOON_NUMBERS, enc, out)
      out.outlineWidthMode = m.outlineWidthMode
      for (const k of MTOON_COLORS) out[k] = color(m[k] as THREE.Color, enc)
      for (const k of MTOON_MAPS) if (m[k]) out[k] = d(m[k] as object)
    } else if (sm.isShaderMaterial) {
      const u: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(sm.uniforms)) u[k] = uniformValue(x.value, enc, d)
      out.uniforms = u
    }
    return out
  }

  // An Object3D.
  const o = v as THREE.Object3D
  out.kind = o.type
  if (o.name) out.name = o.name
  out.position = vec(o.position, enc)
  out.quaternion = vec(o.quaternion, enc)
  out.scale = vec(o.scale, enc)
  out.visible = o.visible
  out.castShadow = o.castShadow
  out.receiveShadow = o.receiveShadow
  if (o.renderOrder) out.renderOrder = o.renderOrder
  const userData = ownData(o)
  if (Object.keys(userData).length) out.userData = enc(userData)
  if (o.animations.length) out.animations = o.animations.map((c) => describeClip(c, enc))
  const mesh = o as THREE.Mesh
  if (mesh.geometry) out.geometry = d(mesh.geometry)
  if (mesh.material) out.material = Array.isArray(mesh.material) ? mesh.material.map(d) : d(mesh.material)
  const inst = o as THREE.InstancedMesh
  if (inst.isInstancedMesh) {
    out.count = inst.count
    out.instanceMatrix = numbers(inst.instanceMatrix.array, enc)
    if (inst.instanceColor) out.instanceColor = numbers(inst.instanceColor.array, enc)
  }
  // A mesh with morph targets: how much of each, and their names.
  if (mesh.isMesh && mesh.morphTargetInfluences) {
    out.morphTargetInfluences = mesh.morphTargetInfluences.map((x) => enc(x))
    out.morphTargetDictionary = enc(mesh.morphTargetDictionary)
  }
  const skinned = o as THREE.SkinnedMesh
  if (skinned.isSkinnedMesh) {
    out.bindMode = skinned.bindMode
    out.bindMatrix = skinned.bindMatrix.elements.map((x) => enc(x))
  }
  const light = o as THREE.Light & { target?: THREE.Object3D; groundColor?: THREE.Color; shadow?: THREE.LightShadow }
  if (light.isLight) {
    pick(light, LIGHT_NUMBERS, enc, out)
    out.color = color(light.color, enc)
    if (light.groundColor) out.groundColor = color(light.groundColor, enc)
    if (light.target) out.target = vec(light.target.position, enc)
    const s = light.shadow
    if (s) {
      const cam: Record<string, unknown> = {}
      pick(s.camera, CAMERA_NUMBERS, enc, cam)
      out.shadow = { mapSize: vec(s.mapSize, enc), bias: enc(s.bias), normalBias: enc(s.normalBias), radius: enc(s.radius), camera: cam }
    }
  }
  // A Gaussian splat (Spark's SplatMesh): how many, and how it's faded and tinted.
  const splat = o as THREE.Object3D & { numSplats?: unknown; opacity?: unknown; recolor?: unknown }
  if (typeof splat.numSplats === 'number' && splat.recolor instanceof THREE.Color) {
    out.splats = { count: enc(splat.numSplats), opacity: enc(splat.opacity), recolor: color(splat.recolor, enc) }
  }
  if ((o as THREE.Camera).isCamera) pick(o, CAMERA_NUMBERS, enc, out)
  const scene = o as THREE.Scene
  if (scene.isScene) {
    if (scene.background) out.background = d(scene.background)
    if (scene.environment) out.environment = d(scene.environment)
    if (scene.fog) out.fog = d(scene.fog)
    pick(scene, SCENE_NUMBERS, enc, out)
  }
  if (o.children.length) out.children = o.children.map(d)
  // After the children, where its bones are usually written already: the skeleton it's bound to, or
  // the one a USD stage's root has (its clips find their bones there first).
  if (skinned.skeleton) {
    out.skeleton = {
      bones: skinned.skeleton.bones.map(d),
      boneInverses: skinned.skeleton.boneInverses.map((m) => m.elements.map((x) => enc(x))),
    }
  }
  return out
}
