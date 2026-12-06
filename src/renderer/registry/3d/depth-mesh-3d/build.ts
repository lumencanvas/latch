/**
 * Depth to 3D's arithmetic, apart from three and the wasm core: the depth map read from Depth
 * Estimation, where the point cloud sits in the scene, and which pixel each point or relief
 * vertex takes its colour from.
 */

/** A depth map: 0 to 1 per pixel, larger nearer (the shape `@hackbuild/depth-mesh` takes). */
export interface DepthMap {
  width: number
  height: number
  data: Float32Array
  /** The array it was read from: a new one means a new depth result. */
  source: unknown
}

/**
 * Depth Estimation's Depth Data (`{ width, height, data }`, 0–255 per pixel, 255 nearest) as 0
 * to 1. Values already 0–1 are taken as they are. Null for anything else.
 */
export function readDepth(v: unknown): DepthMap | null {
  if (!v || typeof v !== 'object') return null
  const { width, height, data } = v as { width?: unknown; height?: unknown; data?: unknown }
  if (typeof width !== 'number' || typeof height !== 'number') return null
  const w = Math.floor(width)
  const h = Math.floor(height)
  if (w < 2 || h < 2) return null
  const arr = data as ArrayLike<number> | null | undefined
  if (!arr || typeof arr.length !== 'number' || arr.length < w * h) return null
  let max = 0
  for (let i = 0; i < w * h; i++) if (arr[i] > max) max = arr[i]
  const k = max > 1 ? 1 / 255 : 1
  const out = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const x = arr[i] * k
    out[i] = x > 0 ? (x < 1 ? x : 1) : 0
  }
  return { width: w, height: h, data: out, source: data }
}

/**
 * The virtual camera a point cloud is unprojected through: points from `near` (1) to `far`
 * (1 + depth), the focal length in pixels for the map's width and the field of view, and the
 * scale that makes the cloud `size` wide halfway back. `zMid` is added to every z so the cloud
 * sits around the origin.
 */
export function cloudFrame(
  width: number,
  fovDeg: number,
  depth: number,
  size: number
): { near: number; far: number; focal: number; zMid: number; scale: number } {
  const fov = (Math.min(150, Math.max(10, fovDeg)) * Math.PI) / 180
  const near = 1
  const far = near + Math.max(0.01, depth)
  const zMid = (near + far) / 2
  const halfTan = Math.tan(fov / 2)
  return {
    near,
    far,
    focal: width / 2 / halfTan,
    zMid,
    scale: Math.max(0.001, size) / (2 * zMid * halfTan),
  }
}

/**
 * Each point's texture coordinate, from its position as the core makes it (a pinhole camera
 * looking down -z with x = (u - w/2) z / f and y = (h/2 - v) z / f, u and v in pixels), so the
 * Color input paints every point with the pixel it came from. Texture v is 1 at the top.
 */
export function cloudUvs(
  positions: Float32Array,
  count: number,
  width: number,
  height: number,
  focal: number
): Float32Array {
  const uv = new Float32Array(count * 2)
  for (let i = 0; i < count; i++) {
    const z = -positions[i * 3 + 2]
    if (!(z > 0)) continue
    const u = width / 2 + (focal * positions[i * 3]) / z
    const v = height / 2 - (focal * positions[i * 3 + 1]) / z
    uv[i * 2] = (u + 0.5) / width
    uv[i * 2 + 1] = 1 - (v + 0.5) / height
  }
  return uv
}

/**
 * Each relief vertex's texture coordinate from where it lies on the grid (the solid is centred,
 * image up on +y), so the walls and the bottom take the edge's colours.
 */
export function reliefUvs(
  positions: Float32Array,
  cols: number,
  rows: number,
  px: number
): Float32Array {
  const w = cols * px
  const h = rows * px
  const n = positions.length / 3
  const uv = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    uv[i * 2] = (positions[i * 3] + w / 2) / w
    uv[i * 2 + 1] = (positions[i * 3 + 1] + h / 2) / h
  }
  return uv
}

/**
 * Each point's colour, 0 to 1 RGB, from an RGBA picture the depth map's size, at the point's
 * texture coordinate: for a coloured PLY.
 */
export function pointColors(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  uv: Float32Array,
  count: number
): Float32Array {
  const out = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const x = Math.min(width - 1, Math.max(0, Math.floor(uv[i * 2] * width)))
    const y = Math.min(height - 1, Math.max(0, Math.floor((1 - uv[i * 2 + 1]) * height)))
    const p = (y * width + x) * 4
    out[i * 3] = rgba[p] / 255
    out[i * 3 + 1] = rgba[p + 1] / 255
    out[i * 3 + 2] = rgba[p + 2] / 255
  }
  return out
}

/** Bytes as a size people read: "840 B", "12 KB", "3.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
