/**
 * Pictures drawn on a 2D canvas, recorded in Chrome by `canvasPixels.ts` into
 * `native/defs/canvas-pixels/`, which `native/crates/latch-canvas` is checked on. Each case is the
 * calls a node makes, written as recordings log them (`tests/helpers/fakeCanvas.ts`): `['fillRect',
 * x, y, w, h]`, `['set', 'lineWidth', 2]`, `['drawImage', 'grad', x, y, w, h]` for one of the case's
 * images. Grouped by what each shows; text is E.4's and not here. Values must survive JSON (no NaN:
 * the native unit tests cover what isn't finite).
 */
export type CanvasOp = [string, ...unknown[]]

/** A source picture, made in the page as the overlays make theirs (`putImageData` on a canvas). */
export interface PixelImage {
  width: number
  height: number
  /** gradient: red across, green down, opaque. checker: 2-pixel red and blue cells. alpha: a disc fading out. */
  kind: 'gradient' | 'checker' | 'alpha'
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
]
