/**
 * The GLB without its textures: happy-dom never finishes decoding an image, so a textured model's
 * load would hang here (the skeleton and mesh are what's checked).
 */
export function untextured(glb: Uint8Array): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  const jsonLen = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)))
  delete json.images
  delete json.textures
  delete json.samplers
  for (const m of json.materials ?? []) {
    for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) delete m[k]
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture
      delete m.pbrMetallicRoughness.metallicRoughnessTexture
    }
  }
  let text = JSON.stringify(json)
  while (text.length % 4) text += ' '
  const j = new TextEncoder().encode(text)
  const rest = glb.subarray(20 + jsonLen)
  const out = new Uint8Array(12 + 8 + j.length + rest.length)
  const o = new DataView(out.buffer)
  out.set(glb.subarray(0, 12))
  o.setUint32(8, out.length, true)
  o.setUint32(12, j.length, true)
  o.setUint32(16, 0x4e4f534a, true) // JSON
  out.set(j, 20)
  out.set(rest, 20 + j.length)
  return out
}
