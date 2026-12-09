/**
 * Dithering for BLE thermal printers (Thread C2): pixels → a 1-bit bitmap. The printers' byte
 * languages (ESC/POS, Phomemo, cat, MXW01, YHK, LuckPrinter) are in `printerProtocols.ts`.
 *
 * Pure, DOM-free (operates on RGBA byte arrays), so it's fully unit-testable without a
 * printer or a canvas. The node/adapter handle I/O (image→pixels, chunked BLE writes).
 *
 * Printers are 1-bit: every pixel is black or white. `mono...` converts grayscale to 1-bit
 * (threshold or error-diffusion dithering).
 */

export type DitherMode = 'threshold' | 'floyd' | 'atkinson' | 'ordered'

// ── ESC/POS command bytes ───────────────────────────────────────────────────
/** Rec. 601 luma from an RGBA quad (the eye-weighted grayscale printers assume). */
function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

// 4×4 Bayer matrix (normalized to 0..1) for ordered dithering.
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16))

/**
 * Convert an RGBA image to a 1-bit black/white bitmap (`1` = black), applying the chosen
 * dithering. `threshold` is 0..255 (mid-grey = 128); higher prints more black. Alpha is
 * composited over white (transparent → white → not printed).
 *
 * @returns a `width*height` Uint8Array of 0/1 (row-major).
 */
export function monochrome(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  mode: DitherMode = 'floyd',
  threshold = 128,
): Uint8Array {
  const n = width * height
  // Grayscale buffer (composited over white), 0..255.
  const gray = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]
    gray[i] = luma(r, g, b) * a + 255 * (1 - a)
  }

  const out = new Uint8Array(n)
  const black = (i: number, on: boolean) => { out[i] = on ? 1 : 0 }

  if (mode === 'threshold') {
    for (let i = 0; i < n; i++) black(i, gray[i] < threshold)
    return out
  }
  if (mode === 'ordered') {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        // Bias the threshold by the Bayer cell; scale around the chosen threshold.
        const t = BAYER4[y & 3][x & 3] * 255
        black(i, gray[i] < (threshold - 128) + t)
      }
    }
    return out
  }

  // Error diffusion (Floyd–Steinberg / Atkinson).
  const push = (x: number, y: number, err: number, num: number, den: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return
    gray[y * width + x] += (err * num) / den
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const on = gray[i] < threshold
      black(i, on)
      const err = gray[i] - (on ? 0 : 255) // quantization error (target: 0=black, 255=white)
      if (mode === 'floyd') {
        push(x + 1, y, err, 7, 16)
        push(x - 1, y + 1, err, 3, 16)
        push(x, y + 1, err, 5, 16)
        push(x + 1, y + 1, err, 1, 16)
      } else {
        // Atkinson: diffuse 6/8 of the error to 6 neighbours (crisper, lighter).
        push(x + 1, y, err, 1, 8)
        push(x + 2, y, err, 1, 8)
        push(x - 1, y + 1, err, 1, 8)
        push(x, y + 1, err, 1, 8)
        push(x + 1, y + 1, err, 1, 8)
        push(x, y + 2, err, 1, 8)
      }
    }
  }
  return out
}
