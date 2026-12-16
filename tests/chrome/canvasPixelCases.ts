/**
 * Pictures drawn on a 2D canvas, recorded in Chrome by `canvasPixels.ts` into
 * `native/defs/canvas-pixels/`, which `native/crates/latch-canvas` is checked on. Each case is the
 * calls a node makes, written as recordings log them (`tests/helpers/fakeCanvas.ts`): `['fillRect',
 * x, y, w, h]`, `['set', 'lineWidth', 2]`, `['drawImage', 'grad', x, y, w, h]` for one of the case's
 * images. Grouped by what each shows. Values must survive JSON (no NaN: the native unit tests cover
 * what isn't finite). Text is drawn in the machine's fonts: the pictures were taken on macOS, and
 * the text cases are checked there (`canvasTextCases.ts` measures it).
 */
import { MONO, SANS, SERIF } from './canvasTextCases'

export type CanvasOp = [string, ...unknown[]]

/** A source picture, made in the page as the overlays make theirs (`putImageData` on a canvas). */
export interface PixelImage {
  width: number
  height: number
  /**
   * gradient: red across, green down, opaque. checker: 2-pixel red and blue cells. alpha: a disc
   * fading out. card: a test card for scaling filters, opaque: a grey ramp down the left half and,
   * on the right, black and white bands of 1-, 2-, 3- and 5-pixel checkers and one-pixel lines.
   */
  kind: 'gradient' | 'checker' | 'alpha' | 'card'
}

export interface PixelCase {
  name: string
  width: number
  height: number
  images?: Record<string, PixelImage>
  ops: CanvasOp[]
}

const W = 320
const H = 240
const set = (prop: string, v: unknown): CanvasOp => ['set', prop, v]
const TAU = Math.PI * 2
const dot = (x: number, y: number, r: number): CanvasOp[] => [['beginPath'], ['arc', x, y, r, 0, TAU], ['fill']]
const line = (pts: Array<[number, number]>): CanvasOp[] => [['beginPath'], ['moveTo', ...pts[0]], ...pts.slice(1).map((p): CanvasOp => ['lineTo', ...p]), ['stroke']]
const box = (bg = '#203040'): CanvasOp[] => [set('fillStyle', bg), ['fillRect', 0, 0, W, H]]

/** A destination the operators act on: a translucent blue square and an opaque magenta disc. */
const dest: CanvasOp[] = [set('fillStyle', 'rgba(0,80,255,0.6)'), ['fillRect', 40, 40, 160, 120], set('fillStyle', '#ff00ff'), ...dot(200, 140, 60)]
const OPERATORS = [
  'source-over', 'source-in', 'source-out', 'source-atop', 'destination-over', 'destination-in', 'destination-out',
  'destination-atop', 'lighter', 'copy', 'xor', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge',
  'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
]

const skeleton: Array<[number, number]> = [[60, 200], [90, 140], [130, 120], [170, 150.5], [210.25, 110.75], [260, 60]]

/** The printer's compositing at `w` × `h` from `card`, at a smoothing quality (or none). */
function printerImage(name: string, card: PixelImage, w: number, h: number, quality: string | null): PixelCase {
  const smoothing: CanvasOp[] = quality === null ? [set('imageSmoothingEnabled', false)] : [set('imageSmoothingEnabled', true), set('imageSmoothingQuality', quality)]
  return { name, width: w, height: h, images: { card }, ops: [set('fillStyle', '#fff'), ['fillRect', 0, 0, w, h], ...smoothing, ['drawImage', 'card', 0, 0, w, h]] }
}

/** `renderText`'s picture: `lines` black on white in `${px}px monospace`, top-aligned, padded 8. */
function printerText(name: string, px: number, lines: string[]): PixelCase {
  const lineH = Math.round(px * 1.35)
  const h = Math.max(lineH, lines.length * lineH + 16)
  return {
    name, width: 384, height: h, ops: [
      set('fillStyle', '#fff'), ['fillRect', 0, 0, 384, h], set('fillStyle', '#000'), set('font', `${px}px monospace`), set('textBaseline', 'top'),
      ...lines.map((l, i): CanvasOp => ['fillText', l, 8, 8 + i * lineH]),
    ],
  }
}

function printerCases(): PixelCase[] {
  const card = (width: number, height: number): PixelImage => ({ width, height, kind: 'card' })
  return [
    printerImage('printer-shrink-high', card(512, 512), 384, 384, 'high'),
    printerImage('printer-shrink-medium', card(512, 512), 384, 384, 'medium'),
    printerImage('printer-shrink-low', card(512, 512), 384, 384, 'low'),
    printerImage('printer-far-high', card(1280, 720), 384, 216, 'high'),
    printerImage('printer-far-medium', card(1280, 720), 384, 216, 'medium'),
    printerImage('printer-grow-high', card(160, 120), 384, 288, 'high'),
    printerImage('printer-grow-medium', card(160, 120), 384, 288, 'medium'),
    printerImage('printer-grow-low', card(160, 120), 384, 288, 'low'),
    printerImage('printer-grow-none', card(160, 120), 384, 288, null),
    printerText('text-printer', 24, ['THERMAL PRINT No. 042', 'the quick brown fox', 'jumps over 13 lazy dogs']),
    printerText('text-printer-small', 10, ['tiny receipt text, 10px monospace: 0123456789 !?#']),
  ]
}

export const CANVAS_PIXEL_CASES: PixelCase[] = [
  // Rectangles: whole and fractional edges, a negative extent, a sliver, nothing for no area.
  {
    name: 'fill-rects', width: W, height: H, ops: [
      set('fillStyle', '#00ffcc'), ['fillRect', 10, 10, 100, 60],
      set('fillStyle', 'rgba(255,0,255,0.5)'), ['fillRect', 60.5, 40.25, 100.4, 50.7],
      set('fillStyle', '#ffff00'), ['fillRect', 200, 200, -50, -40], ['fillRect', 250.3, 20.7, 0.4, 80], ['fillRect', 10, 100, 0, 50],
      set('fillStyle', 'hsl(210 40% 60%)'), ['fillRect', 280.75, 150.5, 30, 30],
    ],
  },
  {
    name: 'stroke-rects', width: W, height: H, ops: [
      set('strokeStyle', '#ffffff'), ['strokeRect', 10, 10, 60, 40], ['strokeRect', 80.5, 10.5, 60, 40],
      set('lineWidth', 1.5), set('strokeStyle', '#00ffcc'), ['strokeRect', 150, 10, 60, 40],
      set('lineWidth', 2.5), set('strokeStyle', '#ff00ff'), ['strokeRect', 220.25, 10.75, 60, 40],
      set('lineWidth', 4), set('strokeStyle', '#ffff00'), ['strokeRect', 20, 80, 120, 70], ['strokeRect', 170, 80, 0, 70], ['strokeRect', 200, 120, 80, 0], ['strokeRect', 300, 200, 0, 0],
      set('lineWidth', 0), set('lineWidth', -2), set('strokeStyle', 'rgba(255,255,255,0.18)'), ['strokeRect', 40, 170, 200, 50],
    ],
  },
  // Paths: polylines with sharp turns (miter joins up to the limit), subpaths, closing.
  { name: 'polyline', width: W, height: H, ops: [...box('#000'), set('strokeStyle', '#00ffcc'), set('lineWidth', 2), ...line(skeleton), set('lineWidth', 1), set('strokeStyle', '#ffffff'), ...line([[20, 20], [300, 30], [20, 40], [300, 50]])] },
  {
    name: 'miter-joins', width: W, height: H, ops: [
      set('strokeStyle', '#ffff00'), set('lineWidth', 8), ...line([[20, 200], [60, 40], [100, 200]]), ...line([[130, 200], [150, 40], [170, 200]]),
      ...line([[200, 200], [205, 40], [210, 200]]), set('lineWidth', 12), ...line([[240, 60], [300, 120], [240, 180]]),
    ],
  },
  {
    name: 'close-path', width: W, height: H, ops: [
      set('strokeStyle', '#00e5ff'), set('lineWidth', 6),
      ['beginPath'], ['moveTo', 30, 200], ['lineTo', 90, 40], ['lineTo', 150, 200], ['closePath'], ['stroke'],
      ['beginPath'], ['moveTo', 180, 200], ['lineTo', 240, 40], ['lineTo', 300, 200], ['stroke'],
      ['beginPath'], ['moveTo', 20, 20], ['closePath'], ['lineTo', 60, 30], ['stroke'],
    ],
  },
  {
    name: 'fill-nonzero', width: W, height: H, ops: [
      set('fillStyle', '#ff7f50'), ['beginPath'], ['moveTo', 160, 20], ['lineTo', 220, 220], ['lineTo', 60, 90], ['lineTo', 260, 90], ['lineTo', 100, 220], ['closePath'], ['fill'],
      set('fillStyle', 'rgba(0,255,0,0.5)'), ['beginPath'], ['rect', 10, 10, 60, 60], ['rect', 30, 30, 60, 60], ['fill'],
    ],
  },
  {
    name: 'rect-path', width: W, height: H, ops: [
      set('fillStyle', '#3cb371'), set('strokeStyle', '#ffffff'), set('lineWidth', 3),
      ['beginPath'], ['rect', 40.5, 40.5, 100, 80], ['lineTo', 250, 200], ['fill'], ['stroke'],
      ['beginPath'], ['rect', 200, 30, -60, 50], ['stroke'],
    ],
  },
  // Arcs: Tracking Overlay's dots, part circles, the rest of the way round, connecting lines.
  {
    name: 'dots', width: W, height: H, ops: [
      ...box('#000'), set('fillStyle', '#ff00ff'),
      ...[[20, 20], [40.5, 20.5], [60.25, 20.75], [80.6, 21.3]].flatMap(([x, y]) => dot(x, y, 4)),
      set('fillStyle', '#00ffcc'), ...[[20, 50], [40.5, 50.5], [60.25, 50.75], [80.6, 51.3]].flatMap(([x, y]) => dot(x, y, 2.5)),
      set('fillStyle', '#ffffff'), ...dot(200, 120, 60), ...dot(300.5, 200.5, 0.5),
    ],
  },
  {
    name: 'arcs', width: W, height: H, ops: [
      set('strokeStyle', '#ffffff'), set('lineWidth', 3),
      ['beginPath'], ['arc', 60, 60, 40, 0, Math.PI], ['stroke'],
      ['beginPath'], ['arc', 160, 60, 40, Math.PI, 0], ['stroke'],
      ['beginPath'], ['arc', 260, 60, 40, 0, 3 * Math.PI], ['stroke'],
      ['beginPath'], ['moveTo', 10, 180], ['arc', 80, 180, 30, Math.PI / 4, Math.PI * 1.75], ['lineTo', 150, 220], ['stroke'],
      ['beginPath'], ['arc', 220, 170, 40, TAU, 0], ['arc', 220, 170, 20, 1, 1], ['stroke'],
    ],
  },
  // globalAlpha, and values a setter refuses.
  {
    name: 'global-alpha', width: W, height: H, ops: [
      ...box(), set('globalAlpha', 0.35), set('strokeStyle', '#ffff00'), set('lineWidth', 4), ...line(skeleton),
      set('globalAlpha', 2), set('fillStyle', '#ffffff'), ['fillRect', 20, 20, 80, 40],
      set('globalAlpha', 0.7), set('fillStyle', 'rgba(255,0,0,0.5)'), ['fillRect', 60, 40, 80, 40],
      set('globalAlpha', 0), ['fillRect', 200, 20, 80, 80],
    ],
  },
  // Shadows: the overlays' glows, small and large blurs, colours with alpha, shapes off the canvas.
  { name: 'shadow-rect', width: W, height: H, ops: [...box('#000'), set('shadowColor', '#00e5ff'), set('shadowBlur', 14), set('fillStyle', '#ffffff'), ['fillRect', 100, 80, 120, 80]] },
  { name: 'shadow-stroke', width: W, height: H, ops: [...box('#000'), set('shadowColor', '#00ffcc'), set('shadowBlur', 12), set('strokeStyle', '#00ffcc'), set('lineWidth', 2.5), ...line(skeleton)] },
  { name: 'shadow-dots', width: W, height: H, ops: [...box('#000'), set('shadowColor', '#ffff00'), set('shadowBlur', 16), set('fillStyle', '#ffff00'), ...dot(80, 120, 4), ...dot(160.5, 120.5, 2.5), ...dot(240, 120, 20)] },
  { name: 'shadow-small', width: W, height: H, ops: [set('shadowColor', '#ff00ff'), set('shadowBlur', 2.88), set('fillStyle', '#ffffff'), ['fillRect', 40, 40, 80, 60], set('shadowBlur', 4.32), ['fillRect', 180, 40, 80, 60], set('shadowBlur', 0.18), ['fillRect', 40, 140, 80, 60], set('shadowBlur', 1), ['fillRect', 180, 140, 80, 60]] },
  { name: 'shadow-large', width: W, height: H, ops: [set('shadowColor', '#00e5ff'), set('shadowBlur', 36), set('fillStyle', '#ffffff'), ['fillRect', 60, 60, 60, 60], set('shadowBlur', 108), ['fillRect', 200, 100, 60, 60]] },
  { name: 'shadow-alpha', width: W, height: H, ops: [...box('#ffffff'), set('shadowColor', 'rgba(255,0,0,0.5)'), set('shadowBlur', 20), set('fillStyle', 'rgba(0,0,255,0.5)'), ['fillRect', 80, 60, 160, 120]] },
  { name: 'shadow-huge', width: W, height: H, ops: [set('shadowColor', '#00e5ff'), set('shadowBlur', 119999999999999980000), set('fillStyle', '#ffffff'), ['fillRect', 100, 80, 120, 80]] },
  { name: 'shadow-off-canvas', width: W, height: H, ops: [set('shadowColor', '#ff00ff'), set('shadowBlur', 24), set('fillStyle', '#ffffff'), ['fillRect', -100, 60, 110, 80], ['fillRect', 300, 220, 100, 100]] },
  { name: 'shadow-transparent', width: W, height: H, ops: [set('shadowColor', 'transparent'), set('shadowBlur', 24), set('fillStyle', '#ffffff'), ['fillRect', 100, 80, 120, 80], set('shadowColor', '#ff0000'), set('shadowBlur', 0), ['fillRect', 20, 20, 40, 40]] },
  // State: save and restore, a resize resetting everything, clearRect.
  {
    name: 'save-restore', width: W, height: H, ops: [
      set('fillStyle', '#ff0000'), ['save'], set('fillStyle', '#00ff00'), set('shadowColor', '#0000ff'), set('shadowBlur', 10), ['save'],
      set('fillStyle', '#ffff00'), ['fillRect', 20, 20, 60, 60], ['restore'], ['fillRect', 100, 20, 60, 60], ['restore'], ['fillRect', 180, 20, 60, 60],
      ['restore'], ['fillRect', 260, 20, 40, 60],
    ],
  },
  { name: 'resize', width: W, height: H, ops: [set('fillStyle', '#ff0000'), set('lineWidth', 9), ['fillRect', 0, 0, W, H], ['moveTo', 10, 10], ['width', W], ['lineTo', 200, 200], ['stroke'], ['fillRect', 20, 20, 40, 40]] },
  { name: 'clear-rect', width: W, height: H, ops: [...box('#00ffcc'), ['clearRect', 10.5, 10.5, 100, 50], ['clearRect', 150, 100, 100, 80], ['clearRect', 300, 200, -40, -60], set('globalAlpha', 0.2), ['clearRect', 20, 150, 60, 60]] },
  // Every compositing operator, over the same destination.
  ...OPERATORS.map((op): PixelCase => ({
    name: `composite-${op}`, width: W, height: H,
    ops: [...dest, set('globalCompositeOperation', op), set('fillStyle', 'rgba(255,200,0,0.75)'), ['fillRect', 120, 80, 160, 120]],
  })),
  // Images: 1:1 (as the overlays draw their source), scaled up and down, translucent, flipped
  // extents, with a shadow.
  { name: 'image-1to1', width: W, height: H, images: { grad: { width: W, height: H, kind: 'gradient' } }, ops: [['drawImage', 'grad', 0, 0, W, H]] },
  { name: 'image-scaled', width: W, height: H, images: { grad: { width: 160, height: 120, kind: 'gradient' }, cells: { width: 16, height: 12, kind: 'checker' } }, ops: [['drawImage', 'cells', 0, 0, 160, 120], ['drawImage', 'grad', 170, 10, 140, 100], ['drawImage', 'cells', 20, 150, 8, 6], ['drawImage', 'grad', 160, 130, 160, 110]] },
  // Far smaller (a blob tracker's thumbnail): sampled without mipmaps, as 'low' smoothing is.
  { name: 'image-shrunk', width: W, height: H, images: { cam: { width: W, height: H, kind: 'gradient' }, cells: { width: 64, height: 48, kind: 'checker' } }, ops: [['drawImage', 'cam', 0, 0, 40, 30], ['drawImage', 'cells', 60, 0, 16, 12], ['drawImage', 'cells', 100, 0, 21, 17]] },
  // Edges at no whole pixel, which no node draws (they draw at 0, 0 and whole sizes).
  { name: 'image-fractional', width: W, height: H, images: { grad: { width: 160, height: 120, kind: 'gradient' } }, ops: [['drawImage', 'grad', 170.5, 10.25, 140, 100], ['drawImage', 'grad', 20.3, 120.7, 100.2, 80.6]] },
  { name: 'image-alpha', width: W, height: H, images: { disc: { width: 100, height: 100, kind: 'alpha' } }, ops: [...box(), ['drawImage', 'disc', 20, 20, 100, 100], set('globalAlpha', 0.5), ['drawImage', 'disc', 160, 40, 140, 140]] },
  { name: 'image-negative', width: W, height: H, images: { grad: { width: 100, height: 80, kind: 'gradient' } }, ops: [['drawImage', 'grad', 150, 100, -100, -80], ['drawImage', 'grad', 300, 130, -100, 80]] },
  { name: 'image-shadow', width: W, height: H, images: { disc: { width: 100, height: 100, kind: 'alpha' } }, ops: [set('shadowColor', '#00e5ff'), set('shadowBlur', 14), ['drawImage', 'disc', 100, 60, 100, 100]] },
  // A Tracking Overlay frame: the camera, dimmed, a neon skeleton, its joints, a box.
  {
    name: 'overlay-frame', width: W, height: H, images: { cam: { width: W, height: H, kind: 'gradient' } }, ops: [
      ['drawImage', 'cam', 0, 0, W, H], set('fillStyle', 'rgba(0,0,0,0.5)'), ['fillRect', 0, 0, W, H],
      ['save'], set('strokeStyle', '#00ffcc'), set('shadowColor', '#00ffcc'), set('shadowBlur', 14), set('lineWidth', 2.5), ...line(skeleton), ['restore'],
      set('fillStyle', '#ff00ff'), ...skeleton.flatMap(([x, y], i) => dot(x, y, i === 5 ? 4 : 2.5)),
      ['save'], set('strokeStyle', '#ffff00'), set('globalAlpha', 0.35), set('lineWidth', 1.5), ['strokeRect', 50.5, 50.5, 220, 160], ['restore'],
    ],
  },
  // Text: the overlays' family lists and sizes, the default font, small and large.
  {
    name: 'text-lists', width: W, height: H, ops: [
      ...box(), set('fillStyle', '#ffffff'),
      set('font', `bold 28px ${MONO}`), ['fillText', 'SCORE 42', 12, 40],
      set('font', `bold 24.5px ${SANS}`), ['fillText', 'AVATAR To Wa', 12, 82],
      set('font', `36px ${SERIF}`), ['fillText', 'Élan déjà vu', 12.5, 130.25],
      set('font', `13.5px ${SANS}`), ['fillText', 'state: relaxed  0.82', 12, 162],
      ['fillText', 'office ffi fl', 180, 162],
      set('font', 'not a font'), set('fillStyle', '#00ffcc'), ['fillText', 'default 10px sans-serif', 12, 186],
      set('font', `7.25px ${MONO}`), ['fillText', 'tiny 7.25px mono, 0123456789', 12, 204],
      set('font', `bold 150px ${SERIF}`), set('fillStyle', 'rgba(255,0,255,0.5)'), ['fillText', 'Hg', 170, 230],
    ],
  },
  // Where each alignment and baseline puts text, on guide lines.
  {
    name: 'text-align-baseline', width: W, height: H, ops: [
      ...box(), set('strokeStyle', '#405060'), ...line([[160, 0], [160, 240]]), ...line([[0, 40], [320, 40]]), ...line([[0, 120], [320, 120]]), ...line([[0, 200], [320, 200]]),
      set('font', `bold 22px ${SANS}`), set('fillStyle', '#ffffff'),
      set('textAlign', 'center'), set('textBaseline', 'middle'), ['fillText', 'center middle', 160, 40],
      set('textAlign', 'right'), set('textBaseline', 'top'), ['fillText', 'right top', 160, 120],
      set('textAlign', 'left'), set('textBaseline', 'bottom'), ['fillText', 'left bottom', 160, 120],
      set('textAlign', 'end'), set('textBaseline', 'hanging'), ['fillText', 'end hanging', 160, 200],
      set('textAlign', 'start'), set('textBaseline', 'ideographic'), ['fillText', 'start ideo', 160, 200],
    ],
  },
  // Text with a shadow, composited, and in synthetic bold.
  {
    name: 'text-shadow', width: W, height: H, ops: [
      ...box('#c0c8d0'), set('font', `bold 40px ${SANS}`),
      set('shadowColor', 'rgba(0,0,0,0.8)'), set('shadowBlur', 8), set('fillStyle', '#ffcc00'), ['fillText', 'LIVE 42', 20, 70],
      set('shadowBlur', 0), set('fillStyle', '#3050ff'), ['fillRect', 20, 100, 280, 60],
      set('globalCompositeOperation', 'destination-out'), set('fillStyle', '#000000'), ['fillText', 'CUT OUT', 40, 145],
      set('globalCompositeOperation', 'source-over'), set('font', 'bold 36px Monaco'), set('fillStyle', '#202020'), ['fillText', 'Monaco bold', 20, 210],
    ],
  },
  // The Thermal Printer's picture (registry/connectivity/thermal-printer/node.ts `composeSource`):
  // white, then the source drawn at the print width with imageSmoothingQuality 'high', shrunk a
  // little, shrunk far and grown; the same with the other qualities and none; then its text.
  ...printerCases(),
  // Fallback: the scripts the nodes' lists don't have, each in the face Core Text gives it.
  {
    name: 'text-fallback', width: W, height: H, ops: [
      ...box(), set('fillStyle', '#ffffff'),
      set('font', `28px ${SANS}`), ['fillText', 'Hi مرحبا שלום', 12, 50], ['fillText', '你好 नमस्ते −12%', 12, 100],
      set('font', `28px ${MONO}`), ['fillText', 'مرحبا שלום 你好', 12, 150],
      set('font', `28px ${SERIF}`), ['fillText', 'مرحبا שלום 你好', 12, 200],
    ],
  },
]
