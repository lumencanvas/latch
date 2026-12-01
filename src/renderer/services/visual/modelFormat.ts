/** 3D model file formats the 3D Model node opens (ThreeRenderer.loadModel). A leaf: no three, no renderer. */
export type ModelFormat = 'gltf' | 'obj' | 'fbx' | 'usd'

/** The format a model file is in, from its name ('' when the name doesn't say). */
export function modelFormatOf(name: string): ModelFormat | '' {
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'gltf' || ext === 'glb') return 'gltf'
  if (ext === 'obj') return 'obj'
  if (ext === 'fbx') return 'fbx'
  if (ext === 'usd' || ext === 'usda' || ext === 'usdc' || ext === 'usdz') return 'usd'
  return ''
}
