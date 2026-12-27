/** Analyze Image's arithmetic (1.2), pure for tests: summary values from a small RGBA read-back. */

export interface ImageStats {
  /** Average colour, [r, g, b] in 0–1. */
  color: [number, number, number]
  /** Average brightness (Rec. 709 luma), 0–1. */
  brightness: number
  /** The middle of the brightest area, 0–1 from the bottom left (like shader positions). */
  brightestX: number
  brightestY: number
}

/** `data` is w × h RGBA with the bottom row first, as GL reads it. */
export function analyzePixels(data: Uint8Array, w: number, h: number): ImageStats {
  let r = 0
  let g = 0
  let b = 0
  let best = -1
  const n = w * h
  const luma = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const R = data[i * 4] / 255
    const G = data[i * 4 + 1] / 255
    const B = data[i * 4 + 2] / 255
    r += R
    g += G
    b += B
    luma[i] = 0.2126 * R + 0.7152 * G + 0.0722 * B
    if (luma[i] > best) best = luma[i]
  }
  // The centre of every cell within 2% of the brightest: a flat bright area (a lamp, a white
  // shape) reports its middle rather than its first cell in reading order.
  let sx = 0
  let sy = 0
  let count = 0
  for (let i = 0; i < n; i++) {
    if (luma[i] < best - 0.02) continue
    sx += (i % w) + 0.5
    sy += Math.floor(i / w) + 0.5
    count++
  }
  const color: [number, number, number] = [r / n, g / n, b / n]
  return {
    color,
    brightness: 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2],
    brightestX: sx / count / w,
    brightestY: sy / count / h,
  }
}
