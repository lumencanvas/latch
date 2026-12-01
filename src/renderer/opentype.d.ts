/** The part of opentype.js (MIT, 2.x ships no types) that services/visual/fonts.ts uses. */
declare module 'opentype.js' {
  export interface PathCommand { type: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number }
  export interface Glyph { advanceWidth?: number; xMin?: number; xMax?: number; path: { commands: PathCommand[] } }
  export interface Font {
    unitsPerEm: number
    ascender: number
    descender: number
    tables: { head: { xMin: number; xMax: number; yMin: number; yMax: number }; post?: { underlinePosition?: number; underlineThickness?: number } }
    charToGlyph(char: string): Glyph
    getEnglishName(name: string): string | undefined
  }
  export function parse(buffer: ArrayBuffer): Font
  const opentype: { parse: typeof parse }
  export default opentype
}
