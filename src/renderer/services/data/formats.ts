/**
 * Data formats (node parity plan, 4.1): CSV (papaparse), XML (fast-xml-parser), YAML (yaml) and
 * HTML selection (the browser's DOMParser). Each library loads lazily, once; after that parsing
 * and writing are synchronous, so the nodes call them inside a frame. `memo` keeps a node from
 * re-parsing the same input every frame.
 */

type Csv = typeof import('papaparse')
type Xml = typeof import('fast-xml-parser')
type Yaml = typeof import('yaml')

const libs: { csv?: Csv; xml?: Xml; yaml?: Yaml } = {}
const loading: Partial<Record<keyof typeof libs, Promise<unknown>>> = {}
const failed: Partial<Record<keyof typeof libs, string>> = {}

const importers: { [K in keyof typeof libs]-?: () => Promise<NonNullable<(typeof libs)[K]>> } = {
  csv: () => import('papaparse').then((m) => ((m as unknown as { default?: Csv }).default ?? m) as Csv),
  xml: () => import('fast-xml-parser'),
  yaml: () => import('yaml'),
}

/** The library for a format, or null while it loads (call again next frame). */
export function formatLib<K extends keyof typeof libs>(kind: K): NonNullable<(typeof libs)[K]> | null {
  const lib = libs[kind]
  if (lib) return lib as NonNullable<(typeof libs)[K]>
  if (!loading[kind] && !failed[kind]) {
    loading[kind] = importers[kind]().then(
      (m) => {
        libs[kind] = m as (typeof libs)[K]
      },
      (e) => {
        failed[kind] = String((e as Error)?.message ?? e)
      },
    )
  }
  return null
}

export function formatLoadError(kind: keyof typeof libs): string | null {
  return failed[kind] ?? null
}

/** Resolves once a format's library is loaded (tests and checks). */
export async function loadFormat(kind: keyof typeof libs): Promise<void> {
  formatLib(kind)
  await loading[kind]
}

export interface Result<T> {
  value: T
  error: string | null
}

const fail = <T>(value: T, e: unknown): Result<T> => ({ value, error: String((e as Error)?.message ?? e) })

// ── CSV ──────────────────────────────────────────────────────────────────────

export interface CsvOptions {
  /** First row names the columns: rows become objects. */
  header: boolean
  /** Numbers and true/false become values, not text. */
  typed: boolean
  /** '' guesses. */
  delimiter: string
}

export function parseCsv(lib: Csv, text: string, o: CsvOptions): Result<{ rows: unknown[]; columns: string[] }> {
  const r = lib.parse<unknown>(text, { header: o.header, dynamicTyping: o.typed, delimiter: o.delimiter, skipEmptyLines: 'greedy' })
  const columns = o.header ? (r.meta.fields ?? []) : []
  const error = r.errors.length ? `row ${(r.errors[0].row ?? 0) + 1}: ${r.errors[0].message}` : null
  return { value: { rows: r.data, columns }, error }
}

export function writeCsv(lib: Csv, data: unknown, o: Pick<CsvOptions, 'header' | 'delimiter'>): Result<string> {
  try {
    const rows = Array.isArray(data) ? data : data == null ? [] : [data]
    return { value: lib.unparse(rows as unknown[], { header: o.header, delimiter: o.delimiter || ',' }), error: null }
  } catch (e) {
    return fail('', e)
  }
}

// ── XML ──────────────────────────────────────────────────────────────────────

/** Attributes come out as `@name` keys, text beside them as `#text`. */
const XML_OPTIONS = { ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', parseAttributeValue: true, processEntities: true }

export function parseXml(lib: Xml, text: string): Result<unknown> {
  const valid = lib.XMLValidator.validate(text)
  if (valid !== true) return { value: null, error: `line ${valid.err.line}: ${valid.err.msg}` }
  try {
    return { value: new lib.XMLParser(XML_OPTIONS).parse(text), error: null }
  } catch (e) {
    return fail(null, e)
  }
}

export function writeXml(lib: Xml, data: unknown, pretty: boolean): Result<string> {
  try {
    return { value: String(new lib.XMLBuilder({ ...XML_OPTIONS, format: pretty, indentBy: '  ' }).build(data ?? {})), error: null }
  } catch (e) {
    return fail('', e)
  }
}

// ── YAML ─────────────────────────────────────────────────────────────────────

export function parseYaml(lib: Yaml, text: string): Result<unknown> {
  try {
    // A plain value (no custom tags), and a cap on alias expansion against "billion laughs".
    return { value: lib.parse(text, { maxAliasCount: 100, customTags: [] }), error: null }
  } catch (e) {
    const err = e as { linePos?: Array<{ line: number }>; message?: string }
    const line = err.linePos?.[0]?.line
    return { value: null, error: line ? `line ${line}: ${String(err.message).split('\n')[0]}` : String(err.message ?? e) }
  }
}

export function writeYaml(lib: Yaml, data: unknown): Result<string> {
  try {
    return { value: lib.stringify(data ?? null), error: null }
  } catch (e) {
    return fail('', e)
  }
}

// ── HTML selection ───────────────────────────────────────────────────────────

/**
 * Elements matching `selector` in `html`, as text (or an attribute's value). DOMParser builds an
 * inert document: its scripts never run and nothing it references loads. A selector that isn't
 * valid gets one message, not the engine's, whose wording differs between browsers (and the
 * native port, native/crates/latch-html, says the same).
 */
export function selectHtml(html: string, selector: string, attribute: string): Result<string[]> {
  if (!selector.trim()) return { value: [], error: null }
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    let els: Element[]
    try {
      els = [...doc.querySelectorAll(selector)]
    } catch {
      // Its one failure (the DOM standard's SyntaxError, which happy-dom doesn't name).
      return { value: [], error: `'${selector}' isn't a valid CSS selector` }
    }
    const attr = attribute.trim()
    return { value: els.map((el) => (attr ? (el.getAttribute(attr) ?? '') : (el.textContent ?? '').trim())), error: null }
  } catch (e) {
    return fail([], e)
  }
}

// ── Memo ─────────────────────────────────────────────────────────────────────

export interface MemoSlot<T> {
  keys?: readonly unknown[]
  value?: T
}

/**
 * Re-run `fn` only when one of `keys` changes (Object.is each: strings by value, objects by
 * identity), so a node doesn't re-parse the same input every frame.
 */
export function memo<T>(slot: MemoSlot<T>, keys: readonly unknown[], fn: () => T): T {
  const prev = slot.keys
  if (prev && 'value' in slot && prev.length === keys.length && prev.every((k, i) => Object.is(k, keys[i]))) return slot.value as T
  slot.keys = keys
  slot.value = fn()
  return slot.value
}
