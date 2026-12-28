// The entry of model_files.js: three.js's own OBJ, FBX and USD loaders, bundled for model_files.rs
// to run in QuickJS, one runtime per file. tests/unit/native/bundles.test.ts builds the bundle
// (`npm run native:bundles`) and fails while the one checked in is out of date.
//
// `read` runs a file through its loader and describes what comes out as the 3D store takes it
// (latch_core::three::describe, tests/helpers/threeDescribe.ts), the arrays marked for the host:
// `{ $numbers }` is written as a description writes them (a long one hashed), `{ $floats }` and
// `{ $list }` whole. The host loads the pictures: each is given with the textures that show it, as
// they are once it has loaded.
import { blobs, Picture, pictures } from './model_files.page.js'
import { BufferGeometry, Color, Euler, Matrix3, Matrix4, Quaternion, Vector2, Vector3, Vector4 } from 'three'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js'

// What a file leaves in `userData` goes by its class's name, which the bundler may change.
for (const [name, c] of Object.entries({ Color, Euler, Matrix3, Matrix4, Quaternion, Vector2, Vector3, Vector4 })) {
  Object.defineProperty(c, 'name', { value: name, configurable: true })
}

// What `applyMatrix4` did to each geometry made from parameters (a USD cylinder's axis).
const applied = new WeakMap()
const applyMatrix4 = BufferGeometry.prototype.applyMatrix4
BufferGeometry.prototype.applyMatrix4 = function (m) {
  const before = applied.get(this)
  applied.set(this, before ? m.clone().multiply(before) : m.clone())
  return applyMatrix4.call(this, m)
}

/** Each loader, as the app runs it (ThreeRenderer.ts `loadModel`): what it makes of a file. */
const LOADERS = {
  obj: (file) => new OBJLoader().parse(file),
  fbx: (file, path) => new FBXLoader().parse(file, path),
  // (Its `onLoad` waits for the pictures, which the host does.)
  usd: (file, path) => new USDLoader().parse(file, path),
}

/** An object's `userData`, but for the parent's matrices FBXLoader keeps beside an object's transform. */
function ownData(o) {
  const data = { ...o.userData }
  if (data.transformData) {
    data.transformData = { ...data.transformData }
    delete data.transformData.parentMatrix
    delete data.transformData.parentMatrixWorld
  }
  return data
}

const vec = (v) => [v.x, v.y, ...(v.z === undefined ? [] : [v.z]), ...(v.w === undefined ? [] : [v.w])]
const color = (c) => [c.r, c.g, c.b]

/** Numbers, flags and pairs `o` has, of those named. */
function pick(o, names, into) {
  for (const k of names) {
    const v = o[k]
    if (typeof v === 'number' || typeof v === 'boolean') into[k] = v
    else if (v instanceof Vector2) into[k] = vec(v)
  }
}

/** Describes objects, numbered as they're met. `fields` names what's described of each kind. */
class Describer {
  ids = new Map()
  /** A light's target that is an object of the file: `[light, target]`, by number. */
  aims = []
  constructor(fields) {
    this.fields = fields
  }

  /** `o` described by `f`, or its number alone once it has been. */
  once(o, f) {
    const known = this.ids.get(o)
    if (known) return { id: known }
    const id = this.ids.size + 1
    this.ids.set(o, id)
    return { id, ...f.call(this, o) }
  }

  texture(t) {
    const out = { kind: 'Texture' }
    pick(t, this.fields.textureNumbers, out)
    pick(t, this.fields.textureFlags, out)
    Object.assign(out, { colorSpace: t.colorSpace, repeat: vec(t.repeat), offset: vec(t.offset), version: t.version })
    if (t.name) out.name = t.name
    if (t.channel) out.channel = t.channel
    if (Object.keys(t.userData).length) out.userData = { ...t.userData }
    if (!t.matrixAutoUpdate) out.matrix = [...t.matrix.elements]
    return out
  }

  material(m) {
    const f = this.fields
    const out = { kind: m.type }
    if (m.name) out.name = m.name
    for (const names of [f.materialNumbers, f.materialFlags, f.materialEnums]) pick(m, names, out)
    for (const k of f.materialColors) if (m[k] instanceof Color) out[k] = color(m[k])
    for (const k of f.materialMaps) if (m[k]) out[k] = this.once(m[k], this.texture)
    return out
  }

  geometry(g) {
    const out = { kind: g.type }
    if (g.parameters) {
      // three's own shape, made again from what it was made from.
      out.parameters = { ...g.parameters }
      const m = applied.get(g)
      if (m) out.applied = [...m.elements]
      return out
    }
    const attribute = (a) => ({ itemSize: a.itemSize, count: a.count, normalized: a.normalized, array: { $numbers: a.array } })
    const buffers = {}
    out.attributes = {}
    for (const [name, a] of Object.entries(g.attributes)) {
      out.attributes[name] = attribute(a)
      buffers[name] = { $floats: a.array }
    }
    if (g.index) {
      out.index = { $numbers: g.index.array }
      buffers.index = { $list: g.index.array }
    }
    out.drawRange = [g.drawRange.start, g.drawRange.count]
    if (g.groups.length) out.groups = g.groups.map((r) => [r.start, r.count, r.materialIndex ?? 0])
    if (Object.keys(g.morphAttributes).length) {
      out.morphAttributes = {}
      buffers.morph = {}
      for (const [name, list] of Object.entries(g.morphAttributes)) {
        out.morphAttributes[name] = list.map(attribute)
        buffers.morph[name] = list.map((a) => ({ $floats: a.array }))
      }
      out.morphTargetsRelative = g.morphTargetsRelative
    }
    out.buffers = buffers
    return out
  }

  clip(c) {
    return {
      name: c.name,
      duration: c.duration,
      blendMode: c.blendMode,
      tracks: c.tracks.map((t) => ({
        name: t.name,
        type: t.ValueTypeName,
        interpolation: t.getInterpolation() ?? null,
        times: { $floats: t.times },
        values: { $floats: t.values },
      })),
    }
  }

  light(o, out) {
    pick(o, this.fields.lightNumbers, out)
    out.color = color(o.color)
    if (o.groundColor) out.groundColor = color(o.groundColor)
    if (o.target) {
      out.target = vec(o.target.position)
      if (o.target.parent) this.aims.push([o, o.target])
    }
    const s = o.shadow
    if (s) {
      const camera = {}
      pick(s.camera, this.fields.cameraNumbers, camera)
      out.shadow = { mapSize: vec(s.mapSize), bias: s.bias, normalBias: s.normalBias, radius: s.radius, camera }
    }
  }

  object(o) {
    const out = { kind: o.type }
    if (o.name) out.name = o.name
    Object.assign(out, {
      position: vec(o.position),
      quaternion: vec(o.quaternion),
      scale: vec(o.scale),
      visible: o.visible,
      castShadow: o.castShadow,
      receiveShadow: o.receiveShadow,
    })
    if (o.renderOrder) out.renderOrder = o.renderOrder
    const userData = ownData(o)
    if (Object.keys(userData).length) out.userData = userData
    if (o.animations.length) out.animations = o.animations.map((c) => this.clip(c))
    if (o.geometry) out.geometry = this.once(o.geometry, this.geometry)
    if (o.material) {
      const material = (m) => this.once(m, this.material)
      out.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material)
    }
    if (o.isMesh && o.morphTargetInfluences) {
      out.morphTargetInfluences = [...o.morphTargetInfluences]
      out.morphTargetDictionary = { ...o.morphTargetDictionary }
    }
    if (o.isSkinnedMesh) {
      out.bindMode = o.bindMode
      out.bindMatrix = [...o.bindMatrix.elements]
    }
    if (o.isLight) this.light(o, out)
    if (o.isCamera) pick(o, this.fields.cameraNumbers, out)
    if (o.children.length) out.children = o.children.map((c) => this.once(c, this.object))
    // A USD stage's root has one too, where its clips find their bones first.
    if (o.skeleton) {
      out.skeleton = {
        bones: o.skeleton.bones.map((b) => this.once(b, this.object)),
        boneInverses: o.skeleton.boneInverses.map((m) => [...m.elements]),
      }
    }
    return out
  }
}

/** `file` (text for an OBJ, else its bytes) read as `format`; `path` is where it was, for its pictures. */
function read(format, file, path, fields) {
  const root = LOADERS[format](file, path)
  // `withShadows`: a model's meshes cast and catch shadows, like the primitives.
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true
  })
  const d = new Describer(fields)
  const scene = d.once(root, d.object)
  const aims = d.aims.map((pair) => pair.map((o) => d.ids.get(o)))
  // The pictures load: what each changes of the textures that show it.
  for (const p of pictures) p.load()
  const shown = new Map(pictures.map((p) => [p, []]))
  for (const [o, id] of d.ids) {
    if (o.isTexture && o.image instanceof Picture) shown.get(o.image).push([id, d.texture(o)])
  }
  return {
    scene,
    aims,
    // An FBX is there before its pictures; a USD waits for them.
    waits: format === 'usd',
    blobs: blobs.map((b) => ({ type: b.type, bytes: new Uint8Array(b.part.buffer ?? b.part, b.part.byteOffset ?? 0, b.part.byteLength) })),
    pictures: pictures.map((p) => ({ url: p.url, crossOrigin: p.crossOrigin, textures: shown.get(p) })),
  }
}

globalThis.__latchModelFiles = { read }
