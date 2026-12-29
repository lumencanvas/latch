/**
 * Fonts for Text 3D (parity plan 5.6). A font file (TTF, OTF or WOFF) is read with opentype.js and
 * turned into three's typeface format one character at a time, as text needs them, instead of
 * converting every glyph up front. The built-in font is JetBrains Mono (SIL Open Font License 1.1,
 * from @fontsource/jetbrains-mono), the app's own. All of it, opentype.js included, loads on first
 * use, so flows without Text 3D never fetch it.
 *
 * The conversion follows three's TTFLoader (MIT), which imports opentype.js from a CDN at runtime;
 * LATCH bundles it instead.
 */
import type { Font as OpenTypeFont, Glyph } from 'opentype.js'

/** three's typeface data, as `Font` reads it. */
export interface TypefaceData {
  glyphs: Record<string, { ha: number; x_min: number; x_max: number; o: string }>
  familyName: string
  ascender: number
  descender: number
  underlinePosition: number
  underlineThickness: number
  boundingBox: { xMin: number; xMax: number; yMin: number; yMax: number }
  resolution: number
}

export interface LoadedFont {
  data: TypefaceData
  /** Make sure every character of `text` has a glyph (the font's placeholder when it has none). */
  ensure(text: string): void
}

/** three's typeface glyph for one opentype glyph, scaled as TTFLoader does. */
export function typefaceGlyph(g: Glyph, scale: number) {
  const round = Math.round
  let o = ''
  for (const c of g.path.commands) {
    const type = c.type.toLowerCase() === 'c' ? 'b' : c.type.toLowerCase()
    o += type + ' '
    if (c.x !== undefined && c.y !== undefined) o += round(c.x * scale) + ' ' + round(c.y * scale) + ' '
    if (c.x1 !== undefined && c.y1 !== undefined) o += round(c.x1 * scale) + ' ' + round(c.y1 * scale) + ' '
    if (c.x2 !== undefined && c.y2 !== undefined) o += round(c.x2 * scale) + ' ' + round(c.y2 * scale) + ' '
  }
  return { ha: round((g.advanceWidth ?? 0) * scale), x_min: round((g.xMin ?? 0) * scale), x_max: round((g.xMax ?? 0) * scale), o }
}

/** Typeface data for an opentype font, filled in as characters are asked for. */
export function typefaceFor(font: OpenTypeFont): LoadedFont {
  const scale = 100000 / ((font.unitsPerEm || 2048) * 72)
  const r = (v: number | undefined) => Math.round((v ?? 0) * scale)
  const data: TypefaceData = {
    glyphs: {},
    familyName: font.getEnglishName('fullName') ?? 'font',
    ascender: r(font.ascender),
    descender: r(font.descender),
    underlinePosition: r(font.tables.post?.underlinePosition),
    underlineThickness: r(font.tables.post?.underlineThickness),
    // Scaled like the glyphs, so lines are spaced to the letters (TTFLoader leaves these raw).
    boundingBox: { xMin: r(font.tables.head.xMin), xMax: r(font.tables.head.xMax), yMin: r(font.tables.head.yMin), yMax: r(font.tables.head.yMax) },
    resolution: 1000,
  }
  return {
    data,
    ensure(text: string) {
      for (const ch of text) {
        if (ch === '\n' || data.glyphs[ch]) continue
        data.glyphs[ch] = typefaceGlyph(font.charToGlyph(ch), scale)
      }
    },
  }
}

const cache = new Map<string, Promise<LoadedFont>>()

/** The built-in font's file, bundled by Vite and fetched on first use. */
async function builtinUrl(): Promise<string> {
  return (await import('@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff?url')).default
}

/** Load a font by URL ('' for the built-in one), once per URL. A failed load can be retried. */
export function loadFont(url: string): Promise<LoadedFont> {
  const key = url.trim()
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      const [{ parse }, src] = await Promise.all([import('opentype.js'), key ? Promise.resolve(key) : builtinUrl()])
      const res = await fetch(src)
      if (!res.ok) throw new Error(`Font not found (${res.status})`)
      return typefaceFor(parse(await res.arrayBuffer()))
    })()
    p.catch(() => cache.delete(key))
    cache.set(key, p)
  }
  return p
}
