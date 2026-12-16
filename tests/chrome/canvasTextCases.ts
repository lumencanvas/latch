/**
 * Text on a 2D canvas, measured in Chrome by `canvasText.ts` into `native/defs/canvas-text.json`,
 * which `native/crates/latch-canvas` is checked on:
 * - `FONT_STRINGS`: what `ctx.font = s` makes of each string (taken, and read back as what), the
 *   shorthand's grammar as the canvas has it;
 * - `TEXT_CASES`: `measureText` (every field of its TextMetrics) for a font, a text, and a
 *   `textBaseline` and `textAlign`: which font a family list comes to on the machine, shaping
 *   (kerning, ligatures, fallback, emoji, right to left), and where each baseline and alignment
 *   puts the text.
 * The family lists are the nodes' (Text Overlay's three, Tracking Overlay's mono).
 */
export interface TextCase {
  font: string
  text: string
  baseline?: CanvasTextBaseline
  align?: CanvasTextAlign
}

export const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'
export const SANS = 'system-ui, -apple-system, Helvetica, Arial, sans-serif'
export const SERIF = 'Georgia, "Times New Roman", serif'

export const FONT_STRINGS: string[] = [
  // As the nodes build them, sizes as JavaScript prints numbers.
  `bold 36px ${MONO}`, `18px ${MONO}`, `bold 24.5px ${SANS}`, `12.25px ${SERIF}`, `bold 28px ${MONO}`,
  `bold 0px ${MONO}`, `bold 1e-7px ${MONO}`, `bold 1e+21px ${MONO}`, `bold 300px ${SERIF}`,
  `bold NaNpx ${MONO}`, `bold -5px ${MONO}`, `bold Infinitypx ${MONO}`, `bold undefinedpx ${MONO}`,
  `bold 0.30000000000000004px ${MONO}`,
  // The shorthand's parts and order.
  '12px serif', 'bold 12px serif', 'italic bold 12px serif', 'bold italic 12px serif', 'italic 12px serif',
  'oblique 12px serif', 'oblique 10deg 12px serif', 'small-caps 12px serif', 'bold small-caps italic 12px serif',
  'normal 12px serif', 'normal normal normal 12px serif', 'normal normal normal normal 12px serif',
  'normal normal normal normal normal 12px serif', '100 12px serif', '900 12px serif', '950 12px serif', '1000 12px serif',
  '1001 12px serif', '0 12px serif', '550 12px serif', 'bolder 12px serif', 'lighter 12px serif', 'condensed 12px serif',
  'ultra-expanded bold 12px serif', '50% 12px serif', '12px/1.5 serif', '12px/normal serif', '12px / 20px serif',
  // Sizes.
  '12PX serif', '12Px serif', '1e1px serif', '+12px serif', '.5px serif', '12.px serif', '0012px serif', '12 px serif',
  '12pt serif', '1em serif', '2rem serif', '50% serif', '1in serif', '10mm serif', '1pc serif', '1q serif', '12vw serif',
  'medium serif', 'small serif', 'xx-large serif', 'larger serif', 'smaller serif', 'math serif', 'calc(10px + 2px) serif',
  // Families.
  '12px', 'bold', '', 'serif', '12px "Times New Roman"', "12px 'Times New Roman'", '12px Times New Roman',
  '12px "Times New Roman" , serif', '12px Times  New   Roman', '12px a,b', '12px a, , b', '12px a,', '12px "unclosed',
  '12px 1Font', '12px Font1', '12px -apple-system', '12px \\31 Font', '12px inherit', '12px initial', '12px default',
  '12px SERIF', '12px Serif, Sans-Serif', '12px system-ui', '12px ui-monospace', '12px emoji', '12px math',
  '12px fangsong', '12px "serif"', '12px BlinkMacSystemFont', '12px cursive, fantasy',
  // Whole-value keywords and whitespace.
  'caption', 'icon', 'menu', 'message-box', 'small-caption', 'status-bar', 'inherit', 'initial', 'unset', 'revert',
  '  12px   serif  ', '\t12px\nserif', '12px serif !important', '12px serif;', '/* c */ 12px serif',
]

const FAMILIES = [
  'ui-monospace', 'SFMono-Regular', '"SF Mono"', 'Menlo', 'Monaco', 'Courier', '"Courier New"', 'monospace',
  'system-ui', '-apple-system', 'BlinkMacSystemFont', 'ui-sans-serif', 'Helvetica', '"Helvetica Neue"', 'Arial',
  'sans-serif', 'Georgia', '"Times New Roman"', 'Times', 'ui-serif', 'serif', 'cursive', 'fantasy', 'NoSuchFont',
]

const SHAPING = [
  'SCORE 42', 'AVATAR To Wa', 'office ffi fl', '0123456789', '−12.50%', 'Élan déjà vu', 'a\tb\nc\rd\fe', '', '   ',
  '🙂👍🏽', 'مرحبا بالعالم', 'שלום', '你好世界', 'नमस्ते', 'Hi 🙂 مرحبا', 'state: relaxed',
]

const LISTS = [MONO, SANS, SERIF]
const BASELINES: CanvasTextBaseline[] = ['top', 'hanging', 'middle', 'alphabetic', 'ideographic', 'bottom']
const ALIGNS: CanvasTextAlign[] = ['start', 'end', 'left', 'right', 'center']

export const TEXT_CASES: TextCase[] = [
  // Which font each family comes to: a monospaced and a proportional text, regular and bold.
  ...FAMILIES.flatMap((f) => ['iiiiiWWWWW', 'Hamburgefonstiv'].flatMap((text) => [{ font: `36px ${f}`, text }, { font: `bold 36px ${f}`, text }])),
  // Shaping, in each list, regular and bold.
  ...LISTS.flatMap((l) => SHAPING.flatMap((text) => [{ font: `36px ${l}`, text }, { font: `bold 36px ${l}`, text }])),
  // Sizes as the nodes make them.
  ...LISTS.flatMap((l) => [0, 1, 7.25, 13.5, 18, 24, 28, 54, 300].map((s) => ({ font: `bold ${s}px ${l}`, text: 'SCORE 42' }))),
  // Where each baseline and alignment puts the text.
  ...LISTS.flatMap((l) => ['', 'bold '].flatMap((b) => BASELINES.map((baseline) => ({ font: `${b}36px ${l}`, text: 'Hg', baseline })))),
  ...LISTS.flatMap((l) => ALIGNS.map((align) => ({ font: `bold 36px ${l}`, text: 'Wide text', align }))),
  ...ALIGNS.map((align) => ({ font: `36px ${SANS}`, text: 'مرحبا', align })),
]
