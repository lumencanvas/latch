/**
 * Segment Everything (parity 7.4) on SlimSAM, the model Segment Anything already runs (Apache-2.0;
 * FastSAM, the plan's first pick, is AGPL upstream). SAM's own automatic-mask recipe, pared down: a
 * grid of point prompts on one image embedding; each point's best mask is kept when SAM's predicted
 * IoU and the mask's stability pass; near-duplicates are dropped (mask IoU); what's left is painted
 * into a label map, larger segments first so small ones stay on top.
 *
 * Pure maths on the decoder's 256×256 mask logits (the image sits in their top-left, scaled so its
 * long side fills them), so it runs in the AI worker and in tests.
 */

/** The decoder's low-res mask side. */
export const LOW = 256

export interface SegmentCandidate {
  /** One LOW×LOW mask's logits (> 0 = inside). */
  logits: Float32Array
  /** SAM's predicted IoU for it. */
  score: number
}

export interface SegmentOptions {
  /** SAM's predicted IoU must reach this (0–1). */
  minScore: number
  /** Smallest segment, as a fraction of the image (0–1). */
  minArea: number
  maxSegments: number
  /** Stability: area at logit > +1 over area at logit > −1 (SAM's offset 1). */
  minStability?: number
  /** A candidate overlapping a kept one by more than this (mask IoU) is the same thing. */
  nmsIou?: number
}

export interface KeptSegment {
  logits: Float32Array
  score: number
  /** Pixels on, in the valid LOW-res region. */
  count: number
  /** Inclusive box in valid LOW-res pixels. */
  box: [number, number, number, number]
  bits: Uint8Array
}

/** Point prompts at the centres of an n×n grid, 0–1 image coordinates. */
export function gridPoints(perSide: number): Array<{ x: number; y: number }> {
  const n = Math.max(1, Math.floor(perSide))
  const out: Array<{ x: number; y: number }> = []
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.push({ x: (i + 0.5) / n, y: (j + 0.5) / n })
  return out
}

/** The part of the LOW×LOW mask the image covers, for an image of `width`×`height`. */
export function validRegion(width: number, height: number): { w: number; h: number } {
  const long = Math.max(width, height, 1)
  return {
    w: Math.max(1, Math.min(LOW, Math.round((LOW * width) / long))),
    h: Math.max(1, Math.min(LOW, Math.round((LOW * height) / long))),
  }
}

/** Filter, de-duplicate and cap the candidates. Returned largest first (the painting order). */
export function pickSegments(cands: SegmentCandidate[], vw: number, vh: number, opts: SegmentOptions): KeptSegment[] {
  const minStability = opts.minStability ?? 0.9
  const nmsIou = opts.nmsIou ?? 0.7
  const total = vw * vh
  const passed: KeptSegment[] = []
  for (const c of cands) {
    if (!(c.score >= opts.minScore)) continue
    const bits = new Uint8Array(total)
    let count = 0, hi = 0, lo = 0
    let x0 = vw, y0 = vh, x1 = -1, y1 = -1
    for (let y = 0; y < vh; y++) {
      for (let x = 0; x < vw; x++) {
        const v = c.logits[y * LOW + x]
        if (v > -1) lo++
        if (v > 1) hi++
        if (v > 0) {
          bits[y * vw + x] = 1
          count++
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
      }
    }
    if (count === 0 || count / total < opts.minArea) continue
    if (lo === 0 || hi / lo < minStability) continue
    passed.push({ logits: c.logits, score: c.score, count, box: [x0, y0, x1, y1], bits })
  }

  passed.sort((a, b) => b.score - a.score)
  const kept: KeptSegment[] = []
  for (const s of passed) {
    if (kept.length >= Math.max(0, Math.floor(opts.maxSegments))) break
    if (!kept.some((k) => maskIou(s, k, vw) > nmsIou)) kept.push(s)
  }
  return kept.sort((a, b) => b.count - a.count)
}

function maskIou(a: KeptSegment, b: KeptSegment, vw: number): number {
  const ix0 = Math.max(a.box[0], b.box[0]), iy0 = Math.max(a.box[1], b.box[1])
  const ix1 = Math.min(a.box[2], b.box[2]), iy1 = Math.min(a.box[3], b.box[3])
  if (ix0 > ix1 || iy0 > iy1) return 0
  let inter = 0
  for (let y = iy0; y <= iy1; y++) for (let x = ix0; x <= ix1; x++) inter += a.bits[y * vw + x] & b.bits[y * vw + x]
  return inter / (a.count + b.count - inter)
}

/**
 * Paint the segments into an `outW`×`outH` label map (0 = none, k + 1 = segments[k]), each mask's
 * logits sampled bilinearly as SAM upsamples them; later (smaller) segments paint over earlier ones.
 * Each segment's whole mask comes back too, as a bitset (bit i of byte i >> 3), since the label map
 * hides a segment's parts under the smaller ones painted on top of it.
 */
export function paintLabels(segments: KeptSegment[], vw: number, vh: number, outW: number, outH: number): { labels: Uint8Array; masks: Uint8Array[] } {
  const labels = new Uint8Array(outW * outH)
  const masks: Uint8Array[] = []
  const sx = vw / outW, sy = vh / outH
  segments.forEach((s, k) => {
    const label = Math.min(255, k + 1)
    const bits = new Uint8Array((outW * outH + 7) >> 3)
    masks.push(bits)
    // Only the box (one LOW pixel of margin), in output pixels.
    const ox0 = Math.max(0, Math.floor((s.box[0] - 1) / sx)), ox1 = Math.min(outW - 1, Math.ceil((s.box[2] + 2) / sx))
    const oy0 = Math.max(0, Math.floor((s.box[1] - 1) / sy)), oy1 = Math.min(outH - 1, Math.ceil((s.box[3] + 2) / sy))
    for (let oy = oy0; oy <= oy1; oy++) {
      const v = Math.min(vh - 1, Math.max(0, (oy + 0.5) * sy - 0.5))
      const v0 = Math.floor(v), v1 = Math.min(vh - 1, v0 + 1), fv = v - v0
      for (let ox = ox0; ox <= ox1; ox++) {
        const u = Math.min(vw - 1, Math.max(0, (ox + 0.5) * sx - 0.5))
        const u0 = Math.floor(u), u1 = Math.min(vw - 1, u0 + 1), fu = u - u0
        const L = s.logits
        const top = L[v0 * LOW + u0] * (1 - fu) + L[v0 * LOW + u1] * fu
        const bot = L[v1 * LOW + u0] * (1 - fu) + L[v1 * LOW + u1] * fu
        if (top * (1 - fv) + bot * fv > 0) {
          const i = oy * outW + ox
          labels[i] = label
          bits[i >> 3] |= 1 << (i & 7)
        }
      }
    }
  })
  return { labels, masks }
}

/** Is pixel `i` in a bitset from paintLabels? */
export function maskHas(bits: Uint8Array | undefined, i: number): boolean {
  return !!bits && ((bits[i >> 3] >> (i & 7)) & 1) === 1
}

/** Output size for the label map: the image's, at most `maxSide` on its long side. */
export function labelSize(width: number, height: number, maxSide = 512): { w: number; h: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1))
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) }
}

/**
 * Whether SlimSAM's cached image embedding may be reused: only when asked (same picture) and by the
 * caller that made it (`key`, the node's id). Two Segment nodes share the loaded model; one moving
 * its point must not decode against the other's picture.
 */
export function canReuseEmbedding(cached: { key: string | undefined } | null | undefined, reuse: boolean, key: string | undefined): boolean {
  return reuse && !!cached && cached.key === key
}
