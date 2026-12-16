/**
 * The JavaScript value semantics the native port must reproduce (N0, RUST_REWORK_PLAN_2026-12.md
 * §1.1 and §4): `Number(v)`, `parseFloat`, `String(v)`, `JSON.stringify`, `+`, the executor
 * context's `num`/`bool`/`str`, `isHigh` and the string nodes' `toStr`, each over a corpus of
 * awkward values. Written to `<LATCH_VECTORS>/_semantics/values.json`; `latch-value` replays it.
 * Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import { isHigh } from '@/engine/trigger'
import { toStr } from '@/registry/string/strHelpers'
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
