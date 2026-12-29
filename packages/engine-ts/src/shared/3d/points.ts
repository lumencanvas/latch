/**
 * Point lists for the 3D shape nodes (Line 3D, Lathe 3D): from a wire (numbers in a row, or
 * [x, y, z] / {x, y, z} items) or from a control typed as "x, y, z; x, y, z". Missing
 * coordinates are 0; anything that isn't a number is skipped. Capped so a runaway list can't
 * build a mesh the GPU chokes on.
 */
export const MAX_POINTS = 4096

type Pt = [number, number, number]

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** `dims` = how many numbers make one point in a flat list (2 for a profile, 3 for a path). */
export function parsePoints(value: unknown, dims: 2 | 3): Pt[] {
  const out: Pt[] = []
  const push = (x: unknown, y: unknown, z: unknown) => {
    const px = num(x)
    const py = num(y)
    if (px === null || py === null || out.length >= MAX_POINTS) return
    out.push([px, py, num(z) ?? 0])
  }
  if (typeof value === 'string') {
    for (const part of value.split(/[;\n]+/)) {
      const nums = part.split(/[,\s]+/).filter(Boolean)
      if (nums.length >= 2) push(nums[0], nums[1], nums[2])
    }
    return out
  }
  if (!Array.isArray(value)) return out
  if (value.every((v) => typeof v === 'number')) {
    for (let i = 0; i + dims <= value.length; i += dims) push(value[i], value[i + 1], dims === 3 ? value[i + 2] : 0)
    return out
  }
  for (const item of value) {
    if (Array.isArray(item)) push(item[0], item[1], item[2])
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      push(o.x, o.y, o.z)
    }
  }
  return out
}
