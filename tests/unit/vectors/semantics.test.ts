/**
 * The JavaScript value semantics the native port must reproduce (N0, RUST_REWORK_PLAN_2026-12.md
 * §1.1 and §4): `Number(v)`, `parseFloat`, `String(v)`, `JSON.stringify`, `+`, the executor
 * context's `num`/`bool`/`str`, `isHigh` and the string nodes' `toStr`, each over a corpus of
 * awkward values. Written to `<LATCH_VECTORS>/_semantics/values.json`; `latch-value` replays it.
 * Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import { isHigh } from '@/engine/trigger'
import { functionExecutor } from '@latch/engine-ts/executors/code'
import { toStr } from '@latch/engine-ts/shared/string/strHelpers'
import { encodeValue, VECTOR_FORMAT, wellFormed } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS

const NUMBERS = [0, -0, 1, -1, 0.1, 0.2 + 0.1, 1 / 3, 2 / 3, 1e21, 1e-7, 1e-6, 123e-20, 2 ** 53, 2 ** 53 + 2, -1e-7, 5e-324, 1.7976931348623157e308, 100, 1.5e300, 123456789, 1e20, 1e100, 4.35, 0.5, 25, 1.23e-5, 3.25, -2.5e-8, NaN, Infinity, -Infinity]
const STRINGS = ['', ' ', '0', '-0', '+0', '00', '007', '1', '+5', '-5', '.5', '5.', '.', '+.', '-.5e1', '1e3', '1E3', '1e+3', '1e-3', '1e', '1e+', 'e1', '0x10', '0X1f', '-0x10', '+0x10', '0x', '0b11', '0B2', '0o7', '0o8', '1_000', 'Infinity', '-Infinity', '+Infinity', 'infinity', 'INFINITY', 'NaN', 'nan', '3abc', 'abc3', ' 4 ', '\t\n4\r\n', '  7 ﻿', ' 7 ', '　7', '\u00857', '᠎7', '1e400', '-1e-400', '0.1', '123456789012345678901234567890', '1.7976931348623157e308', '1.7976931348623159e308', '5e-324', '2e-324', '0.0000001', '1.5.5', '--1', '1-', 'true', 'null', '[1]', '{}', 'ünï', '😀', '$&', '"q"', '\\', '\u0001', '\u001f', '\u007f', ' ', 'a\nb', '12px', '  -12.5e-1xyz', '-.e1', 'Infinityx', '-Infinityx', '0x1g']
const OTHERS: unknown[] = [true, false, null, undefined, [], [5], [' 6 '], [1, 2], [null], [undefined, 1], [[1, 2], [3]], ['a', 'b'], [NaN, Infinity, -0], ['\n'], {}, { a: 1 }, { a: undefined }, { a: [1, { b: NaN }] }, { $k: 1 }, { '2': 1, '1': 2, b: 3 }, { s: 'é"\\\u0007' }]

const tag = (v: unknown) => encodeValue(v)

function row(v: unknown): Record<string, unknown> {
  const ctx = createExecutionContext({
    nodeId: 'semantics',
    inputs: new Map([['v', v]]),
    controls: new Map(),
    definition: {} as never,
    deltaTime: 0,
    totalTime: 0,
    frameCount: 0,
  })
  const json = JSON.stringify(v)
  return {
    v: tag(v),
    num: tag(Number(v)),
    ...(typeof v === 'string' ? { parseFloat: tag(parseFloat(v)) } : {}),
    str: String(v),
    json: json === undefined ? tag(undefined) : json,
    // `as never`: the point is JavaScript's `+` on whatever arrives.
    add1: tag((v as never) + 1),
    oneAdd: tag(1 + (v as never)),
    addS: tag((v as never) + 'x'),
    toStr: toStr(v),
    ctxNum: tag(ctx.num('v', 7)),
    ctxBool: ctx.bool('v', true),
    ctxStr: ctx.str('v', 'fb'),
    high: isHigh(v),
  }
}

/**
 * `Math.*` over ~2,000 inputs per function, to choose the native implementations: V8's results
 * differ from the platform libm (and between V8 versions), and a last-bit difference in `sin`
 * spreads through every node downstream of an LFO.
 */
function mathInputs(): number[] {
  const out = [0, -0, 0.5, 1, -1, 2, Math.PI, Math.PI / 2, Math.PI / 4, -Math.PI, 2 * Math.PI, 1e-300, 1e300, 5e-324, 1e22, 2 ** 52, NaN, Infinity, -Infinity]
  let u = 0.5
  for (const scale of [1e-8, 1e-3, 0.1, 1, 3, 10, 100, 1e4, 1e6, 1e10, 1e15, 1e20]) {
    for (let i = 0; i < 160; i++) {
      u = (u + 0.6180339887498949) % 1
      out.push((u - 0.5) * 2 * scale)
    }
  }
  return out
}

const UNARY = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'cbrt', 'sqrt'] as const

describe.skipIf(!dir)('Math functions', () => {
  it('writes the table', () => {
    const xs = mathInputs()
    const fns: Record<string, unknown> = {}
    for (const f of UNARY) fns[f] = xs.map((x) => tag(Math[f](x)))
    const ys = xs.map((_, i) => xs[(i * 7 + 3) % xs.length])
    fns.pow = xs.map((x, i) => tag(Math.pow(x, ys[i])))
    fns.atan2 = xs.map((x, i) => tag(Math.atan2(x, ys[i])))
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'math.json'), JSON.stringify({ format: VECTOR_FORMAT, node: process.versions.node, v8: process.versions.v8, x: xs.map(tag), y: ys.map(tag), fns }))
  })
})

/** Values for the pairwise tables: one of each kind, and the awkward ones. */
const PAIR_VALUES: unknown[] = [0, -0, 1, -1, 0.5, NaN, Infinity, -Infinity, 1e21, '', ' ', '0', '1', '-1', ' 1 ', '0x10', 'a', 'b', 'B', 'ab', 'é', '😀', '\uffff', 'true', 'false', 'null', true, false, null, undefined, [], [0], [1], ['a'], [1, 2], {}, { a: 1 }]

/**
 * JSON.parse inputs: valid, invalid, and the cases serde_json gets wrong. Not a lone surrogate
 * (`"\\ud800"`): neither the vector files nor a Rust string can hold one.
 */
const JSON_TEXTS = ['', ' ', '0', '-0', '-0.0', '1e400', '-1e400', '1E2', '1e-400', '0.1', '01', '1.', '.5', '-', '+1', 'true', 'tru', 'null', ' null ', '\u00a0null', '"a"', "'a'", '"\\u0041"', '"\\ud83d\\ude00"', '"\\x41"', '"a\tb"', '"a\\tb"', '[]', '[1,]', '[1,2]', '{}', '{"a":1}', '{"a":1,}', '{a:1}', '{"b":1,"2":2,"1":3,"a":4}', '{"a":1,"b":2,"a":3}', '{"10":1,"9":2,"01":3,"-1":4,"4294967295":5,"4294967294":6}', '{"__proto__":1}', '[[[]]]', '{"a":[1,{"b":null}]}', '123456789012345678901234567890', '1.7976931348623159e308', '"\u2028"', '[1] x', '\t[1]\n']

describe.skipIf(!dir)('comparison and JSON tables', () => {
  it('writes the tables', () => {
    const pairs = []
    for (const a of PAIR_VALUES) {
      for (const b0 of PAIR_VALUES) {
        // A copy: the same array or object is == only to itself, which a vector can't express.
        const b = b0 !== null && typeof b0 === 'object' ? structuredClone(b0) : b0
        pairs.push({ a: tag(a), b: tag(b), loose: (a as never) == (b as never), lt: (a as never) < (b as never), le: (a as never) <= (b as never) })
      }
    }
    const json = JSON_TEXTS.map((text) => {
      try {
        return { text, ok: true, value: tag(JSON.parse(text)) }
      } catch {
        return { text, ok: false }
      }
    })
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'compare.json'), JSON.stringify({ format: VECTOR_FORMAT, pairs, json }))
  })
})

/**
 * Regular expressions: construction, exec with groups, replace (with substitutions) and split.
 * Not duplicate named groups (`(?<n>a)|(?<n>b)`): V8 12.4 (Node 22) rejects them, V8 12.5+ (Node
 * 24, current Chrome) and the native engine accept them.
 */
const RE_PATTERNS = ['a', 'a*', '', 'x*', '(a)|(b)', '(?<y>\\d{4})-(?<m>\\d\\d)', '\\bfoo\\b', '^', '$', '.', '[', '(', 'a{2', 'a{2}', '\\1(a)', '(?<=a)b', '(?<!a)b', '\\p{L}+', '\\p{Lu}', '\\u{1F600}', '[^\\p{L}\\p{N}]+', 'ß', 'k', '\\s+', '\\d+', '(\\d)(\\d)?', ']', '}', '{', '\\c', '\\8', '\\a', '[\\d-z]', '(?:o)+', 'o|', '(?i)x', '\\k<n>(?<n>a)', '\\k<n>', '.*', '[^]', '\\w+', '\\W', '(?=o)', 'é']
const RE_FLAGS = ['', 'g', 'i', 'gi', 'u', 'gu', 'y', 'gy', 'm', 's', 'gimsuy', 'd', 'v', 'x', 'gg', 'uv', 'G']
const RE_INPUTS = ['', 'aaa', 'abc', 'foo bar foo', '2026-12-10 and 1999-01-02', 'Straße KELVIN K k', 'a\nb\r\nc', '😀x😀', 'ünï 😀', 'BbAa', 'helloWorld HTTPServer']
const RE_REPLACEMENTS = ['$1-$2', '[$&]', '$`|$\'', '$$', '$<y>/$<m>', '$10', '$0$01', '$<nope>', 'x', '$<y', '$']

/** JSON.parse failures: V8's message for each (which failure, position, line and column, context). */
const BAD_JSON = ['', ' ', 'x', 'abc', 'undefined', 'NaN', 'Infinity', '[object Object]', '{', '[', '{"a"', '{"a":', '{"a":1', '{"a":1,', '{"a" 1}', '{a:1}', "{'a':1}", '[1,]', '[1 2]', '[1,2', '{"a":1,}', '{"a":1 "b":2}', '1 2', '"abc', '"a\\x"', '"\\u12G4"', '"\\u12"', '"\\u', '"a\nb"', '"\t"', '-', '-a', '-0', '1.', '1.e3', '1e', '1e+', '1e5x', '01', '-01', '.5', '+1', 'tru', 'nul', 'fals', 'trux', 'tr5', 'tr"', 'tr ue', 'true false', '{"a":[1,2,{"b":tru}]}', '[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,x]', '[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,x,22,23,24,25,26,27,28,29]', '{"long":"' + 'y'.repeat(40) + '", bad}', 'x'.repeat(30), '\u00e9', '😀', '[😀]', '"\\😀"', '"\\é"', '[1,\n2,\n x]', '{"a":1}\r\n}', '{"a":1}\r}', '{"a":1}\n\r\n\r }', '"\\', '{"a":1}}', '  {"a": [1, 2, 3]  ]', '{"a":{"b":{"c":[1,{"d":2,}]}}}', '\t\n x', '[,1]', '[1,,2]', '{,}', '{"a":1,"b"}', '{"a":1,"a":}', '"' + 'é'.repeat(25) + '\u0001"', '["😀😀😀😀😀😀😀😀😀😀😀😀", x]', '1'.repeat(25) + 'x', '{"x":' + '1'.repeat(30)]

/** parseInt across radices, long digit strings included (where V8's rounding differs by radix). */
const INT_TEXTS = ['', '0', '-0', '+15', '  42abc', '0x1f', '0X1F', '-0x10', '0x', '1e3', '12.5', 'abc', 'Infinity', '\u2212' + '5', '\u00a0 12', '\u20281', '\u0661\u0662', '9007199254740993', '9007199254740995', '1'.repeat(60), '7'.repeat(30), 'z'.repeat(20), 'Zz9'.repeat(9), '10'.repeat(40), '1'.repeat(54), '1'.repeat(53) + '1', '1' + '0'.repeat(52) + '11', '1' + '0'.repeat(53) + '1', '1' + '0'.repeat(52) + '10', '1' + '0'.repeat(52) + '1' + '0'.repeat(30), '1' + '0'.repeat(53) + '1' + '0'.repeat(9) + '1', 'f'.repeat(14), 'f'.repeat(300), '9'.repeat(400), '0'.repeat(30) + '17', '22222222222222222222222222222222222222', '-zzzzzzzzzzzzzz']
const INT_RADICES = [undefined, 0, 1, 2, 3, 4, 5, 7, 8, 10, 11, 16, 17, 32, 33, 35, 36, 37, -16, 16.9, NaN, 4294967312]

describe.skipIf(!dir)('JSON.parse errors', () => {
  it('writes the table', () => {
    const rows = BAD_JSON.map((text) => {
      try {
        JSON.parse(text)
        return { text: wellFormed(text), message: null }
      } catch (e) {
        return { text: wellFormed(text), message: wellFormed((e as Error).message) }
      }
    })
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'json-errors.json'), JSON.stringify({ format: VECTOR_FORMAT, rows }))
  })
})

describe.skipIf(!dir)('parseInt', () => {
  it('writes the table', () => {
    const rows = INT_TEXTS.map((text) => ({ text, results: INT_RADICES.map((r) => encodeValue(parseInt(text, r as number))) }))
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    // V8 rounds some radices' long strings by the machine's arithmetic (fused on arm64).
    fs.writeFileSync(path.join(out, 'parseint.json'), JSON.stringify({ format: VECTOR_FORMAT, arch: process.arch, radices: INT_RADICES.map((r) => encodeValue(r)), rows }))
  })
})

/**
 * Date's local time in zones that test it: DST gaps and overlaps (New York, Dublin's negative
 * DST, Lord Howe's half hour, Troll's two hours), offsets in minutes (Kathmandu, Chatham, St
 * John's), a skipped day (Apia, 2011), DST at midnight (São Paulo), and zones whose rules changed
 * (Moscow, Casablanca, Tehran). For each, every offset change in the sample years is found to the
 * millisecond, and the table keeps instants either side of it and local times built across it.
 */
const DATE_ZONES = ['UTC', 'America/New_York', 'Europe/London', 'Europe/Dublin', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'America/Phoenix', 'Pacific/Apia', 'America/Sao_Paulo', 'Pacific/Chatham', 'Asia/Tehran', 'America/St_Johns', 'Africa/Casablanca', 'Antarctica/Troll', 'Europe/Moscow', 'America/Santiago']
const DATE_YEARS = [1883, 1900, 1918, 1945, 1950, 1969, 1970, 1971, 1987, 1999, 2000, 2007, 2011, 2014, 2016, 2022, 2025, 2026, 2030, 2037, 2038, 2050, 2100, 2400, 9999]
/** `new Date(...)` argument lists beyond the transitions: rollover, two-digit years, fractions, the edges of the range. */
const DATE_ARGS: number[][] = [
  [2026, 12, 1], [2026, -1, 0], [2026, 0, 0], [0, 0, 1], [99, 11, 31, 23, 59, 59, 999], [100, 0, 1], [-1, 0, 1], [1969, 11, 31, 23, 59, 59, 999],
  [275760, 8, 13], [275760, 8, 12, 23], [275760, 8, 14], [-271821, 3, 20], [-271821, 3, 19, 23], [2026, 0, 1.9], [2026, 0, -0.5], [2026, 0, 1, -0.5],
  [2026, 0, 1, 25, 61, 61, 1001], [1000001, 0, 1], [-1000001, 0, 1], [2026, 10000001, 1], [500000, 0, -150000000], [2026, 1.5, 1], [NaN, 0, 1], [2026, Infinity, 1],
  [1e308, 0, 1], [2026, 0, 1, 0, 0, 0, 0.5], [20000, 6, 1, 12], [-5000, 6, 1, 12], [1500, 6, 1, 12], [1800, 0, 1],
  // V8's bounds on year and month, where the date they make would be in range.
  [1000000, -9999996, 1], [1000001, -9999996, 1], [-1000000, 9999996, 1], [-1000001, 9999996, 1], [-830000, 10000000, 1], [-830000, 10000001, 1], [830000, -10000001, 1],
  // Fractions truncate towards zero, before the sum.
  [2026, 0, 1, 0, 0, 0, -0.5], [1960, 0, 1, 0, 0, 0, 0.5], [1960, 0, 1, 0, 0, 0.5, 0], [2026, 0, -0.5, 12],
]
/** Midsummer of year `y`, UTC (Date.UTC reads 0–99 as 1900–1999). */
const midsummer = (y: number) => new Date(0).setUTCFullYear(y, 6, 1)
const DATE_INSTANTS = [
  0, -1, 8.64e15, -8.64e15, Date.UTC(20000, 6, 1), Date.UTC(-5000, 6, 1), Date.UTC(1500, 6, 1), Date.UTC(1800, 0, 1),
  Date.UTC(2026, 11, 16, 9, 30, 15, 250), ...[-5, -50, -500, 0, 5, 50].map(midsummer),
]
/** Local setters and the arguments each is given: rollover both ways, fractions, NaN, the edges. */
const DATE_SETS: Array<[string, number[][]]> = [
  ['setMilliseconds', [[500], [-1], [1000.7], [NaN]]],
  ['setSeconds', [[30], [61, 5], [-0.5]]],
  ['setMinutes', [[30], [-1, 0, 0], [59, 59, 999]]],
  ['setHours', [[2, 30], [24], [-1], [2.9, 30.5], [1, 30, 0, 0]]],
  ['setDate', [[0], [31], [15], [-0.5]]],
  ['setMonth', [[1, 29], [12], [-1], [NaN]]],
  ['setFullYear', [[2024, 1, 29], [99], [NaN], [275760, 8, 13], [-271821, 3, 20], [2026, 2, 8]]],
]

const CODE_DATES_ZONES = ['UTC', 'America/New_York', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'America/St_Johns', 'Pacific/Chatham']
/** 2026-03-08 06:59:59.875 UTC: just before New York's clocks go forward. */
const CODE_DATES_NOW = Date.UTC(2026, 2, 8, 6, 59, 59, 875)
/** Every local method of Date once at least, the constructor's corners, and what kind of thing Date is. */
const CODE_DATES = `
const out = []
const at = (d) => [d.getTime(), d.getFullYear(), d.getMonth(), d.getDate(), d.getDay(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds(), d.getTimezoneOffset(), d.getYear()]
const now = new Date(Date.now())
out.push(at(now), now.toString(), now.toDateString(), now.toTimeString(), String(now), \`\${now}\`)
out.push(at(new Date(2026, 2, 8, 2, 30)), at(new Date(2026, 10, 1, 1, 30)), at(new Date(2026, 3, 5, 1, 45)), at(new Date(2026, 8, 27, 2, 45)))
out.push(at(new Date(99, 0)), at(new Date(2026, 0, 1, 0, 0, 0, 0.9)), at(new Date(2026, '1')), at(new Date(2026, 0, 1, NaN)), at(new Date(-1, 0)), at(new Date(275760, 8, 13)))
const set = (name, ...args) => { const d = new Date(Date.now()); const r = d[name](...args); return [r, d.getTime()] }
out.push(set('setMilliseconds', 1000), set('setSeconds', 61, 5), set('setMinutes', -1), set('setHours', 2, 30), set('setHours', 24), set('setDate', 0), set('setMonth', 1, 29), set('setFullYear', 99), set('setFullYear', 2024, 1, 29), set('setYear', 5), set('setYear', 2026.5), set('setYear', NaN), set('setHours', '3'), set('setHours'))
const bad = new Date(NaN)
out.push(bad.getHours(), bad.getTimezoneOffset(), bad.toString(), bad.setHours(1), bad.setFullYear(2026), bad.getTime())
class Later extends Date {}
const later = new Later(2026, 5)
out.push(later instanceof Later, later instanceof Date, later.getMonth(), later.getTime(), new Later(0) instanceof Later, new Later() instanceof Later, new Later(now).getTime())
out.push(Date.length, Date.name, typeof Date, Object.prototype.toString.call(now), Date.prototype.constructor === Date, now.constructor === Date, Object.keys(Date).length)
out.push(Date.prototype.getHours.name, Date.prototype.setHours.length, Date.prototype.setFullYear.length, Object.keys(Date.prototype).length)
for (const f of [() => new now.getHours(), () => Date.prototype.getHours.call({}), () => now.setHours(1n), () => now.setHours(Symbol())]) {
  try { f(); out.push('no throw') } catch (e) { out.push(e.name) }
}
return out
`

describe.skipIf(!dir)('dates in time zones', () => {
  it('writes the table', () => {
    const before = process.env.TZ
    const fields = (t: number) => {
      const d = new Date(t)
      return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds(), d.getDay(), d.getTimezoneOffset()].map((v) => encodeValue(v))
    }
    try {
      const zones = DATE_ZONES.map((zone) => {
        process.env.TZ = zone
        const offset = (t: number) => new Date(t).getTimezoneOffset()
        const instants = new Set<number>(DATE_INSTANTS)
        const built: number[][] = [...DATE_ARGS]
        for (const year of DATE_YEARS) {
          instants.add(Date.UTC(year, 0, 15, 12)).add(Date.UTC(year, 6, 15, 12))
          const end = Date.UTC(year + 1, 0, 1)
          for (let t = Date.UTC(year, 0, 1); t < end; t += 3_600_000) {
            if (offset(t) === offset(t + 3_600_000)) continue
            // The change, to the millisecond.
            let [lo, hi] = [t, t + 3_600_000]
            while (hi - lo > 1) {
              const mid = Math.floor((lo + hi) / 2)
              if (offset(mid) === offset(lo)) lo = mid
              else hi = mid
            }
            for (const dt of [-3_600_001, -1, 0, 1, 1_800_000]) instants.add(hi + dt)
            // Local times across it, by the wall clock just before the change.
            const w = new Date(hi - 1)
            for (const min of [-90, -60, -30, -1, 0, 1, 30, 60, 90]) built.push([w.getFullYear(), w.getMonth(), w.getDate(), w.getHours(), w.getMinutes() + 1 + min])
          }
        }
        // Setters from a few instants of each kind: the edges, an invalid date, and either side of
        // this zone's first changes.
        const changes = [...instants].filter((t) => offset(t - 1) !== offset(t)).slice(0, 6)
        const from = [...DATE_INSTANTS, NaN, ...changes.flatMap((t) => [t - 1, t + 1_800_000])]
        const sets = from.flatMap((t) =>
          DATE_SETS.flatMap(([name, lists]) =>
            lists.map((args) => {
              const d = new Date(t) as unknown as Record<string, (...a: number[]) => number>
              return { t: encodeValue(t), set: name, args: args.map((a) => encodeValue(a)), to: encodeValue(d[name](...args)) }
            }),
          ),
        )
        // V8 ends each with the zone's name from ICU, in brackets; the port leaves it out.
        const unnamed = (s: string) => s.replace(/ \([^)]*\)$/, '')
        return {
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          instants: [...instants].map((t) => {
            const d = new Date(t)
            return { t: encodeValue(t), fields: fields(t), strings: [unnamed(d.toString()), d.toDateString(), unnamed(d.toTimeString())] }
          }),
          sets,
          built: built.map((args) => ({ args: args.map((a) => encodeValue(a)), t: encodeValue(new (Date as unknown as new (...a: number[]) => Date)(...args).getTime()) })),
        }
      })
      const out = path.join(dir!, '_semantics')
      fs.mkdirSync(out, { recursive: true })
      // The tz database V8 read (ICU's own copy, not the system's), for when the native side's differs.
      fs.writeFileSync(path.join(out, 'dates.json'), JSON.stringify({ format: VECTOR_FORMAT, tz: process.versions.tz, zones }))
    } finally {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  })

  // The same arithmetic as the code nodes' users reach it: a Function node's code, in a few of the
  // zones, at a fixed Date.now(). (`new Date()` and `Date()` read V8's own clock, not Date.now, so
  // the code leaves them out; the native unit tests have them.)
  it("writes the code nodes' table", () => {
    const before = process.env.TZ
    const now = vi.spyOn(Date, 'now').mockReturnValue(CODE_DATES_NOW)
    // V8 ends a date's text with the zone's name from ICU, in brackets; the port leaves it out.
    const unnamed = (v: unknown): unknown => (typeof v === 'string' ? v.replace(/ \([^)]*\)$/, '') : Array.isArray(v) ? v.map(unnamed) : v)
    try {
      const zones = CODE_DATES_ZONES.map((zone) => {
        process.env.TZ = zone
        const ctx = createExecutionContext({
          nodeId: `code-dates-${zone}`,
          inputs: new Map(),
          controls: new Map([['code', CODE_DATES]]),
          definition: {} as never,
          deltaTime: 0,
          totalTime: 0,
          frameCount: 0,
        })
        const out = functionExecutor(ctx) as Map<string, unknown>
        if (out.get('error')) throw new Error(`${zone}: ${String(out.get('error'))}`)
        return { zone, result: encodeValue(unnamed(out.get('result'))) }
      })
      const out = path.join(dir!, '_semantics')
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, 'code-dates.json'), JSON.stringify({ format: VECTOR_FORMAT, tz: process.versions.tz, now: CODE_DATES_NOW, code: CODE_DATES, zones }))
    } finally {
      now.mockRestore()
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  })
})

describe.skipIf(!dir)('regular expressions', () => {
  it('writes the table', () => {
    const rows = []
    for (const pattern of RE_PATTERNS) {
      for (const flags of RE_FLAGS) {
        let re: RegExp
        try {
          re = new RegExp(pattern, flags)
        } catch {
          rows.push({ pattern, flags, ok: false })
          continue
        }
        for (const input of RE_INPUTS) {
          re.lastIndex = 0
          const m = re.exec(input)
          const exec = m ? { index: m.index, groups: [...m].map((g) => (g === undefined ? null : wellFormed(g))) } : null
          const replaced = RE_REPLACEMENTS.map((r) => {
            re.lastIndex = 0
            return wellFormed(input.replace(re, r))
          })
          re.lastIndex = 0
          const split = input.split(re).map((p) => (p === undefined ? null : wellFormed(p)))
          const split2 = input.split(re, 2).map((p) => (p === undefined ? null : wellFormed(p)))
          rows.push({ pattern, flags, ok: true, input, exec, replaced, split, split2 })
        }
      }
    }
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'regexp.json'), JSON.stringify({ format: VECTOR_FORMAT, replacements: RE_REPLACEMENTS, rows }))
  })
})

describe.skipIf(!dir)('value semantics', () => {
  it('writes the table', () => {
    const rows = [...NUMBERS, ...STRINGS, ...OTHERS].map(row)
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'values.json'), JSON.stringify({ format: VECTOR_FORMAT, rows }))
  })
})

/**
 * `Intl` as Format Number and Array Sort use it (`latch-intl`): the options Format Number builds,
 * over locales, styles, currencies, digits and awkward numbers; and both of Array Sort's collators
 * over a corpus of strings, as every pair's comparison. V8's ICU and ICU4X carry different CLDR
 * releases, so `latch-nodes/tests/semantics.rs` measures how many differ rather than demanding none.
 */
const INTL_LOCALES = ['', 'en-US', 'en-GB', 'en-IN', 'de-DE', 'de-CH', 'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'it-IT', 'pt-BR', 'nl-NL', 'sv-SE', 'pl-PL', 'ru-RU', 'ja-JP', 'zh-CN', 'zh-TW', 'ko-KR', 'ar-EG', 'ar-SA', 'hi-IN', 'th-TH', 'tr-TR', 'he-IL', 'fa-IR', 'bn-BD', 'gi', 'x', 'de', 'en', 'ar', 'zz-ZZ', 'en-u-nu-arab', 'und', 'iw', 'EN-us', 'en_US', 'i-klingon', 'en--US', 'abcdefghi', 'root', 'de-1996', 'sr-Latn-RS', 'zh-Hant', '-en', 'en-', 'en-US-', 'en-x-private', 'x-private', 'en-US-u-nu-thai', 'qaa', 'mo', 'en-a', 'en-a-b', 'en-u', 'en-u-', 'en-US-x', 'en-u-ca-', 'und-', 'EN-a-', 'en-12', 'en-123', 'art-lojban', 'zh-min-nan', 'en-gb-oed', 'a', '1', 'é', 'en US', 'en-Latn-US-fonipa-', 'en-Latn-x', 'zh-u-nu-hanidec', 'gsw', 'uz-AF', 'pa-PK', 'ur-IN', 'en-u-nu-fullwide', 'ar-u-nu-arabext', 'en-US-u-va-posix']
const INTL_VALUES = [0, 0.37, -0.37, 1234.5678, -1234567.891, 1e21, 1.005, 2.5, -2.5, -0, NaN, Infinity, -Infinity, 0.000001, 123456789012345680000, 0.125, 1e-7, 9.995, 5e-324]
const COLLATE = ['', ' ', 'a', 'A', 'b', 'B', 'á', 'Á', 'ä', 'z', 'Z', 'ß', 'ss', 'æ', 'ae', 'item2', 'item10', 'Item2', 'item02', 'a1', 'a01', 'a 1', 'a-1', 'a_1', '1', '01', '10', '2', '-1', '1.5', '1e3', 'abc', 'abd', 'ab', 'Abc', 'résumé', 'resume', 'Resume', 'co-op', 'coop', 'naïve', '😀', '日本', '中文', 'ı', 'I', 'İ', 'ﬁ', 'fi', '[object Object]', 'null', 'undefined', 'true', 'NaN', '🫪', 'x𑶰']

describe.skipIf(!dir)('Intl number formats and collation', () => {
  it('writes the table', () => {
    const formats = []
    for (const locale of INTL_LOCALES) {
      for (const style of ['decimal', 'percent', 'currency']) {
        for (const currency of style === 'currency' ? ['USD', 'EUR', 'JPY', 'GBP', 'ABC', 'BHD', 'usd', 'x', 'US D'] : ['USD']) {
          for (const d of [0, 2, 5, 20]) {
            const options: Intl.NumberFormatOptions = { minimumFractionDigits: d, maximumFractionDigits: d }
            if (style === 'percent') options.style = 'percent'
            else if (style === 'currency') Object.assign(options, { style: 'currency', currency })
            let nf: Intl.NumberFormat
            try {
              nf = new Intl.NumberFormat(locale || undefined, options)
            } catch (e) {
              formats.push({ locale, style, currency, d, error: (e as Error).message })
              continue
            }
            formats.push({ locale, style, currency, d, results: INTL_VALUES.map((v) => nf.format(v)) })
          }
        }
      }
    }
    const plain = new Intl.Collator()
    const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    const compare = (c: Intl.Collator) => COLLATE.map((a) => COLLATE.map((b) => c.compare(a, b)))
    const out = path.join(dir!, '_semantics')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(
      path.join(out, 'intl.json'),
      JSON.stringify({ format: VECTOR_FORMAT, icu: process.versions.icu, locale: new Intl.NumberFormat().resolvedOptions().locale, values: INTL_VALUES.map(encodeValue), formats, strings: COLLATE, plain: compare(plain), natural: compare(natural) }),
    )
  })
})
